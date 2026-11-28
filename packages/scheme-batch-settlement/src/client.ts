// SPDX-License-Identifier: Apache-2.0
// Client side of the draft binding: build channel configs, sign cumulative
// vouchers, build the deposit transaction with a short-lived payer auth entry,
// and apply PAYMENT-RESPONSE updates (client verification rules).
import {
  Account,
  Address,
  Operation,
  TransactionBuilder,
  authorizeEntry,
  xdr,
  type Keypair,
} from '@stellar/stellar-sdk';
import {
  channelId,
  configScVal,
  i128ScVal,
  signHex,
  verifyHex,
  voucherMessage,
  type ChannelConfig,
  type Domain,
} from './encoding.ts';
import type { DepositPayload, PaymentRequirements, RefundPayload, SettleResponse, Voucher, VoucherPayload } from './types.ts';

export const ESTIMATED_LEDGER_SECONDS = 5;

export interface ClientOptions {
  domain: Domain;
  networkPassphrase: string;
  /** Channel contracts this client will deposit into. */
  allowedContracts: readonly string[];
  /** Upper bound on any single deposit, in atomic units. */
  maxDeposit: bigint;
}

export function makeConfig(
  req: PaymentRequirements,
  payer: string,
  payerAuthorizer: string,
  salt: string,
): ChannelConfig {
  return {
    payer,
    payerAuthorizer,
    receiver: req.payTo,
    receiverAuthorizer: req.extra.receiverAuthorizer,
    token: req.asset,
    withdrawDelay: req.extra.withdrawDelay,
    salt,
  };
}

export function signVoucher(signer: Keypair, cid: string, maxClaimable: bigint, d: Domain): Voucher {
  return { channelId: cid, maxClaimableAmount: maxClaimable.toString(), signature: signHex(signer, voucherMessage(cid, maxClaimable, d)) };
}

/** The host function a deposit transaction must carry (shared with the facilitator check). */
export function depositHostFunction(contract: string, config: ChannelConfig, amount: bigint): xdr.HostFunction {
  return xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(contract).toScAddress(),
      functionName: 'deposit',
      args: [configScVal(config), i128ScVal(amount)],
    }),
  );
}

function tokenTransferInvocation(token: string, from: string, to: string, amount: bigint): xdr.SorobanAuthorizedInvocation {
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: Address.fromString(token).toScAddress(),
        functionName: 'transfer',
        args: [Address.fromString(from).toScVal(), Address.fromString(to).toScVal(), i128ScVal(amount)],
      }),
    ),
    subInvocations: [],
  });
}

/**
 * Unsigned payer auth entry for `deposit(config, amount)`: root is the deposit
 * call, with the token transfer into the contract as its only sub-invocation.
 * Built without simulation so the client needs no RPC beyond the latest ledger.
 */
export function depositAuthEntry(contract: string, config: ChannelConfig, amount: bigint, nonce: bigint): xdr.SorobanAuthorizationEntry {
  const fn = depositHostFunction(contract, config, amount);
  if (fn.type !== 'hostFunctionTypeInvokeContract') throw new Error('unreachable');
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
      new xdr.SorobanAddressCredentials({
        address: Address.fromString(config.payer).toScAddress(),
        nonce,
        signatureExpirationLedger: 0,
        signature: xdr.ScVal.scvVoid(),
      }),
    ),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(fn.invokeContract),
      subInvocations: [tokenTransferInvocation(config.token, config.payer, contract, amount)],
    }),
  });
}

function randomNonce(): bigint {
  const b = new BigInt64Array(1);
  crypto.getRandomValues(b);
  return b[0]!;
}

export class BatchSettlementClient {
  readonly opts: ClientOptions;
  /** Local confirmed watermark per channel (client verification rules). */
  readonly charged = new Map<string, bigint>();

  constructor(opts: ClientOptions) {
    this.opts = opts;
  }

  private checkReq(req: PaymentRequirements): void {
    if (!this.opts.allowedContracts.includes(req.extra.channelContract)) {
      throw new Error(`channel contract ${req.extra.channelContract} not in local allowlist`);
    }
    if (req.extra.channelContract !== this.opts.domain.contractId) throw new Error('domain contract mismatch');
  }

  /**
   * Opens or tops up a channel. The payer signs one Soroban auth entry valid
   * for ceil(maxTimeoutSeconds / 5) ledgers; the facilitator rebuilds the
   * transaction with its own source account and pays the fee.
   */
  async buildDeposit(
    req: PaymentRequirements,
    config: ChannelConfig,
    payer: Keypair,
    voucherSigner: Keypair,
    depositAmount: bigint,
    latestLedger: number,
  ): Promise<DepositPayload> {
    this.checkReq(req);
    if (depositAmount <= 0n || depositAmount > this.opts.maxDeposit) throw new Error('deposit outside local bounds');
    if (payer.publicKey() !== config.payer) throw new Error('payer key does not match config.payer');
    const cid = channelId(config, this.opts.domain);
    const prev = this.charged.get(cid) ?? 0n;
    const voucher = signVoucher(voucherSigner, cid, prev + BigInt(req.amount), this.opts.domain);
    const validUntil = latestLedger + Math.ceil(req.maxTimeoutSeconds / ESTIMATED_LEDGER_SECONDS);
    const entry = await authorizeEntry(
      depositAuthEntry(req.extra.channelContract, config, depositAmount, randomNonce()),
      payer,
      validUntil,
      this.opts.networkPassphrase,
    );
    // Source and sequence are placeholders: the facilitator replaces them.
    const tx = new TransactionBuilder(new Account(config.payer, '0'), { fee: '100', networkPassphrase: this.opts.networkPassphrase })
      .addOperation(Operation.invokeHostFunction({ func: depositHostFunction(req.extra.channelContract, config, depositAmount), auth: [entry] }))
      .setTimeout(req.maxTimeoutSeconds)
      .build();
    return { type: 'deposit', channelConfig: config, voucher, deposit: { amount: depositAmount.toString(), transaction: tx.toEnvelope().toXdr('base64') } };
  }

  buildVoucher(req: PaymentRequirements, config: ChannelConfig, voucherSigner: Keypair): VoucherPayload {
    this.checkReq(req);
    const cid = channelId(config, this.opts.domain);
    const prev = this.charged.get(cid) ?? 0n;
    return { type: 'voucher', channelConfig: config, voucher: signVoucher(voucherSigner, cid, prev + BigInt(req.amount), this.opts.domain) };
  }

  buildRefund(req: PaymentRequirements, config: ChannelConfig, voucherSigner: Keypair, amount?: bigint): RefundPayload {
    this.checkReq(req);
    const cid = channelId(config, this.opts.domain);
    const prev = this.charged.get(cid) ?? 0n;
    const p: RefundPayload = { type: 'refund', channelConfig: config, voucher: signVoucher(voucherSigner, cid, prev, this.opts.domain) };
    if (amount !== undefined) p.amount = amount.toString();
    return p;
  }

  /**
   * Steady-state rule: PAYMENT-RESPONSE extra is untrusted. Advance the local
   * watermark by chargedAmount only when chargedAmount <= amount and, if
   * present, channelState.chargedCumulativeAmount == previous + chargedAmount.
   */
  applyResponse(req: PaymentRequirements, cid: string, res: SettleResponse): boolean {
    const prev = this.charged.get(cid) ?? 0n;
    const raw = res.extra?.chargedAmount ?? '0';
    if (!/^(0|[1-9][0-9]*)$/.test(raw)) return false;
    const charged = BigInt(raw);
    if (charged > BigInt(req.amount)) return false;
    const cum = res.extra?.channelState?.chargedCumulativeAmount;
    if (cum !== undefined && cum !== (prev + charged).toString()) return false;
    this.charged.set(cid, prev + charged);
    return true;
  }

  /**
   * Corrective 402: adopt the server's chargedCumulativeAmount only if the
   * server also returns the last voucher and it verifies against our own
   * voucher signer.
   */
  applyCorrective(req: PaymentRequirements, cid: string, voucherSignerPub: string): boolean {
    const cs = req.extra.channelState;
    const vs = req.extra.voucherState;
    if (!cs || !vs || cs.channelId !== cid) return false;
    const signed = BigInt(vs.signedMaxClaimable);
    if (!verifyHex(voucherSignerPub, voucherMessage(cid, signed, this.opts.domain), vs.signature)) return false;
    const cum = BigInt(cs.chargedCumulativeAmount ?? cs.totalClaimed);
    if (cum > signed) return false;
    this.charged.set(cid, cum);
    return true;
  }
}
