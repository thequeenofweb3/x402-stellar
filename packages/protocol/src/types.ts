// SPDX-License-Identifier: Apache-2.0
/**
 * x402 v2 wire types.
 *
 * These mirror the core specification (specs/x402-specification-v2.md in
 * x402-foundation/x402) and the Stellar binding of the `exact` scheme
 * (specs/schemes/exact/scheme_exact_stellar.md). Field names are the wire
 * names; nothing here is Relay Mesh specific except where a type name starts
 * with `Mesh`.
 */

export const X402_VERSION = 2 as const;

export const STELLAR_TESTNET = "stellar:testnet" as const;
export const STELLAR_PUBNET = "stellar:pubnet" as const;
export type StellarNetwork = typeof STELLAR_TESTNET | typeof STELLAR_PUBNET;

export interface ResourceInfo {
  url: string;
  description?: string;
  mimeType?: string;
  serviceName?: string;
  tags?: string[];
  iconUrl?: string;
}

export interface PaymentRequirements {
  scheme: string;
  /** CAIP-2 network id, e.g. `stellar:testnet`. */
  network: string;
  /** Amount in atomic token units, as a decimal string. */
  amount: string;
  /** Token contract address (a SEP-41 `C...` address on Stellar). */
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra?: Record<string, unknown>;
}

export interface PaymentRequired {
  x402Version: number;
  error?: string;
  resource: ResourceInfo;
  accepts: PaymentRequirements[];
  extensions?: Record<string, unknown>;
}

/** Scheme-specific payload for `exact` on Stellar. */
export type ExactStellarPayload = {
  /** Base64 XDR of a transaction envelope with one invokeHostFunction op and signed auth entries. */
  transaction: string;
};

export interface PaymentPayload<P = Record<string, unknown>> {
  x402Version: number;
  resource?: ResourceInfo;
  accepted: PaymentRequirements;
  payload: P;
  extensions?: Record<string, unknown>;
}

/** Body of POST /verify and POST /settle. */
export interface FacilitatorRequest {
  x402Version: number;
  paymentPayload: PaymentPayload;
  paymentRequirements: PaymentRequirements;
}

export interface VerifyResponse {
  isValid: boolean;
  invalidReason?: string;
  invalidMessage?: string;
  payer?: string;
  extensions?: Record<string, unknown>;
  extra?: Record<string, unknown>;
}

export interface SettleResponse {
  success: boolean;
  errorReason?: string;
  errorMessage?: string;
  payer?: string;
  /** Transaction hash; empty string when nothing was broadcast. */
  transaction: string;
  network: string;
  amount?: string;
  extensions?: Record<string, unknown>;
}

export interface SupportedKind {
  x402Version: number;
  scheme: string;
  network: string;
  extra?: Record<string, unknown>;
}

export interface SupportedResponse {
  kinds: SupportedKind[];
  extensions: string[];
  signers: Record<string, string[]>;
}

// ------------------------------------------------------------------ Relay Mesh

/** Key under which Relay Mesh puts its data in an x402 `extensions` object. */
export const MESH_EXTENSION = "relay-mesh" as const;

/**
 * Extra detail a Relay Mesh node attaches to a failed SettleResponse when the
 * payer's authorization was already consumed on-chain, i.e. this exact payment
 * has been settled before (by this node or any other facilitator).
 */
export interface MeshSettleExtension {
  /** The payer's auth-entry nonce exists on the ledger: the authorization was used. */
  authorizationConsumed?: boolean;
  /** Hash of the transaction that settled this payment, when it could be located. */
  priorSettlement?: { transaction: string; ledger: number };
  /** Node that produced the response. */
  node?: string;
  /** Number of payments settled in the same transaction (batching). */
  batchSize?: number;
  /** Where the node spent its time on this request, in milliseconds. */
  timings?: NodeTimings;
}

/**
 * Per-request time breakdown a Relay Mesh node reports. All figures are wall
 * time in milliseconds; a phase that did not run is absent.
 */
export interface NodeTimings {
  /** Enforcing-mode simulation: one RPC round trip. */
  simulateMs?: number;
  /** `getLatestLedger`, only when the simulation response carried no ledger. */
  latestLedgerMs?: number;
  /** Whole verification, offline checks included. */
  verifyMs?: number;
  /** Waiting for a batch window or for this node's signer to be free. */
  queueMs?: number;
  /** Reading the signer's sequence number; 0 when it was known locally. */
  accountMs?: number;
  /** `sendTransaction`: one RPC round trip. */
  sendMs?: number;
  /** From broadcast until the transaction was seen in a closed ledger. */
  confirmMs?: number;
  /** Confirmation polls made. */
  polls?: number;
  totalMs?: number;
}

/** PRD 8.1 `POST /x402/v1/verify` response. */
export interface MeshVerifyResponse {
  verified: boolean;
  reason?: string;
  /** Handle for `POST /x402/v1/settle`. Empty when `verified` is false. */
  settlement_ref: string;
  payer?: string;
}

export interface MeshSettleRequest {
  settlement_ref: string;
}

export type MeshSettleStatus = "submitted" | "confirmed" | "failed";

/** PRD 8.1 `POST /x402/v1/settle` response. */
export interface MeshSettleResponse {
  soroban_tx_hash: string;
  status: MeshSettleStatus;
  reason?: string;
  payer?: string;
  network?: string;
}

export type NodeHealthStatus = "ok" | "degraded" | "down";

/** PRD 8.1 `GET /x402/v1/health` response. */
export interface MeshHealthResponse {
  status: NodeHealthStatus;
  version: string;
  /** ISO-8601 time of the node's last confirmed settlement, or null if none yet. */
  last_settlement_ts: string | null;
  // Fields below are additive and optional for conformance.
  node_id?: string;
  network?: string;
  signers?: string[];
  latest_ledger?: number;
  uptime_seconds?: number;
  detail?: string;
}

/** Header a gateway sets when a request is a retry after another node failed. */
export const FAILED_OVER_FROM_HEADER = "x-relay-failed-over-from";

/** Reason codes. The `invalid_exact_stellar_*` strings match the reference implementation. */
export const Reason = {
  invalidX402Version: "invalid_x402_version",
  unsupportedScheme: "unsupported_scheme",
  networkMismatch: "network_mismatch",
  invalidNetwork: "invalid_network",
  invalidPayload: "invalid_payload",
  invalidPaymentRequirements: "invalid_payment_requirements",
  malformed: "invalid_exact_stellar_payload_malformed",
  wrongOperation: "invalid_exact_stellar_payload_wrong_operation",
  unsafeSource: "invalid_exact_stellar_payload_unsafe_tx_or_op_source",
  wrongAsset: "invalid_exact_stellar_payload_wrong_asset",
  wrongFunctionName: "invalid_exact_stellar_payload_wrong_function_name",
  facilitatorIsPayer: "invalid_exact_stellar_payload_facilitator_is_payer",
  wrongRecipient: "invalid_exact_stellar_payload_wrong_recipient",
  wrongAmount: "invalid_exact_stellar_payload_wrong_amount",
  simulationFailed: "invalid_exact_stellar_payload_simulation_failed",
  feeExceedsMaximum: "invalid_exact_stellar_payload_fee_exceeds_maximum",
  eventNotTransfer: "invalid_exact_stellar_payload_event_not_transfer",
  eventMissingContractId: "invalid_exact_stellar_payload_event_missing_contract_id",
  eventWrongAsset: "invalid_exact_stellar_payload_event_wrong_asset",
  noTransferEvents: "invalid_exact_stellar_payload_no_transfer_events",
  multipleTransfers: "invalid_exact_stellar_payload_multiple_transfers",
  eventWrongFrom: "invalid_exact_stellar_payload_event_wrong_from",
  eventWrongTo: "invalid_exact_stellar_payload_event_wrong_to",
  eventWrongAmount: "invalid_exact_stellar_payload_event_wrong_amount",
  noAuthEntries: "invalid_exact_stellar_payload_no_auth_entries",
  unsupportedCredentialType: "invalid_exact_stellar_payload_unsupported_credential_type",
  facilitatorInAuth: "invalid_exact_stellar_payload_facilitator_in_auth",
  expirationTooFar: "invalid_exact_stellar_signature_expiration_too_far",
  hasSubInvocations: "invalid_exact_stellar_payload_has_subinvocations",
  missingPayerSignature: "invalid_exact_stellar_payload_missing_payer_signature",
  unexpectedPendingSignatures: "invalid_exact_stellar_payload_unexpected_pending_signatures",
  // Checks this implementation adds on top of the reference. They only ever
  // reject payloads the reference would also reject later, at simulation.
  authInvocationMismatch: "invalid_exact_stellar_payload_auth_invocation_mismatch",
  invalidPayerSignature: "invalid_exact_stellar_payload_invalid_payer_signature",
  signatureExpired: "invalid_exact_stellar_signature_expired",
  signerSelectionFailed: "settle_exact_stellar_signer_selection_failed",
  signingFailed: "settle_exact_stellar_transaction_signing_failed",
  submissionFailed: "settle_exact_stellar_transaction_submission_failed",
  transactionFailed: "settle_exact_stellar_transaction_failed",
  settlementPending: "settlement_pending",
  unexpectedVerifyError: "unexpected_verify_error",
  unexpectedSettleError: "unexpected_settle_error",
  unknownSettlementRef: "unknown_settlement_ref",
} as const;

export type ReasonCode = (typeof Reason)[keyof typeof Reason];
