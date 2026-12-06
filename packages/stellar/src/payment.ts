// SPDX-License-Identifier: Apache-2.0
import {
  Account,
  Address,
  authorizeEntry,
  BASE_FEE,
  Keypair,
  nativeToScVal,
  Operation,
  rpc,
  TransactionBuilder,
  type xdr,
} from "@stellar/stellar-sdk";
import {
  type ExactStellarPayload,
  type PaymentPayload,
  type PaymentRequirements,
  type ResourceInfo,
  X402_VERSION,
} from "@relay-mesh/protocol";
import type { PayerSigner } from "./auth.ts";
import { decodeAuthEntry } from "./decode.ts";
import { estimateLedgerSeconds, ledgersForTimeout, type NetworkConfig, rpcServer } from "./network.ts";

/** All-zero account used as a placeholder transaction source; the facilitator replaces it. */
export const NULL_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

export interface BuildExactPaymentOptions {
  requirements: PaymentRequirements;
  /**
   * The payer. Only signs the authorization entry, never a transaction. A
   * `Keypair` is a classic account signing with its own key; a `PayerSigner`
   * covers multisig accounts and contract accounts.
   */
  payer: Keypair | PayerSigner;
  network: NetworkConfig;
  server?: rpc.Server;
  resource?: ResourceInfo;
  /**
   * Deviations from the requirements. Used by the conformance suite to build
   * payloads a facilitator must reject; a normal client never sets these.
   */
  overrides?: {
    to?: string;
    amount?: bigint;
    asset?: string;
    /** Absolute signature expiration ledger. */
    expirationLedger?: number;
    /** Sign with this key instead of the payer's. */
    signWith?: Keypair;
    /** Leave the authorization entry unsigned. */
    skipSigning?: boolean;
    txSource?: string;
    /** Edit the entries simulation asked for before they are signed. */
    mutateBeforeSigning?: (entries: xdr.SorobanAuthorizationEntry[]) => xdr.SorobanAuthorizationEntry[];
    /** Edit signed entries before they are attached. */
    mutateAuth?: (entries: xdr.SorobanAuthorizationEntry[]) => xdr.SorobanAuthorizationEntry[];
    /** Skip the confirming enforcing-mode simulation (needed for deliberately broken payloads). */
    skipFinalSimulation?: boolean;
  };
}

export interface BuiltExactPayment {
  paymentPayload: PaymentPayload<ExactStellarPayload>;
  expirationLedger: number;
  nonces: bigint[];
}

/**
 * Builds an x402 `exact` payment for Stellar: a `transfer(from, to, amount)`
 * call on the token contract whose authorization entry is signed by the payer
 * and expires `ceil(maxTimeoutSeconds / ledgerSeconds)` ledgers from now.
 */
export async function buildExactPayment(opts: BuildExactPaymentOptions): Promise<BuiltExactPayment> {
  const { requirements, payer, network } = opts;
  const o = opts.overrides ?? {};
  const server = opts.server ?? rpcServer(network);
  const from = payer instanceof Keypair ? payer.publicKey() : payer.address;
  const sign = (entry: xdr.SorobanAuthorizationEntry, expiration: number) => {
    const key = o.signWith ?? (payer instanceof Keypair ? payer : undefined);
    return key ? authorizeEntry(entry, key, expiration, network.passphrase) : (payer as PayerSigner).authorize(entry, expiration, network.passphrase);
  };
  const asset = o.asset ?? requirements.asset;

  const [latest, ledgerSeconds] = await Promise.all([server.getLatestLedger(), estimateLedgerSeconds(network)]);
  const expirationLedger =
    o.expirationLedger ??
    latest.sequence + ledgersForTimeout(requirements.maxTimeoutSeconds, ledgerSeconds);

  const build = (operation: xdr.Operation) =>
    new TransactionBuilder(new Account(o.txSource ?? NULL_ACCOUNT, "0"), {
      fee: BASE_FEE,
      networkPassphrase: network.passphrase,
    })
      .addOperation(operation)
      .setTimeout(requirements.maxTimeoutSeconds)
      .build();

  const unsigned = build(
    Operation.invokeContractFunction({
      contract: asset,
      function: "transfer",
      args: [
        Address.fromString(from).toScVal(),
        Address.fromString(o.to ?? requirements.payTo).toScVal(),
        nativeToScVal(o.amount ?? BigInt(requirements.amount), { type: "i128" }),
      ],
    }),
  );

  // Recording-mode simulation tells us which authorization entries the call needs.
  // stellar-sdk 17 asks for CAP-71 `addressV2` credentials by default; this
  // client keeps the legacy `address` credentials it sent under 16.x. The flag
  // is transitional: the SDK documents it as a no-op from protocol 28.
  const recorded = await server.simulateTransaction(unsigned, undefined, undefined, false);
  if (!rpc.Api.isSimulationSuccess(recorded)) {
    const detail = rpc.Api.isSimulationError(recorded) ? recorded.error : "restore required";
    throw new Error(`payment simulation failed: ${detail}`);
  }
  const required = recorded.result?.auth ?? [];
  const mine = required.filter((e) => decodeAuthEntry(e).address === from);
  if (mine.length !== 1 || required.length !== 1) {
    throw new Error(
      `expected exactly one authorization entry for ${from}, simulation asked for ${required.length}`,
    );
  }

  let entries = o.mutateBeforeSigning ? o.mutateBeforeSigning(required) : required;
  if (!o.skipSigning) {
    entries = await Promise.all(entries.map((e) => sign(e, expirationLedger)));
  }
  if (o.mutateAuth) entries = o.mutateAuth(entries);

  const firstOp = unsigned.operations[0];
  if (!firstOp || firstOp.type !== "invokeHostFunction") throw new Error("unreachable: not an invoke op");
  const signedTx = build(Operation.invokeHostFunction({ func: firstOp.func, auth: entries }));

  let finalXdr = signedTx.toXdr();
  if (!o.skipFinalSimulation) {
    // Enforcing-mode simulation: proves the signature is accepted before we hand it over.
    const enforced = await server.simulateTransaction(signedTx);
    if (!rpc.Api.isSimulationSuccess(enforced)) {
      const detail = rpc.Api.isSimulationError(enforced) ? enforced.error : "restore required";
      throw new Error(`signed payment does not simulate: ${detail}`);
    }
    finalXdr = rpc.assembleTransaction(signedTx, enforced).build().toXdr();
  }

  return {
    paymentPayload: {
      x402Version: X402_VERSION,
      ...(opts.resource ? { resource: opts.resource } : {}),
      accepted: requirements,
      payload: { transaction: finalXdr },
    },
    expirationLedger,
    nonces: entries.map((e) => decodeAuthEntry(e).nonce ?? 0n),
  };
}
