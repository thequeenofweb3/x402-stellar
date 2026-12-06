// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from "node:crypto";
import { StrKey, xdr } from "@stellar/stellar-sdk";
import {
  MESH_EXTENSION,
  type MeshHealthResponse,
  type MeshSettleExtension,
  type MeshSettleResponse,
  type MeshVerifyResponse,
  type NodeHealthStatus,
  type NodeTimings,
  type PaymentPayload,
  type PaymentRequirements,
  paymentFingerprint,
  Reason,
  resourceDomain,
  type SettleResponse,
  type SupportedResponse,
  type VerifyResponse,
  X402_VERSION,
} from "@relay-mesh/protocol";
import {
  type DecodedAuthEntry,
  estimateLedgerSeconds,
  findSettlementTransaction,
  isAuthorizationConsumed,
  type LocatedSettlement,
  type NetworkConfig,
  networkConfig,
  rpcServer,
} from "@relay-mesh/stellar";
import { type Db, insertRequestLog } from "@relay-mesh/store";
import { Batcher } from "./batcher.ts";
import { type NodeConfig, NODE_VERSION } from "./config.ts";
import { type BatchItem, SignerPool, type SubmitContext, type SubmitResult, submitBatch, submitSingle } from "./settle.ts";
import { type RpcLike, type VerifiedPayment, type VerifyContext, type VerifyOutcome, verifyExactPayment } from "./verify.ts";

/** Per-request context supplied by the HTTP layer. */
export interface RequestMeta {
  /** Node the caller failed over from, as reported by the gateway. */
  failedOverFrom?: string;
}

export interface RequestLogEntry {
  id: string;
  node_id: string;
  resource_server_domain: string | null;
  verified: boolean;
  settled: boolean;
  soroban_tx_hash: string | null;
  latency_ms: number;
  failed_over_from_node_id: string | null;
  failure_reason: string | null;
  created_at: string;
}

interface SettlementRef {
  payload: PaymentPayload;
  requirements: PaymentRequirements;
  createdAt: number;
  state: "open" | "settling" | "done";
  result?: MeshSettleResponse;
}

interface SelfCheck {
  at: number;
  rpcOk: boolean;
  rpcLatencyMs?: number;
  latestLedger?: number;
  lowBalance: string[];
  missingSigners: string[];
  error?: string;
  /** Self-checks in a row that got no answer from the RPC. */
  failures: number;
}

interface BatchedOutcome {
  result: SubmitResult;
  batchSize: number;
}

const REF_TTL_MS = 10 * 60_000;
const SELF_CHECK_INTERVAL_MS = 10_000;
/**
 * A self-check older than this means the node has lost track of its own state.
 * It is far longer than the interval because one check can itself take tens of
 * seconds on a slow link, and a slow RPC makes a node degraded, not down.
 */
const SELF_CHECK_STALE_MS = 90_000;
/** One unanswered self-check degrades the node; this many in a row take it down. */
const SELF_CHECK_FAILURES_DOWN = 2;
/** How far back to look for the transaction that consumed an authorization (~1 hour). */
const PRIOR_SETTLEMENT_LOOKBACK_LEDGERS = 720;

export interface NodeDeps {
  db?: Db;
  server?: RpcLike;
  onRequestLog?: (entry: RequestLogEntry) => void;
}

/**
 * A facilitator node: verifies x402 `exact` payments on Stellar and settles
 * them by sponsoring the transaction that carries the payer's authorization.
 * The node holds no payer or merchant funds and no payer keys; its own keys
 * only pay network fees.
 */
export class FacilitatorNode {
  readonly network: NetworkConfig;
  readonly server: RpcLike;
  private readonly pool: SignerPool;
  private readonly verifyCtx: VerifyContext;
  private readonly submitCtx: SubmitContext;
  private readonly batcher?: Batcher<BatchItem, BatchedOutcome | undefined>;
  private readonly refs = new Map<string, SettlementRef>();
  private readonly inFlight = new Map<string, Promise<unknown>>();
  private readonly startedAt = Date.now();
  private lastSettlementAt: Date | null = null;
  private recent: boolean[] = [];
  private selfCheck: SelfCheck = { at: 0, rpcOk: false, lowBalance: [], missingSigners: [], failures: 0 };
  private checking = false;
  private timer: NodeJS.Timeout | undefined;
  stats = { verifyRequests: 0, settleRequests: 0, settled: 0, batches: 0, batchedPayments: 0 };

  constructor(
    readonly config: NodeConfig,
    private readonly deps: NodeDeps = {},
  ) {
    this.network = networkConfig(config.network, { rpcUrl: config.rpcUrl, horizonUrl: config.horizonUrl });
    this.server = deps.server ?? rpcServer(this.network);
    this.pool = new SignerPool(config.signers);
    this.verifyCtx = {
      network: this.network,
      server: this.server,
      facilitatorAddresses: new Set(this.pool.addresses),
      allowedAssets: config.allowedAssets ? new Set(config.allowedAssets) : undefined,
      maxTransactionFeeStroops: config.maxTransactionFeeStroops,
      inclusionFeeStroops: config.inclusionFeeStroops,
      expirationLedgerTolerance: config.expirationLedgerTolerance,
      ledgerSeconds: () => estimateLedgerSeconds(this.network),
    };
    this.submitCtx = {
      server: this.server,
      networkPassphrase: this.network.passphrase,
      inclusionFeeStroops: config.inclusionFeeStroops,
      maxTransactionFeeStroops: config.maxTransactionFeeStroops,
      pollIntervalMs: 400,
    };
    if (config.batching.routerContract) {
      this.batcher = new Batcher({
        windowMs: config.batching.windowMs,
        maxBatchSize: config.batching.maxBatchSize,
        flush: (items) => this.flushBatch(items),
      });
    }
  }

  get signerAddresses(): string[] {
    return this.pool.addresses;
  }

  async start(): Promise<void> {
    // Warm the ledger-time estimate so the first verification does not wait on Horizon.
    void estimateLedgerSeconds(this.network);
    await this.runSelfCheck();
    this.timer = setInterval(() => void this.runSelfCheck(), SELF_CHECK_INTERVAL_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  // ------------------------------------------------------------ x402 surface

  supported(): SupportedResponse {
    return {
      kinds: [
        {
          x402Version: X402_VERSION,
          scheme: "exact",
          network: this.network.network,
          extra: { areFeesSponsored: true },
        },
      ],
      extensions: [],
      signers: { [this.network.network]: this.pool.addresses },
    };
  }

  async verify(
    payload: PaymentPayload,
    requirements: PaymentRequirements,
    meta: RequestMeta = {},
  ): Promise<VerifyResponse> {
    const started = Date.now();
    this.stats.verifyRequests += 1;
    const outcome = await verifyExactPayment(this.verifyCtx, payload, requirements);
    this.log(payload, meta, started, {
      verified: outcome.response.isValid,
      settled: false,
      hash: null,
      reason: outcome.response.invalidReason ?? null,
    });
    const timings: NodeTimings = { ...outcome.timings, verifyMs: Date.now() - started, totalMs: Date.now() - started };
    const prior = outcome.response.extensions?.[MESH_EXTENSION] as MeshSettleExtension | undefined;
    return {
      ...outcome.response,
      extensions: { ...outcome.response.extensions, [MESH_EXTENSION]: { ...prior, node: this.config.nodeId, timings } },
    };
  }

  async settle(
    payload: PaymentPayload,
    requirements: PaymentRequirements,
    meta: RequestMeta = {},
  ): Promise<SettleResponse> {
    const started = Date.now();
    this.stats.settleRequests += 1;
    const fingerprint = paymentFingerprint(payload);
    // A second request for the same proof waits for the first, then re-verifies
    // on its own. It will find the authorization consumed and be refused, so a
    // proof can never buy two successful settlements.
    const prior = this.inFlight.get(fingerprint);
    if (prior) await prior.catch(() => undefined);
    const run = this.settleOnce(payload, requirements);
    this.inFlight.set(fingerprint, run);
    let result: { response: SettleResponse; verified: boolean };
    try {
      result = await run;
    } finally {
      if (this.inFlight.get(fingerprint) === run) this.inFlight.delete(fingerprint);
    }
    const { response } = result;
    if (response.success) {
      this.lastSettlementAt = new Date();
      this.stats.settled += 1;
    }
    this.recordOutcome(response.success || response.errorReason?.startsWith("invalid_") === true);
    this.log(payload, meta, started, {
      verified: result.verified,
      settled: response.success,
      hash: response.transaction || null,
      reason: response.errorReason ?? null,
    });
    return response;
  }

  private async settleOnce(
    payload: PaymentPayload,
    requirements: PaymentRequirements,
  ): Promise<{ response: SettleResponse; verified: boolean }> {
    const network = payload.accepted?.network ?? requirements.network;
    const started = Date.now();
    const timings: NodeTimings = {};
    const stamp = (): NodeTimings => ({ ...timings, totalMs: Date.now() - started });
    const fail = (
      reason: string,
      payer: string | undefined,
      transaction = "",
      message?: string,
      ext?: MeshSettleExtension,
    ): SettleResponse => ({
      success: false,
      errorReason: reason,
      ...(message ? { errorMessage: message } : {}),
      ...(payer ? { payer } : {}),
      transaction,
      network,
      extensions: { [MESH_EXTENSION]: { node: this.config.nodeId, ...ext, timings: stamp() } },
    });

    try {
      // /settle must verify on its own and never trust an earlier /verify.
      const outcome = await verifyExactPayment(this.verifyCtx, payload, requirements);
      Object.assign(timings, outcome.timings, { verifyMs: Date.now() - started });
      const payer = outcome.response.payer;
      if (!outcome.response.isValid || !outcome.verified) {
        let ext: MeshSettleExtension | undefined;
        if (outcome.authorizationConsumed && outcome.payerEntry) {
          ext = await this.describeConsumed(outcome, requirements);
        }
        return {
          response: fail(
            outcome.response.invalidReason ?? "verification_failed",
            payer,
            "",
            outcome.response.invalidMessage,
            ext,
          ),
          verified: false,
        };
      }

      const item: BatchItem = { payment: outcome.verified, requirements };
      let submitted: SubmitResult | undefined;
      let batchSize = 1;
      let waited = false;
      const queued = Date.now();
      if (this.batcher && this.canWaitForBatch(outcome.verified)) {
        waited = true;
        const batched = await this.batcher.submit(item);
        if (batched) {
          submitted = batched.result;
          batchSize = batched.batchSize;
        }
      }
      // Not batched, or the batch could not be formed: settle on its own. After
      // a failed batch attempt the earlier simulation is stale, so verify again.
      if (!submitted) {
        const fresh = waited ? await verifyExactPayment(this.verifyCtx, payload, requirements) : outcome;
        if (!fresh.verified) {
          const ext = fresh.authorizationConsumed ? await this.describeConsumed(fresh, requirements) : undefined;
          return {
            response: fail(fresh.response.invalidReason ?? "verification_failed", payer, "", fresh.response.invalidMessage, ext),
            verified: true,
          };
        }
        const verified = fresh.verified;
        let work = 0;
        submitted = await this.pool.run(async (lane) => {
          const began = Date.now();
          const result = await submitSingle(this.submitCtx, lane, verified, requirements);
          work = Date.now() - began;
          return result;
        });
        timings.queueMs = Date.now() - queued - work;
      } else {
        const t = submitted.timings ?? {};
        timings.queueMs = Date.now() - queued - (t.accountMs ?? 0) - (t.sendMs ?? 0) - (t.confirmMs ?? 0);
      }
      Object.assign(timings, submitted.timings);

      if (submitted.status === "confirmed") {
        return {
          response: {
            success: true,
            payer,
            transaction: submitted.hash,
            network,
            amount: requirements.amount,
            extensions: {
              [MESH_EXTENSION]: { node: this.config.nodeId, ...(batchSize > 1 ? { batchSize } : {}), timings: stamp() },
            },
          },
          verified: true,
        };
      }
      if (submitted.status === "pending") {
        return {
          response: fail(Reason.settlementPending, payer, submitted.hash, "broadcast; confirmation not observed in time"),
          verified: true,
        };
      }
      // Failed on submission or in the ledger. If another facilitator won the
      // race with the same authorization, report where the payment landed.
      let ext: MeshSettleExtension | undefined;
      if (await this.consumed(outcome.verified.payerEntry)) {
        ext = await this.describeConsumed(outcome, requirements);
      }
      return { response: fail(submitted.reason, payer, submitted.hash, submitted.detail, ext), verified: true };
    } catch (err) {
      return {
        response: fail(Reason.unexpectedSettleError, undefined, "", (err as Error).message.split("\n")[0]),
        verified: false,
      };
    }
  }

  // ----------------------------------------------------- PRD 8.1 mesh surface

  /** `POST /x402/v1/verify`: verify and hand back a single-use settlement handle. */
  async meshVerify(
    payload: PaymentPayload,
    requirements: PaymentRequirements,
    meta: RequestMeta = {},
  ): Promise<MeshVerifyResponse> {
    const res = await this.verify(payload, requirements, meta);
    if (!res.isValid) {
      return { verified: false, reason: res.invalidReason, settlement_ref: "", ...(res.payer ? { payer: res.payer } : {}) };
    }
    this.pruneRefs();
    const ref = `sr_${randomUUID().replaceAll("-", "")}`;
    this.refs.set(ref, { payload, requirements, createdAt: Date.now(), state: "open" });
    return { verified: true, settlement_ref: ref, payer: res.payer };
  }

  /**
   * `POST /x402/v1/settle`: settle a previously verified payment. A handle
   * settles at most once; presenting it again returns the recorded outcome
   * with status `failed` and reason `settlement_ref_already_used`, so two
   * requests can never both be told "confirmed" for one payment.
   */
  async meshSettle(ref: string, meta: RequestMeta = {}): Promise<MeshSettleResponse | undefined> {
    const entry = this.refs.get(ref);
    if (!entry) return undefined;
    if (entry.state !== "open") {
      return {
        soroban_tx_hash: entry.result?.soroban_tx_hash ?? "",
        status: "failed",
        reason: "settlement_ref_already_used",
      };
    }
    entry.state = "settling";
    const res = await this.settle(entry.payload, entry.requirements, meta);
    const result: MeshSettleResponse = res.success
      ? { soroban_tx_hash: res.transaction, status: "confirmed", payer: res.payer, network: res.network }
      : res.errorReason === Reason.settlementPending
        ? { soroban_tx_hash: res.transaction, status: "submitted", reason: res.errorReason, network: res.network }
        : { soroban_tx_hash: res.transaction, status: "failed", reason: res.errorReason, network: res.network };
    entry.state = "done";
    entry.result = result;
    return result;
  }

  /** Recorded outcome of a settlement handle, for callers that lost the response. */
  settlementStatus(ref: string): MeshSettleResponse | { status: "unsettled" } | undefined {
    const entry = this.refs.get(ref);
    if (!entry) return undefined;
    return entry.result ?? { status: "unsettled" };
  }

  health(): MeshHealthResponse {
    const c = this.selfCheck;
    const stale = Date.now() - c.at > SELF_CHECK_STALE_MS;
    const failures = this.recent.filter((ok) => !ok).length;
    let status: NodeHealthStatus = "ok";
    let detail: string | undefined;
    if (stale || c.failures >= SELF_CHECK_FAILURES_DOWN || (c.rpcOk && c.missingSigners.length === this.pool.addresses.length)) {
      status = "down";
      detail = stale ? "self-check is stale" : (c.error ?? "no funded signer account");
    } else if (!c.rpcOk) {
      // One unanswered check on a lossy link is not an outage. The node says
      // so and keeps serving; a second miss in a row takes it down.
      status = "degraded";
      detail = c.error ?? "RPC did not answer the last self-check";
    } else if (c.lowBalance.length > 0 || c.missingSigners.length > 0) {
      status = "degraded";
      detail = "a signer account is unfunded or low on XLM for fees";
    } else if (this.recent.length >= 4 && failures / this.recent.length > 0.5) {
      status = "degraded";
      detail = "more than half of recent settlements failed for non-payer reasons";
    } else if ((c.rpcLatencyMs ?? 0) > 5_000) {
      status = "degraded";
      detail = `RPC is slow (${c.rpcLatencyMs} ms)`;
    }
    return {
      status,
      version: NODE_VERSION,
      last_settlement_ts: this.lastSettlementAt?.toISOString() ?? null,
      node_id: this.config.nodeId,
      network: this.network.network,
      signers: this.pool.addresses,
      latest_ledger: c.latestLedger,
      uptime_seconds: Math.floor((Date.now() - this.startedAt) / 1000),
      ...(detail ? { detail } : {}),
    };
  }

  // ----------------------------------------------------------------- internals

  /** A payment with too little life left skips the batching window. */
  private canWaitForBatch(payment: VerifiedPayment): boolean {
    const remaining = (payment.payerEntry.signatureExpirationLedger ?? 0) - payment.latestLedger;
    return remaining >= 4;
  }

  private async flushBatch(items: BatchItem[]): Promise<Array<BatchedOutcome | undefined>> {
    const router = this.config.batching.routerContract;
    if (!router || items.length < 2) return items.map(() => undefined);
    try {
      const result = await this.pool.run((lane) => submitBatch(this.submitCtx, lane, router, items));
      if (result.status === "not_batched") {
        console.warn(`[${this.config.nodeId}] batch of ${items.length} not formed: ${result.detail}`);
        return items.map(() => undefined);
      }
      if (result.status === "failed") {
        // Atomic revert: no authorization was consumed. Fall back to singles.
        console.warn(`[${this.config.nodeId}] batch ${result.hash} failed (${result.detail}); settling individually`);
        return items.map(() => undefined);
      }
      if (result.status === "confirmed") {
        this.stats.batches += 1;
        this.stats.batchedPayments += items.length;
      }
      return items.map(() => ({ result, batchSize: items.length }));
    } catch (err) {
      console.warn(`[${this.config.nodeId}] batch error: ${(err as Error).message}`);
      return items.map(() => undefined);
    }
  }

  private async consumed(entry: DecodedAuthEntry): Promise<boolean> {
    try {
      return await isAuthorizationConsumed(this.server, entry);
    } catch {
      return false;
    }
  }

  private async describeConsumed(
    outcome: VerifyOutcome,
    requirements: PaymentRequirements,
  ): Promise<MeshSettleExtension> {
    const ext: MeshSettleExtension = { authorizationConsumed: true };
    const transfer = outcome.decoded?.transfer;
    if (!transfer) return ext;
    // The RPC's event index can trail the ledger by a moment; look a few times.
    for (let attempt = 0; attempt < 4 && !ext.priorSettlement; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 1_500));
      try {
        const latest = (await this.server.getLatestLedger()).sequence;
        const prior: LocatedSettlement | undefined = await findSettlementTransaction(this.server, {
          asset: requirements.asset,
          from: transfer.from,
          to: transfer.to,
          amount: transfer.amount,
          startLedger: Math.max(1, latest - PRIOR_SETTLEMENT_LOOKBACK_LEDGERS),
        });
        if (prior) ext.priorSettlement = prior;
      } catch {
        // The flag alone is still useful.
      }
    }
    return ext;
  }

  private recordOutcome(ok: boolean): void {
    this.recent.push(ok);
    if (this.recent.length > 20) this.recent.shift();
  }

  private pruneRefs(): void {
    const cutoff = Date.now() - REF_TTL_MS;
    for (const [ref, entry] of this.refs) if (entry.createdAt < cutoff) this.refs.delete(ref);
  }

  private log(
    payload: PaymentPayload,
    meta: RequestMeta,
    started: number,
    r: { verified: boolean; settled: boolean; hash: string | null; reason: string | null },
  ): void {
    const entry: RequestLogEntry = {
      id: randomUUID(),
      node_id: this.config.nodeId,
      resource_server_domain: resourceDomain(payload),
      verified: r.verified,
      settled: r.settled,
      soroban_tx_hash: r.hash,
      latency_ms: Date.now() - started,
      failed_over_from_node_id: meta.failedOverFrom ?? null,
      failure_reason: r.reason,
      created_at: new Date().toISOString(),
    };
    if (this.deps.db) {
      insertRequestLog(this.deps.db, { ...entry, created_at: new Date(entry.created_at) }).catch((err) =>
        console.warn(`[${this.config.nodeId}] request_log write failed: ${(err as Error).message}`),
      );
    }
    this.deps.onRequestLog?.(entry);
  }

  async runSelfCheck(): Promise<void> {
    // A check can outlast the interval on a slow link; never run two at once.
    if (this.checking) return;
    this.checking = true;
    const started = Date.now();
    const check: SelfCheck = { at: started, rpcOk: false, lowBalance: [], missingSigners: [], failures: 0 };
    try {
      const keys = this.pool.addresses.map((a) =>
        xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId: xdr.PublicKey.publicKeyTypeEd25519(decodeKey(a)) })),
      );
      // One round trip: the answer carries the latest ledger as well as the balances.
      const res = await this.server.getLedgerEntries(...keys);
      check.rpcLatencyMs = Date.now() - started;
      check.latestLedger = res.latestLedger;
      check.rpcOk = true;
      const balances = new Map<string, bigint>();
      for (const e of res.entries) {
        const acct = xdr.expectUnionVariant(e.val, "account").account;
        balances.set(encodeKey(acct.accountId.ed25519.toBytes()), acct.balance);
      }
      for (const a of this.pool.addresses) {
        const bal = balances.get(a);
        if (bal === undefined) check.missingSigners.push(a);
        else if (bal < this.config.lowBalanceStroops) check.lowBalance.push(a);
      }
    } catch (err) {
      check.error = `RPC unreachable: ${(err as Error).message.split("\n")[0]}`;
      check.failures = this.selfCheck.failures + 1;
      // Keep what the last good check learned about the signer accounts.
      check.lowBalance = this.selfCheck.lowBalance;
      check.missingSigners = this.selfCheck.missingSigners;
      check.latestLedger = this.selfCheck.latestLedger;
    } finally {
      this.checking = false;
    }
    check.at = Date.now();
    this.selfCheck = check;
  }
}

const decodeKey = (address: string) => StrKey.decodeEd25519PublicKey(address);
const encodeKey = (raw: Uint8Array) => StrKey.encodeEd25519PublicKey(raw);
