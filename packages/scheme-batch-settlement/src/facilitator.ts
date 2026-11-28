// SPDX-License-Identifier: Apache-2.0
// Facilitator side of the draft binding: /verify rules, /settle actions,
// /supported advertisement. Chain access goes through the `Chain` interface
// (RpcChain for testnet in src/chain.ts, a fake in the unit tests).
import { Address, TransactionBuilder, xdr, type Transaction } from '@stellar/stellar-sdk';
import {
  channelId,
  claimMessage,
  claimRowScVal,
  configScVal,
  hex32,
  i128ScVal,
  refundMessage,
  u64ScVal,
  verifyHex,
  voucherMessage,
  bytesScVal,
  type ChannelConfig,
  type Domain,
  type OnchainChannel,
} from './encoding.ts';
import { depositAuthEntry, ESTIMATED_LEDGER_SECONDS } from './client.ts';
import {
  E,
  MAX_WITHDRAW_DELAY,
  MIN_WITHDRAW_DELAY,
  SCHEME,
  type ChannelState,
  type ClaimSettlePayload,
  type ClientPayload,
  type DepositPayload,
  type FinalizeWithdrawSettlePayload,
  type PaymentPayload,
  type PaymentRequirements,
  type RefundSettlePayload,
  type SettlePayload,
  type SettleResponse,
  type VerifyResponse,
  type Voucher,
} from './types.ts';

export interface Landed {
  hash: string;
  ledger: number;
  status: string;
  returnValue?: xdr.ScVal;
}

export interface Chain {
  latestLedger(): Promise<number>;
  readChannel(channelIdHex: string): Promise<OnchainChannel | null>;
  /** Rebuild the client's deposit transaction with the facilitator as source, simulate (enforce), sign, send. */
  submitDeposit(tx: Transaction): Promise<Landed>;
  /** Invoke a channel-contract function with the facilitator as source. */
  invoke(fn: string, args: xdr.ScVal[]): Promise<Landed>;
}

export interface FacilitatorOptions {
  network: string;
  networkPassphrase: string;
  domain: Domain;
  /** Advertised on /supported when the facilitator offers a refund key. Optional. */
  receiverAuthorizer?: string;
  minWithdrawDelay?: number;
  maxWithdrawDelay?: number;
  /** Extra ledgers tolerated on the deposit auth expiration (RPC skew). */
  ledgerSlack?: number;
}

const UINT = /^(0|[1-9][0-9]*)$/;
const HEX64 = /^[0-9a-f]{64}$/;
const HEX128 = /^[0-9a-f]{128}$/;

class Invalid extends Error {
  readonly reason: string;
  constructor(reason: string, msg?: string) {
    super(msg ?? reason);
    this.reason = reason;
  }
}

function need(cond: boolean, reason: string, msg?: string): asserts cond {
  if (!cond) throw new Invalid(reason, msg);
}

function stateOf(cid: string, c: OnchainChannel | null): ChannelState {
  return {
    channelId: cid,
    balance: (c?.balance ?? 0n).toString(),
    totalClaimed: (c?.totalClaimed ?? 0n).toString(),
    withdrawRequestedAt: Number(c?.withdrawRequestedAt ?? 0n),
    refundNonce: (c?.refundNonce ?? 0n).toString(),
  };
}

function sameXdr(a: { toXdr(): Uint8Array }, b: { toXdr(): Uint8Array }): boolean {
  return Buffer.from(a.toXdr()).equals(Buffer.from(b.toXdr()));
}

export class StellarBatchSettlementFacilitator {
  readonly opts: FacilitatorOptions;
  readonly chain: Chain;

  constructor(opts: FacilitatorOptions, chain: Chain) {
    this.opts = opts;
    this.chain = chain;
  }

  supported(): { x402Version: 2; scheme: string; network: string; extra: Record<string, unknown> } {
    const extra: Record<string, unknown> = { channelContract: this.opts.domain.contractId, areFeesSponsored: true };
    if (this.opts.receiverAuthorizer) extra.receiverAuthorizer = this.opts.receiverAuthorizer;
    return { x402Version: 2, scheme: SCHEME, network: this.opts.network, extra };
  }

  private checkRequirements(p: PaymentPayload<unknown>, req: PaymentRequirements): void {
    need(p.x402Version === 2, E.payload, 'x402Version must be 2');
    need(req.scheme === SCHEME && p.accepted?.scheme === SCHEME, E.scheme);
    need(req.network === this.opts.network && p.accepted?.network === req.network, E.network);
    need(req.extra?.channelContract === this.opts.domain.contractId, E.contractMismatch);
    need(UINT.test(req.amount), E.payload, 'requirements.amount must be a non-negative integer string');
    const lo = this.opts.minWithdrawDelay ?? MIN_WITHDRAW_DELAY;
    const hi = this.opts.maxWithdrawDelay ?? MAX_WITHDRAW_DELAY;
    const wd = req.extra.withdrawDelay;
    need(Number.isInteger(wd) && wd >= lo && wd <= hi, E.withdrawDelayOutOfRange);
    need(Number.isInteger(req.maxTimeoutSeconds) && req.maxTimeoutSeconds > 0 && req.maxTimeoutSeconds <= wd, E.payload, 'maxTimeoutSeconds must be in 1..withdrawDelay');
  }

  /** Stateless checks: config binds to requirements and to the voucher's channel id; signature valid. */
  private checkConfigAndVoucher(config: ChannelConfig, v: Voucher, req: PaymentRequirements): string {
    need(typeof config === 'object' && config !== null && typeof v === 'object' && v !== null, E.payload);
    need(config.token === req.asset, E.tokenMismatch);
    need(config.receiver === req.payTo, E.receiverMismatch);
    need(config.receiverAuthorizer === req.extra.receiverAuthorizer, E.receiverAuthorizerMismatch);
    need(config.withdrawDelay === req.extra.withdrawDelay, E.withdrawDelayMismatch);
    need(HEX64.test(v.channelId) && UINT.test(v.maxClaimableAmount) && HEX128.test(v.signature), E.payload, 'malformed voucher');
    let cid: string;
    try {
      cid = channelId(config, this.opts.domain);
    } catch (e) {
      throw new Invalid(E.payload, `bad channelConfig: ${(e as Error).message}`);
    }
    need(cid === v.channelId, E.channelIdMismatch);
    const msg = voucherMessage(cid, BigInt(v.maxClaimableAmount), this.opts.domain);
    need(verifyHex(config.payerAuthorizer, msg, v.signature), E.voucherSignature);
    return cid;
  }

  private async read(cid: string): Promise<OnchainChannel | null> {
    try {
      return await this.chain.readChannel(cid);
    } catch (e) {
      throw new Invalid(E.channelStateReadFailed, (e as Error).message);
    }
  }

  /** Structural check of the client deposit transaction (exact-scheme style). */
  checkDepositTransaction(p: DepositPayload, req: PaymentRequirements, latestLedger: number): Transaction {
    need(UINT.test(p.deposit?.amount ?? '') && BigInt(p.deposit.amount) > 0n, E.payload, 'deposit.amount');
    let tx: Transaction;
    try {
      const parsed = TransactionBuilder.fromXDR(p.deposit.transaction, this.opts.networkPassphrase);
      need(!('innerTransaction' in parsed), E.depositTransaction, 'fee bump not accepted');
      tx = parsed as Transaction;
    } catch (e) {
      if (e instanceof Invalid) throw e;
      throw new Invalid(E.depositTransaction, `undecodable: ${(e as Error).message}`);
    }
    need(tx.operations.length === 1, E.depositTransaction, 'exactly one operation');
    const op = tx.operations[0]!;
    need(op.type === 'invokeHostFunction', E.depositTransaction, 'not invokeHostFunction');
    const ihf = op as unknown as { func: xdr.HostFunction; auth?: xdr.SorobanAuthorizationEntry[] };
    const amount = BigInt(p.deposit.amount);
    const expectFn = xdr.HostFunction.hostFunctionTypeInvokeContract(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(this.opts.domain.contractId).toScAddress(),
        functionName: 'deposit',
        args: [configScVal(p.channelConfig), i128ScVal(amount)],
      }),
    );
    need(sameXdr(ihf.func, expectFn), E.depositTransaction, 'host function is not deposit(channelConfig, deposit.amount) on the channel contract');
    const auth = ihf.auth ?? [];
    need(auth.length === 1, E.depositTransaction, 'exactly one auth entry');
    const entry = auth[0]!;
    need(entry.credentials.type === 'sorobanCredentialsAddress', E.depositTransaction, 'payer auth must use address credentials');
    const cred = (entry.credentials as unknown as { address: xdr.SorobanAddressCredentials }).address;
    need(Address.fromScAddress(cred.address).toString() === p.channelConfig.payer, E.depositTransaction, 'auth entry is not for channelConfig.payer');
    // The authorized tree must be exactly deposit -> token.transfer(payer, contract, amount).
    const expectTree = depositAuthEntry(this.opts.domain.contractId, p.channelConfig, amount, 0n).rootInvocation;
    need(sameXdr(entry.rootInvocation, expectTree), E.depositTransaction, 'authorized invocation tree differs');
    const maxLedgers = Math.ceil(req.maxTimeoutSeconds / ESTIMATED_LEDGER_SECONDS) + (this.opts.ledgerSlack ?? 2);
    const exp = cred.signatureExpirationLedger;
    need(exp > latestLedger && exp <= latestLedger + maxLedgers, E.depositAuthExpiration, `signatureExpirationLedger ${exp} outside (${latestLedger}, ${latestLedger + maxLedgers}]`);
    return tx;
  }

  async verify(p: PaymentPayload<ClientPayload>, req: PaymentRequirements): Promise<VerifyResponse> {
    try {
      this.checkRequirements(p, req);
      const pl = p.payload;
      need(pl !== null && typeof pl === 'object', E.payload);
      need(pl.type === 'deposit' || pl.type === 'voucher' || pl.type === 'refund', E.payloadType);
      const cid = this.checkConfigAndVoucher(pl.channelConfig, pl.voucher, req);
      const onchain = await this.read(cid);
      const max = BigInt(pl.voucher.maxClaimableAmount);
      let effectiveBalance = onchain?.balance ?? 0n;
      if (pl.type === 'deposit') {
        const latest = await this.chain.latestLedger();
        this.checkDepositTransaction(pl, req, latest);
        effectiveBalance += BigInt(pl.deposit.amount);
      } else {
        need(onchain !== null && onchain.balance > 0n, E.channelNotFound);
      }
      const claimed = onchain?.totalClaimed ?? 0n;
      need(max <= effectiveBalance, E.cumulativeExceedsBalance);
      if (pl.type === 'refund') {
        need(max >= claimed, E.cumulativeBelowClaimed);
        if (pl.amount !== undefined) need(UINT.test(pl.amount) && BigInt(pl.amount) > 0n, E.refundAmountInvalid);
      } else {
        need(max > claimed && max >= claimed + BigInt(req.amount), E.cumulativeBelowClaimed);
      }
      return { isValid: true, payer: pl.channelConfig.payer, extra: stateOf(cid, onchain) };
    } catch (e) {
      if (e instanceof Invalid) return { isValid: false, invalidReason: e.reason, payer: (p.payload as { channelConfig?: ChannelConfig })?.channelConfig?.payer };
      throw e;
    }
  }

  private fail(reason: string, payer?: string, message?: string): SettleResponse {
    const r: SettleResponse = { success: false, errorReason: reason, transaction: '', network: this.opts.network };
    if (payer) r.payer = payer;
    if (message) r.errorMessage = message.slice(0, 500);
    return r;
  }

  async settle(p: PaymentPayload<SettlePayload>, req: PaymentRequirements): Promise<SettleResponse> {
    const pl = p.payload;
    try {
      switch (pl.type) {
        case 'deposit':
          return await this.settleDeposit(p as PaymentPayload<DepositPayload>, req);
        case 'claim':
          return await this.settleClaim(pl);
        case 'refund':
          return await this.settleRefund(pl, req);
        case 'finalizeWithdraw':
          return await this.settleFinalize(pl);
        default:
          return this.fail(E.payloadType);
      }
    } catch (e) {
      if (e instanceof Invalid) return this.fail(e.reason, undefined, e.message);
      return this.fail(E.transactionFailed, undefined, (e as Error).message);
    }
  }

  private async settleDeposit(p: PaymentPayload<DepositPayload>, req: PaymentRequirements): Promise<SettleResponse> {
    // /settle MUST re-verify; it never trusts an earlier /verify.
    const v = await this.verify(p, req);
    if (!v.isValid) return this.fail(v.invalidReason ?? E.payload, v.payer);
    const latest = await this.chain.latestLedger();
    const tx = this.checkDepositTransaction(p.payload, req, latest);
    const landed = await this.chain.submitDeposit(tx);
    need(landed.status === 'SUCCESS', E.transactionFailed, landed.hash);
    const cid = p.payload.voucher.channelId;
    return {
      success: true,
      transaction: landed.hash,
      network: this.opts.network,
      payer: p.payload.channelConfig.payer,
      amount: p.payload.deposit.amount,
      extra: { channelState: stateOf(cid, await this.read(cid)) },
    };
  }

  private async settleClaim(pl: ClaimSettlePayload): Promise<SettleResponse> {
    need(Array.isArray(pl.claims) && pl.claims.length > 0, E.claimPayload);
    for (const c of pl.claims) {
      const v = c.voucher;
      need(HEX64.test(v?.channelId ?? '') && UINT.test(v.maxClaimableAmount) && HEX128.test(v.signature) && UINT.test(c.totalClaimed), E.claimPayload);
      need(BigInt(c.totalClaimed) <= BigInt(v.maxClaimableAmount), E.claimPayload, 'totalClaimed above voucher ceiling');
    }
    need(HEX128.test(pl.claimAuthorizerSignature ?? ''), E.claimAuthorizerSignature);
    // The contract re-checks every signature; the facilitator only refuses obvious garbage before paying fees.
    const rows = pl.claims.map((c) =>
      claimRowScVal({ channelId: c.voucher.channelId, maxClaimableAmount: BigInt(c.voucher.maxClaimableAmount), signature: c.voucher.signature, totalClaimed: BigInt(c.totalClaimed) }),
    );
    const landed = await this.chain.invoke('claim', [xdr.ScVal.scvVec(rows), bytesScVal(Buffer.from(pl.claimAuthorizerSignature, 'hex'))]);
    need(landed.status === 'SUCCESS', E.transactionFailed, landed.hash);
    const paid = landed.returnValue ? scI128(landed.returnValue) : 0n;
    return { success: true, transaction: landed.hash, network: this.opts.network, amount: paid.toString() };
  }

  private async settleRefund(pl: RefundSettlePayload, req: PaymentRequirements): Promise<SettleResponse> {
    const cid = this.checkConfigAndVoucher(pl.channelConfig, pl.voucher, req);
    need(UINT.test(pl.amount) && BigInt(pl.amount) > 0n, E.refundAmountInvalid);
    need(UINT.test(pl.refundNonce), E.payload, 'refundNonce');
    need(HEX128.test(pl.refundAuthorizerSignature ?? ''), E.refundAuthorizerSignature);
    const amount = BigInt(pl.amount);
    const nonce = BigInt(pl.refundNonce);
    need(verifyHex(pl.channelConfig.receiverAuthorizer, refundMessage(cid, nonce, amount, this.opts.domain), pl.refundAuthorizerSignature), E.refundAuthorizerSignature);
    const before = await this.read(cid);
    need(before !== null, E.channelNotFound);
    need(before.refundNonce === nonce, E.refundNonceMismatch);
    const max = BigInt(pl.voucher.maxClaimableAmount);
    need(max >= before.totalClaimed && max <= before.balance, E.cumulativeBelowClaimed);
    // Claim the zero-charge voucher first so the server's earned amount is paid, then refund.
    // Soroban allows one host function per transaction, so these are two transactions (XBS-012).
    if (max > before.totalClaimed) {
      need(pl.claim !== undefined && UINT.test(pl.claim.totalClaimed) && HEX128.test(pl.claim.claimAuthorizerSignature), E.claimPayload, 'refund needs a claim for the outstanding voucher');
      const total = BigInt(pl.claim.totalClaimed);
      need(total <= max, E.claimPayload);
      need(verifyHex(pl.channelConfig.receiverAuthorizer, claimMessage([{ channelId: cid, totalClaimed: total }], this.opts.domain), pl.claim.claimAuthorizerSignature), E.claimAuthorizerSignature);
      if (total > before.totalClaimed) {
        const row = claimRowScVal({ channelId: cid, maxClaimableAmount: max, signature: pl.voucher.signature, totalClaimed: total });
        const c = await this.chain.invoke('claim', [xdr.ScVal.scvVec([row]), bytesScVal(Buffer.from(pl.claim.claimAuthorizerSignature, 'hex'))]);
        need(c.status === 'SUCCESS', E.transactionFailed, c.hash);
      }
    }
    const landed = await this.chain.invoke('refund', [
      bytesScVal(hex32(cid, 'channelId')),
      i128ScVal(amount),
      u64ScVal(nonce),
      bytesScVal(Buffer.from(pl.refundAuthorizerSignature, 'hex')),
    ]);
    need(landed.status === 'SUCCESS', E.transactionFailed, landed.hash);
    const refunded = landed.returnValue ? scI128(landed.returnValue) : 0n;
    return {
      success: true,
      transaction: landed.hash,
      network: this.opts.network,
      payer: pl.channelConfig.payer,
      amount: refunded.toString(),
      extra: { channelState: stateOf(cid, await this.read(cid)) },
    };
  }

  private async settleFinalize(pl: FinalizeWithdrawSettlePayload): Promise<SettleResponse> {
    need(HEX64.test(pl.channelId ?? ''), E.payload);
    const landed = await this.chain.invoke('finalize_withdraw', [bytesScVal(hex32(pl.channelId, 'channelId'))]);
    need(landed.status === 'SUCCESS', E.transactionFailed, landed.hash);
    const paid = landed.returnValue ? scI128(landed.returnValue) : 0n;
    return { success: true, transaction: landed.hash, network: this.opts.network, amount: paid.toString(), extra: { channelState: stateOf(pl.channelId, await this.read(pl.channelId)) } };
  }
}

export function scI128(v: xdr.ScVal): bigint {
  if (v.type !== 'scvI128') throw new Error(`expected i128, got ${v.type}`);
  const parts = (v as unknown as { i128: { hi: bigint; lo: bigint } }).i128;
  return (BigInt.asIntN(64, parts.hi) << 64n) | BigInt.asUintN(64, parts.lo);
}
