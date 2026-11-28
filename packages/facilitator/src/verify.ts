// SPDX-License-Identifier: Apache-2.0
import { rpc } from "@stellar/stellar-sdk";
import {
  MESH_EXTENSION,
  type MeshSettleExtension,
  type NodeTimings,
  type PaymentPayload,
  type PaymentRequirements,
  Reason,
  type VerifyResponse,
  X402_VERSION,
} from "@relay-mesh/protocol";
import {
  checkPayerSignature,
  type DecodedAuthEntry,
  type DecodedExactTransaction,
  decodeExactTransaction,
  isAuthorizationConsumed,
  isStellarNetwork,
  ledgersForTimeout,
  MalformedTransactionError,
  type NetworkConfig,
  scanTransferEvents,
  scValsEqual,
} from "@relay-mesh/stellar";

export type RpcLike = Pick<
  rpc.Server,
  | "simulateTransaction"
  | "getLatestLedger"
  | "getAccount"
  | "sendTransaction"
  | "getTransaction"
  | "getLedgerEntries"
  | "getEvents"
>;

export interface VerifyContext {
  network: NetworkConfig;
  server: RpcLike;
  /** Every address this facilitator signs or pays fees with. */
  facilitatorAddresses: ReadonlySet<string>;
  /** When set, only these token contracts are served. */
  allowedAssets?: ReadonlySet<string>;
  /** Circuit breaker on the simulation-derived settlement fee, in stroops. */
  maxTransactionFeeStroops: number;
  /** Inclusion fee bid added on top of the resource fee, in stroops (>= 100). */
  inclusionFeeStroops: number;
  /** Ledgers of slack on the expiration bound, absorbing client/facilitator estimate skew. */
  expirationLedgerTolerance: number;
  ledgerSeconds: () => Promise<number>;
}

export interface VerifiedPayment {
  decoded: DecodedExactTransaction;
  payerEntry: DecodedAuthEntry;
  simulation: rpc.Api.SimulateTransactionSuccessResponse;
  latestLedger: number;
  settlementFeeStroops: number;
  timings: NodeTimings;
}

export interface VerifyOutcome {
  response: VerifyResponse;
  /** Present only when `response.isValid`. */
  verified?: VerifiedPayment;
  /** Set when verification failed because the authorization was already used on-chain. */
  authorizationConsumed?: boolean;
  /** Decoded payer entry, when decoding got that far (used for duplicate lookups). */
  payerEntry?: DecodedAuthEntry;
  decoded?: DecodedExactTransaction;
  timings?: NodeTimings;
}

const DEFAULT_TIMEOUT_SECONDS = 60;

function invalid(
  reason: string,
  payer?: string,
  message?: string,
  rest: Partial<VerifyOutcome> = {},
): VerifyOutcome {
  return {
    response: {
      isValid: false,
      invalidReason: reason,
      ...(payer ? { payer } : {}),
      ...(message ? { invalidMessage: message } : {}),
    },
    ...rest,
  };
}

/**
 * Verifies an x402 `exact` payment on Stellar against the rules in
 * specs/schemes/exact/scheme_exact_stellar.md.
 *
 * The function is read-only: it decodes, checks, and simulates, and never
 * submits anything. Checks run cheapest first, so a malformed or forged
 * payload is rejected before any RPC call is made.
 */
export async function verifyExactPayment(
  ctx: VerifyContext,
  payload: PaymentPayload,
  requirements: PaymentRequirements,
): Promise<VerifyOutcome> {
  let payer: string | undefined;
  try {
    // 1. Protocol.
    if (payload.x402Version !== X402_VERSION) return invalid(Reason.invalidX402Version);
    if (payload.accepted?.scheme !== "exact" || requirements.scheme !== "exact") {
      return invalid(Reason.unsupportedScheme);
    }
    if (requirements.network !== payload.accepted.network) return invalid(Reason.networkMismatch);
    if (!isStellarNetwork(requirements.network) || requirements.network !== ctx.network.network) {
      return invalid(Reason.invalidNetwork);
    }
    let expectedAmount: bigint;
    try {
      expectedAmount = BigInt(requirements.amount);
    } catch {
      return invalid(Reason.invalidPaymentRequirements, undefined, "amount is not an integer");
    }

    // 2. Transaction structure.
    const txXdr = (payload.payload as { transaction?: unknown } | undefined)?.transaction;
    if (typeof txXdr !== "string" || txXdr.length === 0) return invalid(Reason.malformed);
    let decoded: DecodedExactTransaction;
    try {
      decoded = decodeExactTransaction(txXdr, ctx.network.passphrase);
    } catch (err) {
      if (err instanceof MalformedTransactionError) return invalid(Reason.malformed, undefined, err.message);
      throw err;
    }
    if (decoded.operationCount !== 1 || decoded.operationType !== "invokeHostFunction") {
      return invalid(Reason.wrongOperation);
    }

    // 4. Facilitator safety: the client must not name us as a source.
    if (
      ctx.facilitatorAddresses.has(decoded.txSource) ||
      (decoded.opSource !== undefined && ctx.facilitatorAddresses.has(decoded.opSource))
    ) {
      return invalid(Reason.unsafeSource);
    }
    if (!decoded.call) return invalid(Reason.wrongOperation);
    if (decoded.call.contract !== requirements.asset) return invalid(Reason.wrongAsset);
    if (ctx.allowedAssets && !ctx.allowedAssets.has(requirements.asset)) {
      return invalid(Reason.wrongAsset, undefined, "asset is not served by this facilitator");
    }
    if (decoded.call.functionName !== "transfer" || decoded.call.args.length !== 3) {
      return invalid(Reason.wrongFunctionName);
    }
    if (!decoded.transfer) {
      return invalid(Reason.wrongFunctionName, undefined, "transfer arguments are not (address, address, i128)");
    }
    const { from, to, amount } = decoded.transfer;
    payer = from;
    const base = { decoded };
    if (ctx.facilitatorAddresses.has(from)) return invalid(Reason.facilitatorIsPayer, undefined, undefined, base);
    if (to !== requirements.payTo) return invalid(Reason.wrongRecipient, from, undefined, base);
    if (amount !== expectedAmount) return invalid(Reason.wrongAmount, from, undefined, base);

    // 3. Authorization entries, offline part.
    if (decoded.auth.length === 0) return invalid(Reason.noAuthEntries, from, undefined, base);
    let payerEntry: DecodedAuthEntry | undefined;
    for (const entry of decoded.auth) {
      if (entry.credentialKind !== "address" && entry.credentialKind !== "addressV2") {
        return invalid(Reason.unsupportedCredentialType, from, undefined, base);
      }
      if (entry.address && ctx.facilitatorAddresses.has(entry.address)) {
        return invalid(Reason.facilitatorInAuth, from, undefined, base);
      }
      if (entry.subInvocationCount > 0) return invalid(Reason.hasSubInvocations, from, undefined, base);
      // The entry must authorize exactly the transfer in the transaction and nothing else.
      const inv = entry.invocation;
      if (
        entry.address !== from ||
        !inv ||
        inv.contract !== decoded.call.contract ||
        inv.functionName !== "transfer" ||
        !scValsEqual(inv.args, decoded.call.args)
      ) {
        return invalid(
          Reason.authInvocationMismatch,
          from,
          "authorization entry does not match the transfer in the transaction",
          base,
        );
      }
      if (!entry.signed) return invalid(Reason.missingPayerSignature, from, undefined, base);
      payerEntry ??= entry;
    }
    if (!payerEntry) return invalid(Reason.missingPayerSignature, from, undefined, base);
    if (decoded.auth.length !== 1) {
      return invalid(
        Reason.unexpectedPendingSignatures,
        from,
        "a transfer needs exactly one authorization entry",
        base,
      );
    }
    const withEntry = { decoded, payerEntry };
    if (checkPayerSignature(payerEntry, ctx.network.passphrase) === "invalid") {
      return invalid(Reason.invalidPayerSignature, from, undefined, withEntry);
    }

    // 5. Simulation against current ledger state. With signed entries attached
    // this runs in enforcing mode: signature, nonce and balance are all checked.
    // It is the one RPC round trip verification needs: the response names the
    // ledger it ran against, which is the ledger the expiration bound is
    // measured from, so no separate "latest ledger" call is made.
    const started = Date.now();
    const timings: NodeTimings = {};
    const ledgerSeconds = ctx.ledgerSeconds();
    ledgerSeconds.catch(() => undefined);
    const simulation = await ctx.server.simulateTransaction(decoded.transaction);
    timings.simulateMs = Date.now() - started;
    let latestLedger = simulation.latestLedger;
    if (!Number.isInteger(latestLedger) || latestLedger <= 0) {
      const asked = Date.now();
      latestLedger = (await ctx.server.getLatestLedger()).sequence;
      timings.latestLedgerMs = Date.now() - asked;
    }
    const withTimings = { ...withEntry, timings };

    // Expiration window.
    const maxTimeoutSeconds = requirements.maxTimeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS;
    const maxLedger = latestLedger + ledgersForTimeout(maxTimeoutSeconds, await ledgerSeconds);
    const expiration = payerEntry.signatureExpirationLedger ?? 0;
    if (expiration > maxLedger + ctx.expirationLedgerTolerance) {
      return invalid(Reason.expirationTooFar, from, undefined, withTimings);
    }
    if (expiration < latestLedger) {
      return invalid(Reason.signatureExpired, from, `expired at ledger ${expiration}, now ${latestLedger}`, withTimings);
    }

    if (!rpc.Api.isSimulationSuccess(simulation)) {
      const detail = rpc.Api.isSimulationError(simulation) ? simulation.error : "archived state needs restore";
      // A consumed nonce is the usual cause for a previously valid payment: say so.
      let consumed = false;
      try {
        consumed = await isAuthorizationConsumed(ctx.server, payerEntry);
      } catch {
        // Best effort; the verdict is "invalid" either way.
      }
      const out = invalid(Reason.simulationFailed, from, firstLine(detail), {
        ...withTimings,
        authorizationConsumed: consumed,
      });
      if (consumed) {
        const ext: MeshSettleExtension = { authorizationConsumed: true };
        out.response.extensions = { [MESH_EXTENSION]: ext };
      }
      return out;
    }

    const settlementFeeStroops = Number.parseInt(simulation.minResourceFee, 10) + ctx.inclusionFeeStroops;
    if (settlementFeeStroops > ctx.maxTransactionFeeStroops) {
      return invalid(
        Reason.feeExceedsMaximum,
        from,
        `simulation-derived fee ${settlementFeeStroops} stroops exceeds ceiling ${ctx.maxTransactionFeeStroops} stroops`,
        withEntry,
      );
    }

    // 4 (cont). The only balance change may be the expected transfer.
    const scan = scanTransferEvents(simulation.events);
    if (!scan.ok) {
      const reason =
        scan.problem === "not_transfer"
          ? Reason.eventNotTransfer
          : scan.problem === "missing_contract_id"
            ? Reason.eventMissingContractId
            : Reason.unexpectedVerifyError;
      return invalid(reason, from, undefined, withTimings);
    }
    if (scan.transfers.length === 0) return invalid(Reason.noTransferEvents, from, undefined, withTimings);
    if (scan.transfers.length > 1) return invalid(Reason.multipleTransfers, from, undefined, withTimings);
    const ev = scan.transfers[0]!;
    if (ev.contract !== requirements.asset) return invalid(Reason.eventWrongAsset, from, undefined, withTimings);
    if (ev.from !== from) return invalid(Reason.eventWrongFrom, from, undefined, withTimings);
    if (ev.to !== requirements.payTo) return invalid(Reason.eventWrongTo, from, undefined, withTimings);
    if (ev.amount !== expectedAmount) return invalid(Reason.eventWrongAmount, from, undefined, withTimings);

    return {
      response: { isValid: true, payer: from },
      verified: { decoded, payerEntry, simulation, latestLedger, settlementFeeStroops, timings },
      payerEntry,
      decoded,
      timings,
    };
  } catch (err) {
    return invalid(Reason.unexpectedVerifyError, payer, firstLine((err as Error).message));
  }
}

function firstLine(text: string): string {
  const line = text.split("\n").find((l) => l.trim().length > 0) ?? text;
  return line.length > 300 ? `${line.slice(0, 300)}...` : line;
}
