// SPDX-License-Identifier: Apache-2.0
import {
  Address,
  FeeBumpTransaction,
  scValToNative,
  StrKey,
  type Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";

export type CredentialKind = "address" | "addressV2" | "sourceAccount" | "other";

export interface DecodedAuthEntry {
  raw: xdr.SorobanAuthorizationEntry;
  credentialKind: CredentialKind;
  /** Address the entry authorizes on behalf of; undefined for non-address credentials. */
  address?: string;
  nonce?: bigint;
  signatureExpirationLedger?: number;
  /** True when the credential's signature field is anything other than void. */
  signed: boolean;
  /** Root invocation as (contract, function, args) when it is a contract call. */
  invocation?: { contract: string; functionName: string; args: xdr.ScVal[] };
  subInvocationCount: number;
}

export interface DecodedTransfer {
  from: string;
  to: string;
  amount: bigint;
}

export interface DecodedExactTransaction {
  transaction: Transaction;
  txSource: string;
  opSource?: string;
  operationCount: number;
  operationType: string;
  /** Present only when the single operation is an invokeContract host function. */
  call?: { contract: string; functionName: string; args: xdr.ScVal[] };
  /** Present only when the call is `transfer` with three well-typed arguments. */
  transfer?: DecodedTransfer;
  hostFunction?: xdr.HostFunction;
  auth: DecodedAuthEntry[];
}

export class MalformedTransactionError extends Error {}

/** `credentials.addressV2()` exists from stellar-sdk 16.3 (CAP-71); older XDR lacks it. */
function addressCredentials(
  credentials: xdr.SorobanCredentials,
): { kind: CredentialKind; creds?: xdr.SorobanAddressCredentials } {
  const name = credentials.switch().name;
  if (name === "sorobanCredentialsAddress") return { kind: "address", creds: credentials.address() };
  if (name === "sorobanCredentialsAddressV2") {
    const v2 = (credentials as unknown as { addressV2(): xdr.SorobanAddressCredentials }).addressV2();
    return { kind: "addressV2", creds: v2 };
  }
  if (name === "sorobanCredentialsSourceAccount") return { kind: "sourceAccount" };
  return { kind: "other" };
}

export function decodeAuthEntry(raw: xdr.SorobanAuthorizationEntry): DecodedAuthEntry {
  const { kind, creds } = addressCredentials(raw.credentials());
  const root = raw.rootInvocation();
  const fn = root.function();
  let invocation: DecodedAuthEntry["invocation"];
  if (fn.switch().name === "sorobanAuthorizedFunctionTypeContractFn") {
    const c = fn.contractFn();
    invocation = {
      contract: Address.fromScAddress(c.contractAddress()).toString(),
      functionName: c.functionName().toString(),
      args: c.args(),
    };
  }
  return {
    raw,
    credentialKind: kind,
    address: creds ? Address.fromScAddress(creds.address()).toString() : undefined,
    nonce: creds ? BigInt(creds.nonce().toString()) : undefined,
    signatureExpirationLedger: creds?.signatureExpirationLedger(),
    signed: creds ? creds.signature().switch().name !== "scvVoid" : false,
    invocation,
    subInvocationCount: root.subInvocations().length,
  };
}

function scAddressString(val: xdr.ScVal): string | undefined {
  if (val.switch().name !== "scvAddress") return undefined;
  return Address.fromScVal(val).toString();
}

function scI128(val: xdr.ScVal): bigint | undefined {
  if (val.switch().name !== "scvI128") return undefined;
  const native: unknown = scValToNative(val);
  return typeof native === "bigint" ? native : undefined;
}

/**
 * Decodes the XDR an x402 client sends for `exact` on Stellar. Throws
 * MalformedTransactionError when it is not a plain (non fee-bump) transaction
 * envelope; every other oddity is reported through the returned structure so
 * the verifier can map it to a precise reason code.
 */
export function decodeExactTransaction(
  transactionXdr: string,
  networkPassphrase: string,
): DecodedExactTransaction {
  let parsed: Transaction | FeeBumpTransaction;
  try {
    parsed = TransactionBuilder.fromXDR(transactionXdr, networkPassphrase);
  } catch (err) {
    throw new MalformedTransactionError(`transaction XDR does not decode: ${(err as Error).message}`);
  }
  if (parsed instanceof FeeBumpTransaction) {
    throw new MalformedTransactionError("fee-bump envelopes are not accepted as payment payloads");
  }
  const transaction = parsed;
  const op = transaction.operations[0];
  const decoded: DecodedExactTransaction = {
    transaction,
    txSource: transaction.source,
    opSource: op?.source,
    operationCount: transaction.operations.length,
    operationType: op?.type ?? "none",
    auth: [],
  };
  if (!op || op.type !== "invokeHostFunction") return decoded;

  decoded.hostFunction = op.func;
  decoded.auth = (op.auth ?? []).map(decodeAuthEntry);
  if (op.func.switch().name !== "hostFunctionTypeInvokeContract") return decoded;

  const invoke = op.func.invokeContract();
  const args = invoke.args();
  decoded.call = {
    contract: Address.fromScAddress(invoke.contractAddress()).toString(),
    functionName: invoke.functionName().toString(),
    args,
  };
  if (decoded.call.functionName === "transfer" && args.length === 3) {
    const [a0, a1, a2] = args as [xdr.ScVal, xdr.ScVal, xdr.ScVal];
    const from = scAddressString(a0);
    const to = scAddressString(a1);
    const amount = scI128(a2);
    if (from && to && amount !== undefined) decoded.transfer = { from, to, amount };
  }
  return decoded;
}

export function scValsEqual(a: xdr.ScVal[], b: xdr.ScVal[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((v, i) => v.toXDR("base64") === (b[i] as xdr.ScVal).toXDR("base64"));
}

export const isAccountAddress = (address: string) => StrKey.isValidEd25519PublicKey(address);
