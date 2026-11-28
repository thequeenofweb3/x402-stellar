// SPDX-License-Identifier: Apache-2.0
// A paid HTTP API (resource server) for the draft binding, XBS-020. One
// metered route, GET /api/primes?count=N, priced per prime up to the
// advertised ceiling (dynamic pricing), and POST /api/refund for a
// cooperative refund. Request processing follows the draft's "Server: State
// & Forwarding" section: /verify, precheck against the watermark (corrective
// 402 on mismatch), settle a deposit if present, run the handler, commit the
// actual charge, answer with PAYMENT-RESPONSE. Claims are batched later.
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Keypair } from '@stellar/stellar-sdk';
import { claimMessage, refundMessage, signHex, type Domain } from './encoding.ts';
import { HEADER, decodeHeader, encodeHeader, sendJson, type FacilitatorApi, type PaymentRequired } from './http.ts';
import { VoucherManager } from './server.ts';
import { E, type ChannelState, type ClientPayload, type PaymentPayload, type PaymentRequirements, type RefundSettlePayload, type SettlePayload, type SettleResponse } from './types.ts';

export interface ApiEvent {
  at: string;
  kind: 'payment-required' | 'rejected' | 'paid' | 'claim' | 'refund';
  channelId?: string;
  payloadType?: string;
  reason?: string;
  /** Payer-signed cumulative ceiling carried by the voucher. */
  signedMax?: string;
  /** Actual charge for this request (atomic units). */
  charged?: string;
  /** Server watermark after this event. */
  chargedCumulative?: string;
  amount?: string;
  rows?: number;
  tx?: string;
}

export interface PaidApiOptions {
  /** Requirements template advertised in every 402 (`amount` is the per-request ceiling). */
  requirements: PaymentRequirements;
  facilitator: FacilitatorApi;
  /** Signs claim batches and cooperative refunds. */
  receiverAuthorizer: Keypair;
  domain: Domain;
  /** Absolute URL of the paid resource, echoed in PAYMENT-REQUIRED. */
  resourceUrl: string;
  /** Atomic units per prime returned; the charge is capped at `requirements.amount`. */
  pricePerItem: bigint;
  maxCount?: number;
  onEvent?: (e: ApiEvent) => void;
}

/** First `n` primes by trial division: the metered work behind the paid route. */
export function firstPrimes(n: number): number[] {
  const out: number[] = [];
  for (let c = 2; out.length < n; c++) {
    let prime = true;
    for (const p of out) {
      if (p * p > c) break;
      if (c % p === 0) {
        prime = false;
        break;
      }
    }
    if (prime) out.push(c);
  }
  return out;
}

export class PaidApi {
  readonly opts: PaidApiOptions;
  readonly vm = new VoucherManager();

  constructor(opts: PaidApiOptions) {
    this.opts = opts;
  }

  get requirements(): PaymentRequirements {
    return this.opts.requirements;
  }

  /** The actual charge for `count` primes: per-item price, capped at the advertised ceiling. */
  price(count: number): bigint {
    const p = this.opts.pricePerItem * BigInt(count);
    const cap = BigInt(this.opts.requirements.amount);
    return p > cap ? cap : p;
  }

  private emit(e: Omit<ApiEvent, 'at'>): void {
    this.opts.onEvent?.({ at: new Date().toISOString(), ...e });
  }

  private paymentRequired(res: ServerResponse, error: string | undefined, accepts: PaymentRequirements = this.opts.requirements): void {
    const body: PaymentRequired = { x402Version: 2, resource: { url: this.opts.resourceUrl, description: 'First N primes, priced per prime', mimeType: 'application/json' }, accepts: [accepts] };
    if (error) body.error = error;
    sendJson(res, 402, body, { [HEADER.required]: encodeHeader(body) });
  }

  private decodePayment(req: IncomingMessage): PaymentPayload<ClientPayload> | null {
    const raw = req.headers[HEADER.signature.toLowerCase()];
    if (raw === undefined) return null;
    return decodeHeader<PaymentPayload<ClientPayload>>(Array.isArray(raw) ? raw[0] : raw);
  }

  /** Routes this API owns. Returns false for any other path. */
  async handle(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    if (url.pathname === '/api/primes' && req.method === 'GET') {
      await this.primes(req, res, url);
      return true;
    }
    if (url.pathname === '/api/refund' && req.method === 'POST') {
      await this.refund(req, res);
      return true;
    }
    return false;
  }

  private async primes(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const max = this.opts.maxCount ?? 100;
    const count = Number(url.searchParams.get('count') ?? '25');
    if (!Number.isInteger(count) || count < 1 || count > max) {
      sendJson(res, 400, { error: `count must be an integer in 1..${max}` });
      return;
    }
    let p: PaymentPayload<ClientPayload> | null;
    try {
      p = this.decodePayment(req);
    } catch (e) {
      this.emit({ kind: 'rejected', reason: `undecodable ${HEADER.signature}: ${(e as Error).message}` });
      this.paymentRequired(res, E.payload);
      return;
    }
    if (p === null) {
      this.emit({ kind: 'payment-required' });
      this.paymentRequired(res, undefined);
      return;
    }
    const pl = p.payload;
    if (!pl || (pl.type !== 'deposit' && pl.type !== 'voucher')) {
      this.emit({ kind: 'rejected', reason: E.payloadType });
      this.paymentRequired(res, E.payloadType);
      return;
    }
    const req0 = this.opts.requirements;
    const v = await this.opts.facilitator.verify(p, req0);
    if (!v.isValid || !v.extra) {
      this.emit({ kind: 'rejected', channelId: pl.voucher?.channelId, payloadType: pl.type, reason: v.invalidReason ?? 'verify failed' });
      this.paymentRequired(res, v.invalidReason);
      return;
    }
    const pre = this.vm.precheck(pl, req0, v.extra);
    if (!pre.ok) {
      this.emit({ kind: 'rejected', channelId: pl.voucher.channelId, payloadType: pl.type, reason: pre.reason });
      this.paymentRequired(res, pre.reason, pre.corrective);
      return;
    }
    let state: ChannelState = v.extra;
    let tx = '';
    try {
      if (pl.type === 'deposit') {
        const st = await this.opts.facilitator.settle(p as PaymentPayload<SettlePayload>, req0);
        if (!st.success || !st.extra?.channelState) {
          this.vm.abort(pl);
          this.emit({ kind: 'rejected', channelId: pl.voucher.channelId, payloadType: pl.type, reason: `${st.errorReason ?? 'deposit settle failed'}${st.errorMessage ? `: ${st.errorMessage}` : ''}` });
          this.paymentRequired(res, st.errorReason);
          return;
        }
        state = st.extra.channelState;
        tx = st.transaction;
      }
      const primes = firstPrimes(count);
      const actual = this.price(count);
      const out = this.vm.commit(pl, req0, actual, state);
      out.transaction = tx;
      if (tx) out.amount = pl.type === 'deposit' ? pl.deposit.amount : '';
      this.emit({
        kind: 'paid',
        channelId: pl.voucher.channelId,
        payloadType: pl.type,
        signedMax: pl.voucher.maxClaimableAmount,
        charged: actual.toString(),
        chargedCumulative: out.extra?.channelState?.chargedCumulativeAmount,
        tx: tx || undefined,
      });
      sendJson(res, 200, { count, primes, charged: actual.toString() }, { [HEADER.response]: encodeHeader(out) });
    } catch (e) {
      this.vm.abort(pl);
      throw e;
    }
  }

  /**
   * Cooperative refund (draft "Refund Payload"): the client sends a
   * zero-charge voucher; the server claims what it has earned and asks the
   * facilitator to refund the rest of the unclaimed escrow (or `amount`).
   */
  private async refund(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let p: PaymentPayload<ClientPayload> | null;
    try {
      p = this.decodePayment(req);
    } catch (e) {
      sendJson(res, 400, { error: `undecodable ${HEADER.signature}: ${(e as Error).message}` });
      return;
    }
    if (p === null || p.payload?.type !== 'refund') {
      sendJson(res, 400, { error: `${HEADER.signature} with a refund payload required` });
      return;
    }
    const pl = p.payload;
    const req0 = this.opts.requirements;
    const v = await this.opts.facilitator.verify(p, req0);
    if (!v.isValid || !v.extra) {
      this.emit({ kind: 'rejected', channelId: pl.voucher?.channelId, payloadType: 'refund', reason: v.invalidReason ?? 'verify failed' });
      this.paymentRequired(res, v.invalidReason);
      return;
    }
    const pre = this.vm.precheck(pl, req0, v.extra);
    if (!pre.ok) {
      this.emit({ kind: 'rejected', channelId: pl.voucher.channelId, payloadType: 'refund', reason: pre.reason });
      this.paymentRequired(res, pre.reason, pre.corrective);
      return;
    }
    const cid = pl.voucher.channelId;
    try {
      const charged = pre.expectedMax;
      const onchainClaimed = BigInt(v.extra.totalClaimed);
      const unclaimed = BigInt(v.extra.balance) - charged;
      const amount = pl.amount !== undefined ? BigInt(pl.amount) : unclaimed;
      if (amount <= 0n || amount > unclaimed) {
        this.vm.abort(pl);
        sendJson(res, 400, { error: E.refundAmountInvalid, unclaimed: unclaimed.toString() });
        return;
      }
      const nonce = BigInt(v.extra.refundNonce);
      const settle: RefundSettlePayload = {
        type: 'refund',
        channelConfig: pl.channelConfig,
        voucher: pl.voucher,
        amount: amount.toString(),
        refundNonce: nonce.toString(),
        refundAuthorizerSignature: signHex(this.opts.receiverAuthorizer, refundMessage(cid, nonce, amount, this.opts.domain)),
      };
      if (charged > onchainClaimed) {
        settle.claim = {
          totalClaimed: charged.toString(),
          claimAuthorizerSignature: signHex(this.opts.receiverAuthorizer, claimMessage([{ channelId: cid, totalClaimed: charged }], this.opts.domain)),
        };
      }
      const st = await this.opts.facilitator.settle({ x402Version: 2, accepted: req0, payload: settle }, req0);
      if (!st.success || !st.extra?.channelState) {
        this.vm.abort(pl);
        this.emit({ kind: 'rejected', channelId: cid, payloadType: 'refund', reason: st.errorReason ?? 'refund settle failed' });
        sendJson(res, 502, { error: st.errorReason ?? 'refund settle failed', message: st.errorMessage });
        return;
      }
      const out = this.vm.commit(pl, req0, 0n, st.extra.channelState);
      this.vm.markClaimed(cid, BigInt(st.extra.channelState.totalClaimed));
      out.transaction = st.transaction;
      out.amount = st.amount ?? '';
      this.emit({ kind: 'refund', channelId: cid, amount: st.amount, chargedCumulative: charged.toString(), tx: st.transaction });
      sendJson(res, 200, { refunded: st.amount, channelState: st.extra.channelState }, { [HEADER.response]: encodeHeader(out) });
    } catch (e) {
      this.vm.abort(pl);
      throw e;
    }
  }

  /** One claim transaction for every channel with unclaimed charges. Null when nothing is outstanding. */
  async claimBatch(): Promise<{ rows: number; settle: SettleResponse } | null> {
    const payload = this.vm.claimPayload(this.opts.receiverAuthorizer, this.opts.domain);
    if (!payload) return null;
    const req0 = this.opts.requirements;
    const st = await this.opts.facilitator.settle({ x402Version: 2, accepted: req0, payload }, req0);
    if (st.success) for (const c of payload.claims) this.vm.markClaimed(c.voucher.channelId, BigInt(c.totalClaimed));
    this.emit(st.success ? { kind: 'claim', rows: payload.claims.length, amount: st.amount, tx: st.transaction } : { kind: 'rejected', payloadType: 'claim', reason: st.errorReason ?? 'claim failed' });
    return { rows: payload.claims.length, settle: st };
  }
}
