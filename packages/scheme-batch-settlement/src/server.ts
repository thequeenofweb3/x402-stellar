// SPDX-License-Identifier: Apache-2.0
// Resource-server voucher manager for self-managed mode: per-channel
// watermark (`chargedCumulativeAmount`), latest signed voucher, corrective
// 402s, and the claim batch. In-memory; persistence is out of scope.
import type { ChannelConfig } from './encoding.ts';
import { claimMessage, signHex, type Domain } from './encoding.ts';
import type { Keypair } from '@stellar/stellar-sdk';
import { E, type ChannelState, type ClaimSettlePayload, type ClientPayload, type PaymentRequirements, type SettleResponse } from './types.ts';

interface Record_ {
  config: ChannelConfig;
  charged: bigint;
  signedMax: bigint;
  signature: string;
  onchain: ChannelState;
}

export type Precheck = { ok: true; expectedMax: bigint } | { ok: false; reason: string; corrective?: PaymentRequirements };

export class VoucherManager {
  readonly channels = new Map<string, Record_>();
  /** Per-channel in-flight lock: one paid request at a time. */
  private readonly busy = new Set<string>();

  /**
   * Step 1 of request processing. `facilitatorState` is the snapshot from
   * /verify; it is the baseline when the server has no record (state loss).
   */
  precheck(p: ClientPayload, req: PaymentRequirements, facilitatorState: ChannelState): Precheck {
    const cid = p.voucher.channelId;
    if (this.busy.has(cid)) return { ok: false, reason: 'invalid_batch_settlement_stellar_channel_busy' };
    const rec = this.channels.get(cid);
    const charged = rec?.charged ?? BigInt(facilitatorState.totalClaimed);
    const expected = p.type === 'refund' ? charged : charged + BigInt(req.amount);
    if (BigInt(p.voucher.maxClaimableAmount) !== expected) {
      const corrective: PaymentRequirements = { ...req, extra: { ...req.extra, channelState: { ...facilitatorState, chargedCumulativeAmount: charged.toString() } } };
      if (rec) corrective.extra.voucherState = { signedMaxClaimable: rec.signedMax.toString(), signature: rec.signature };
      return { ok: false, reason: E.cumulativeMismatch, corrective };
    }
    this.busy.add(cid);
    return { ok: true, expectedMax: expected };
  }

  /** Step 3: the handler succeeded; commit `actual` (<= requirements.amount). */
  commit(p: ClientPayload, req: PaymentRequirements, actual: bigint, facilitatorState: ChannelState): SettleResponse {
    const cid = p.voucher.channelId;
    this.busy.delete(cid);
    if (actual < 0n || actual > BigInt(req.amount)) throw new Error('actual charge outside 0..amount');
    const prev = this.channels.get(cid)?.charged ?? BigInt(facilitatorState.totalClaimed);
    const charged = p.type === 'refund' ? prev : prev + actual;
    const rec: Record_ = {
      config: p.channelConfig,
      charged,
      signedMax: BigInt(p.voucher.maxClaimableAmount),
      signature: p.voucher.signature,
      onchain: facilitatorState,
    };
    this.channels.set(cid, rec);
    return {
      success: true,
      transaction: '',
      network: req.network,
      payer: p.channelConfig.payer,
      amount: '',
      extra: {
        commitmentId: `${cid}:${rec.signedMax}`,
        chargedAmount: p.type === 'refund' ? '0' : actual.toString(),
        channelState: { ...facilitatorState, chargedCumulativeAmount: charged.toString() },
      },
    };
  }

  /** Step 4: the handler failed; release the lock, state unchanged. */
  abort(p: ClientPayload): void {
    this.busy.delete(p.voucher.channelId);
  }

  /**
   * One `claim` settle payload covering every channel with unclaimed
   * charges. Each row claims the actual cumulative charge (`charged`), which
   * is at most the latest payer-signed ceiling. The receiver authorizer signs
   * the batch. Returns null when nothing is outstanding.
   */
  claimPayload(receiverAuthorizer: Keypair, d: Domain): ClaimSettlePayload | null {
    const claims: ClaimSettlePayload['claims'] = [];
    for (const [cid, r] of this.channels) {
      if (r.config.receiverAuthorizer !== receiverAuthorizer.publicKey()) continue;
      if (r.charged > BigInt(r.onchain.totalClaimed)) {
        claims.push({ voucher: { channelId: cid, maxClaimableAmount: r.signedMax.toString(), signature: r.signature }, totalClaimed: r.charged.toString() });
      }
    }
    if (claims.length === 0) return null;
    const msg = claimMessage(claims.map((c) => ({ channelId: c.voucher.channelId, totalClaimed: BigInt(c.totalClaimed) })), d);
    return { type: 'claim', claims, claimAuthorizerSignature: signHex(receiverAuthorizer, msg) };
  }

  charged(cid: string): bigint | undefined {
    return this.channels.get(cid)?.charged;
  }

  markClaimed(cid: string, totalClaimed: bigint): void {
    const r = this.channels.get(cid);
    if (r) r.onchain = { ...r.onchain, totalClaimed: totalClaimed.toString() };
  }
}
