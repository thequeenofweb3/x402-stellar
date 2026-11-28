// SPDX-License-Identifier: Apache-2.0
// A paying agent for the draft binding (XBS-020): calls an HTTP resource,
// answers a 402 with a deposit (first call or after a refund) or a cumulative
// voucher, adopts a corrective 402 only when the server proves it with our
// own signed voucher, and checks every PAYMENT-RESPONSE before advancing its
// watermark (client verification rules).
import { randomBytes } from 'node:crypto';
import type { Keypair } from '@stellar/stellar-sdk';
import { makeConfig, type BatchSettlementClient } from './client.ts';
import { channelId, type ChannelConfig } from './encoding.ts';
import { HEADER, decodeHeader, encodeHeader, type PaymentRequired } from './http.ts';
import { E, SCHEME, type ClientPayload, type PaymentPayload, type PaymentRequirements, type SettleResponse } from './types.ts';

export interface AgentOptions {
  client: BatchSettlementClient;
  network: string;
  /** Funds the channel (signs the deposit auth entry). */
  payer: Keypair;
  /** Signs vouchers (payerAuthorizer). */
  voucherSigner: Keypair;
  /** Escrow per deposit, atomic units. */
  depositAmount: bigint;
  latestLedger(): Promise<number>;
  fetch?: typeof fetch;
}

/** One HTTP round trip as the agent saw it (decoded headers, no secrets). */
export interface Exchange {
  status: number;
  sent?: { header: string; payloadType: string; signedMax: string; depositAmount?: string };
  paymentRequired?: { error?: string; amount: string; asset: string; payTo: string; channelContract: string; withdrawDelay: number };
  paymentResponse?: { chargedAmount?: string; chargedCumulative?: string; transaction: string };
}

export interface CallResult {
  ok: boolean;
  status: number;
  body: unknown;
  channelId?: string;
  exchanges: Exchange[];
  /** Why the agent stopped, when ok is false. */
  error?: string;
}

function summarizeRequired(pr: PaymentRequired): Exchange['paymentRequired'] {
  const a = pr.accepts[0];
  if (!a) return undefined;
  const s: NonNullable<Exchange['paymentRequired']> = { amount: a.amount, asset: a.asset, payTo: a.payTo, channelContract: a.extra.channelContract, withdrawDelay: a.extra.withdrawDelay };
  if (pr.error) s.error = pr.error;
  return s;
}

export class PayingAgent {
  readonly opts: AgentOptions;
  /** Channel config per (contract, payTo, asset, receiverAuthorizer, withdrawDelay). */
  private readonly configs = new Map<string, ChannelConfig>();
  /** Channels with a confirmed deposit and escrow believed to be available. */
  private readonly funded = new Set<string>();
  /** Last requirements seen per channel, for refunds. */
  readonly lastRequirements = new Map<string, PaymentRequirements>();

  constructor(opts: AgentOptions) {
    this.opts = opts;
  }

  private get f(): typeof fetch {
    return this.opts.fetch ?? fetch;
  }

  configFor(req: PaymentRequirements): ChannelConfig {
    const key = [req.extra.channelContract, req.payTo, req.asset, req.extra.receiverAuthorizer, req.extra.withdrawDelay].join('|');
    let c = this.configs.get(key);
    if (!c) {
      c = makeConfig(req, this.opts.payer.publicKey(), this.opts.voucherSigner.publicKey(), randomBytes(32).toString('hex'));
      this.configs.set(key, c);
    }
    return c;
  }

  channelIdFor(req: PaymentRequirements): string {
    return channelId(this.configFor(req), this.opts.client.opts.domain);
  }

  private pick(pr: PaymentRequired): PaymentRequirements {
    const a = pr.accepts.find((x) => x.scheme === SCHEME && x.network === this.opts.network);
    if (!a) throw new Error(`no ${SCHEME} option for ${this.opts.network}`);
    return a;
  }

  private async payload(req: PaymentRequirements, deposit: boolean): Promise<ClientPayload> {
    const cfg = this.configFor(req);
    const c = this.opts.client;
    if (deposit) return c.buildDeposit(req, cfg, this.opts.payer, this.opts.voucherSigner, this.opts.depositAmount, await this.opts.latestLedger());
    return c.buildVoucher(req, cfg, this.opts.voucherSigner);
  }

  private async send(url: string, init: RequestInit, req: PaymentRequirements, payload: ClientPayload): Promise<{ r: Response; ex: Exchange }> {
    const p: PaymentPayload<ClientPayload> = { x402Version: 2, accepted: req, payload };
    const headers = new Headers(init.headers);
    headers.set(HEADER.signature, encodeHeader(p));
    const r = await this.f(url, { ...init, headers });
    const ex: Exchange = { status: r.status, sent: { header: HEADER.signature, payloadType: payload.type, signedMax: payload.voucher.maxClaimableAmount } };
    if (payload.type === 'deposit') ex.sent!.depositAmount = payload.deposit.amount;
    return { r, ex };
  }

  /** GET (or `init`) a paid resource, paying as needed. At most three paid attempts. */
  async call(url: string, init: RequestInit = {}): Promise<CallResult> {
    const exchanges: Exchange[] = [];
    let r = await this.f(url, init);
    if (r.status !== 402) return { ok: r.ok, status: r.status, body: await r.json().catch(() => null), exchanges: [{ status: r.status }] };
    let pr = decodeHeader<PaymentRequired>(r.headers.get(HEADER.required));
    exchanges.push({ status: 402, paymentRequired: summarizeRequired(pr) });
    let req = this.pick(pr);
    const cid = this.channelIdFor(req);
    this.lastRequirements.set(cid, req);
    let deposit = !this.funded.has(cid);
    for (let attempt = 0; attempt < 3; attempt++) {
      const sent = await this.send(url, init, req, await this.payload(req, deposit));
      r = sent.r;
      const ex = sent.ex;
      exchanges.push(ex);
      if (r.status === 200) {
        const res = decodeHeader<SettleResponse>(r.headers.get(HEADER.response));
        ex.paymentResponse = { chargedAmount: res.extra?.chargedAmount, chargedCumulative: res.extra?.channelState?.chargedCumulativeAmount, transaction: res.transaction };
        if (!this.opts.client.applyResponse(req, cid, res)) {
          return { ok: false, status: 200, body: await r.json(), channelId: cid, exchanges, error: 'PAYMENT-RESPONSE failed the client verification rules; watermark not advanced' };
        }
        this.funded.add(cid);
        return { ok: true, status: 200, body: await r.json(), channelId: cid, exchanges };
      }
      if (r.status !== 402) return { ok: false, status: r.status, body: await r.json().catch(() => null), channelId: cid, exchanges, error: `HTTP ${r.status}` };
      pr = decodeHeader<PaymentRequired>(r.headers.get(HEADER.required));
      ex.paymentRequired = summarizeRequired(pr);
      const reason = pr.error ?? '';
      if (reason === E.cumulativeMismatch) {
        // Corrective 402: adopt only what our own voucher signer signed.
        const corrected = this.pick(pr);
        if (!this.opts.client.applyCorrective(corrected, cid, this.opts.voucherSigner.publicKey())) {
          return { ok: false, status: 402, body: null, channelId: cid, exchanges, error: 'corrective 402 did not verify against our voucher signer' };
        }
        const extra = { ...corrected.extra };
        delete extra.channelState;
        delete extra.voucherState;
        req = { ...corrected, extra };
        continue;
      }
      if (!deposit && (reason === E.cumulativeExceedsBalance || reason === E.channelNotFound)) {
        // Escrow used up or refunded: top up with a new deposit.
        this.funded.delete(cid);
        deposit = true;
        continue;
      }
      return { ok: false, status: 402, body: null, channelId: cid, exchanges, error: reason || 'payment refused' };
    }
    return { ok: false, status: r.status, body: null, channelId: cid, exchanges, error: 'gave up after three paid attempts' };
  }

  /** Ask the server for a cooperative refund of the unclaimed escrow on the channel used for `req`. */
  async refund(refundUrl: string, req: PaymentRequirements, amount?: bigint): Promise<CallResult> {
    const cid = this.channelIdFor(req);
    const payload = this.opts.client.buildRefund(req, this.configFor(req), this.opts.voucherSigner, amount);
    const { r, ex } = await this.send(refundUrl, { method: 'POST' }, req, payload);
    const exchanges = [ex];
    const body: unknown = await r.json().catch(() => null);
    if (r.status === 200) {
      const res = decodeHeader<SettleResponse>(r.headers.get(HEADER.response));
      ex.paymentResponse = { chargedAmount: res.extra?.chargedAmount, chargedCumulative: res.extra?.channelState?.chargedCumulativeAmount, transaction: res.transaction };
      // Fail closed like call(): a refund response that breaks the client rules is not trusted.
      if (!this.opts.client.applyResponse(req, cid, res)) {
        return { ok: false, status: 200, body, channelId: cid, exchanges, error: 'PAYMENT-RESPONSE to the refund failed the client verification rules; channel state left unchanged' };
      }
      this.funded.delete(cid);
      return { ok: true, status: 200, body, channelId: cid, exchanges };
    }
    if (r.status === 402) ex.paymentRequired = summarizeRequired(decodeHeader<PaymentRequired>(r.headers.get(HEADER.required)));
    return { ok: false, status: r.status, body, channelId: cid, exchanges, error: `refund refused (HTTP ${r.status})` };
  }
}
