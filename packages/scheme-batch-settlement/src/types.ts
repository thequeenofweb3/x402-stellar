// SPDX-License-Identifier: Apache-2.0
// x402 v2 wire shapes for the draft Stellar `batch-settlement` binding
// (drafts/scheme_batch_settlement_stellar.md). Local definitions; wiring into
// @x402/core's mechanism interfaces is ticket XBS-011.
import type { ChannelConfig } from './encoding.ts';

export const SCHEME = 'batch-settlement' as const;
export type StellarNetwork = 'stellar:testnet' | 'stellar:pubnet';

export const MIN_WITHDRAW_DELAY = 900;
export const MAX_WITHDRAW_DELAY = 2_592_000;

export interface BatchExtra {
  /** C... channel contract. Clients MUST check it against a local allowlist. */
  channelContract: string;
  /** G... strkey of the ed25519 key that signs cooperative refunds. */
  receiverAuthorizer: string;
  /** Seconds, 900..2592000. */
  withdrawDelay: number;
  areFeesSponsored?: boolean;
  minDeposit?: string;
  /** Corrective 402 only. */
  channelState?: ChannelState;
  /** Corrective 402 only. */
  voucherState?: { signedMaxClaimable: string; signature: string };
}

export interface PaymentRequirements {
  scheme: string;
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: BatchExtra;
}

export interface Voucher {
  /** 64 hex chars. */
  channelId: string;
  /** Decimal i128 string, cumulative. */
  maxClaimableAmount: string;
  /** 128 hex chars, ed25519 over the voucher message. */
  signature: string;
}

export interface DepositPayload {
  type: 'deposit';
  channelConfig: ChannelConfig;
  voucher: Voucher;
  deposit: {
    amount: string;
    /** Base64 TransactionEnvelope: one invokeHostFunction calling deposit(config, amount), payer auth entry signed. */
    transaction: string;
  };
}

export interface VoucherPayload {
  type: 'voucher';
  channelConfig: ChannelConfig;
  voucher: Voucher;
}

export interface RefundPayload {
  type: 'refund';
  channelConfig: ChannelConfig;
  /** Zero-charge voucher: maxClaimableAmount == chargedCumulativeAmount. */
  voucher: Voucher;
  /** Omit for a full refund. */
  amount?: string;
}

export type ClientPayload = DepositPayload | VoucherPayload | RefundPayload;

/** Server-authored settle payloads. */
export interface ClaimRow {
  voucher: Voucher;
  /** New cumulative total paid to the receiver; <= voucher.maxClaimableAmount. */
  totalClaimed: string;
}

export interface ClaimSettlePayload {
  type: 'claim';
  claims: ClaimRow[];
  /** receiverAuthorizer's ed25519 signature over the claim message. */
  claimAuthorizerSignature: string;
}

export interface RefundSettlePayload {
  type: 'refund';
  channelConfig: ChannelConfig;
  voucher: Voucher;
  amount: string;
  refundNonce: string;
  refundAuthorizerSignature: string;
  /** Required when voucher.maxClaimableAmount > on-chain totalClaimed: claims `totalClaimed` first. */
  claim?: { totalClaimed: string; claimAuthorizerSignature: string };
}

export interface FinalizeWithdrawSettlePayload {
  type: 'finalizeWithdraw';
  channelId: string;
}

export type SettlePayload = DepositPayload | ClaimSettlePayload | RefundSettlePayload | FinalizeWithdrawSettlePayload;

export interface PaymentPayload<P = ClientPayload> {
  x402Version: 2;
  accepted: PaymentRequirements;
  payload: P;
}

export interface ChannelState {
  channelId: string;
  balance: string;
  totalClaimed: string;
  /** Unix seconds, 0 when none. */
  withdrawRequestedAt: number;
  refundNonce: string;
  chargedCumulativeAmount?: string;
}

export interface VerifyResponse {
  isValid: boolean;
  invalidReason?: string;
  payer?: string;
  extra?: ChannelState;
}

export interface SettleResponse {
  success: boolean;
  errorReason?: string;
  /** Human-readable detail (upstream #3119). */
  errorMessage?: string;
  transaction: string;
  network: string;
  payer?: string;
  amount?: string;
  extra?: { channelState?: ChannelState; chargedAmount?: string; commitmentId?: string };
}

export const E = {
  scheme: 'invalid_batch_settlement_stellar_scheme',
  network: 'invalid_batch_settlement_stellar_network_mismatch',
  payloadType: 'invalid_batch_settlement_stellar_payload_type',
  payload: 'invalid_batch_settlement_stellar_payload',
  channelIdMismatch: 'invalid_batch_settlement_stellar_channel_id_mismatch',
  contractMismatch: 'invalid_batch_settlement_stellar_channel_contract_mismatch',
  tokenMismatch: 'invalid_batch_settlement_stellar_token_mismatch',
  receiverMismatch: 'invalid_batch_settlement_stellar_receiver_mismatch',
  receiverAuthorizerMismatch: 'invalid_batch_settlement_stellar_receiver_authorizer_mismatch',
  withdrawDelayMismatch: 'invalid_batch_settlement_stellar_withdraw_delay_mismatch',
  withdrawDelayOutOfRange: 'invalid_batch_settlement_stellar_withdraw_delay_out_of_range',
  voucherSignature: 'invalid_batch_settlement_stellar_voucher_signature',
  channelNotFound: 'invalid_batch_settlement_stellar_channel_not_found',
  channelStateReadFailed: 'invalid_batch_settlement_stellar_channel_state_read_failed',
  cumulativeExceedsBalance: 'invalid_batch_settlement_stellar_cumulative_exceeds_balance',
  cumulativeBelowClaimed: 'invalid_batch_settlement_stellar_cumulative_below_claimed',
  cumulativeMismatch: 'invalid_batch_settlement_stellar_cumulative_amount_mismatch',
  depositTransaction: 'invalid_batch_settlement_stellar_deposit_transaction',
  depositAuthExpiration: 'invalid_batch_settlement_stellar_deposit_auth_expiration',
  depositSimulationFailed: 'invalid_batch_settlement_stellar_deposit_simulation_failed',
  transactionFailed: 'invalid_batch_settlement_stellar_transaction_failed',
  refundAmountInvalid: 'invalid_batch_settlement_stellar_refund_amount_invalid',
  refundAuthorizerSignature: 'invalid_batch_settlement_stellar_refund_authorizer_signature',
  refundNonceMismatch: 'invalid_batch_settlement_stellar_refund_nonce_mismatch',
  claimPayload: 'invalid_batch_settlement_stellar_claim_payload',
  claimAuthorizerSignature: 'invalid_batch_settlement_stellar_claim_authorizer_signature',
} as const;
