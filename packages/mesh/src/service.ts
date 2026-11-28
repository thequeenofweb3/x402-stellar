// SPDX-License-Identifier: Apache-2.0
import { createHash, randomUUID } from "node:crypto";
import { Keypair, type rpc } from "@stellar/stellar-sdk";
import { type CaseResult, type ConformanceReport, listCases, type Profile, runConformance, SPEC_VERSION } from "@relay-mesh/conformance";
import { trimTrailingSlash } from "@relay-mesh/protocol";
import { type NetworkConfig, networkConfig, rpcServer } from "@relay-mesh/stellar";
import {
  type Db,
  type HealthProbeRow,
  insertRequestLog,
  type MembershipStatus,
  type NodeRow,
  type ReputationSnapshotRow,
  type ReputationWindow,
  type RequestLogRow,
} from "@relay-mesh/store";
import type { MeshConfig } from "./config.ts";
import { checkEndpointUrl, evaluateMembership, setMembership, slugify } from "./membership.ts";
import { activeNodes, buildCanary, type Canary, probeNode, recordCanary, recordProbe, runCanary } from "./prober.ts";
import { syncRegistry } from "./registry-sync.ts";
import { reputationFor, WINDOWS, writeSnapshots } from "./reputation.ts";

export interface NodeView {
  id: string;
  operator_name: string;
  endpoint_url: string;
  pubkey: string | null;
  membership_status: MembershipStatus;
  onboarded_at: string;
  conformance_version_passed: string | null;
  conformance_passed_at: string | null;
  uptime_commitment_pct: number | null;
  health: {
    status: "ok" | "degraded" | "down" | "unknown";
    reachable: boolean | null;
    latency_ms: number | null;
    probed_at: string | null;
    last_settlement_ts: string | null;
    failure_type: string | null;
  };
  /** Latest 24h snapshot: the one the gateway routes on. */
  reputation: SnapshotView | null;
  reputation_windows: Partial<Record<ReputationWindow, SnapshotView>>;
  stake: { staked_amount: string; unbonding_amount: string; asset: string; status: string; operator: string } | null;
  slash_count: number;
}

export interface SnapshotView {
  window: ReputationWindow;
  uptime_pct: number | null;
  settlement_correctness_pct: number | null;
  median_latency_ms: number | null;
  score: number | null;
  sample_count: number;
  computed_at: string;
}

const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : null);
const num = (v: string | number | null | undefined) => (v === null || v === undefined ? null : Number(v));

function snapshotView(r: ReputationSnapshotRow): SnapshotView {
  return {
    window: r.window,
    uptime_pct: num(r.uptime_pct),
    settlement_correctness_pct: num(r.settlement_correctness_pct),
    median_latency_ms: r.median_latency_ms,
    score: num(r.score),
    sample_count: r.sample_count,
    computed_at: iso(r.computed_at)!,
  };
}

export class HttpError extends Error {
  constructor(
    readonly status: 400 | 401 | 404 | 409 | 422 | 429 | 503,
    message: string,
    readonly body?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export type SelfTestReport = ConformanceReport & { node_id: string | null };

export interface ApplicationInput {
  operator_name: string;
  endpoint_url: string;
  pubkey?: string;
  uptime_commitment_pct?: number;
  contact?: string;
}

/** Progress callbacks of a conformance run. */
export interface SuiteProgress {
  onCaseStart?: (id: string) => void;
  onCase?: (result: CaseResult) => void;
}

/**
 * A conformance run that outlives the HTTP request that started it. The suite
 * settles real payments and takes about a minute on a healthy link and many
 * minutes on a slow one, longer than HTTP clients wait for a response to
 * begin, so callers start a job and poll it.
 */
export interface JobView {
  job_id: string;
  kind: "self-test" | "application";
  status: "running" | "completed" | "failed";
  endpoint_url: string;
  started_at: string;
  finished_at: string | null;
  /** Suggested delay before asking again. */
  poll_after_ms: number;
  progress: {
    completed: number;
    total: number;
    current_case: string | null;
    cases: Array<Pick<CaseResult, "id" | "status" | "durationMs" | "detail" | "note">>;
  };
  /** Self-test jobs: the conformance report, once complete. */
  report?: SelfTestReport;
  /** Application jobs: the status and body a synchronous request would have received. */
  http_status?: number;
  result?: unknown;
  /** Set when the job could not run to an answer. */
  error?: string;
}

const JOB_TTL_MS = 60 * 60_000;
const MAX_JOBS = 200;

export class MeshService {
  readonly network: NetworkConfig;
  readonly server: rpc.Server;
  private timers: NodeJS.Timeout[] = [];
  private cycle = 0;
  private probing = false;
  private readonly testing = new Set<string>();
  private readonly jobs = new Map<string, JobView>();
  private canary: Promise<void> | undefined;
  readonly startedAt = new Date();
  lastProbeCycleAt: Date | null = null;
  lastRegistrySync: { at: Date; nodes: number; slashes: number; error?: string } | null = null;

  constructor(
    readonly db: Db,
    readonly config: MeshConfig,
  ) {
    this.network = networkConfig(config.network, { rpcUrl: config.rpcUrl });
    this.server = rpcServer(this.network);
  }

  // ---------------------------------------------------------------- lifecycle

  async start(): Promise<void> {
    await this.seed();
    await this.probeCycle();
    await this.snapshotCycle();
    const every = (ms: number, fn: () => Promise<unknown>) => {
      const t = setInterval(() => void fn().catch((e) => console.warn(`[mesh] ${(e as Error).message}`)), ms);
      t.unref();
      this.timers.push(t);
    };
    every(this.config.probeIntervalMs, () => this.probeCycle());
    every(this.config.snapshotIntervalMs, () => this.snapshotCycle());
    if (this.config.registryContract) {
      await this.registrySync();
      every(this.config.registrySyncIntervalMs, () => this.registrySync());
    }
  }

  stop(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  private async seed(): Promise<void> {
    for (const n of this.config.seedNodes) {
      await this.db.query(
        `INSERT INTO node (id, operator_name, endpoint_url, pubkey, membership_status)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (id) DO UPDATE SET operator_name = EXCLUDED.operator_name,
           endpoint_url = EXCLUDED.endpoint_url, pubkey = COALESCE(EXCLUDED.pubkey, node.pubkey)`,
        [n.id, n.operator_name, trimTrailingSlash(n.endpoint_url), n.pubkey ?? null, n.membership_status ?? "founding"],
      );
    }
  }

  // --------------------------------------------------------------- background

  async probeCycle(): Promise<void> {
    if (this.probing) return;
    this.probing = true;
    try {
      const nodes = await activeNodes(this.db);
      const at = new Date();
      const results = await Promise.all(nodes.map((n) => probeNode(n.endpoint_url, this.config.probeTimeoutMs)));
      for (const [i, n] of nodes.entries()) await recordProbe(this.db, n.id, results[i]!, at);

      // The canary needs RPC round trips to build. It runs beside the probe
      // loop, never inside it: a slow RPC must not stop liveness probing.
      const { payer, payTo, canaryEvery } = this.config;
      if (payer && payTo && canaryEvery > 0 && this.cycle % canaryEvery === 0 && !this.canary) {
        const reachable = nodes.filter((_, i) => results[i]!.reachable);
        this.canary = this.canaryRound(reachable, payer, payTo, at)
          .catch((err) => console.warn(`[mesh] canary round failed: ${(err as Error).message.split("\n")[0]}`))
          .finally(() => {
            this.canary = undefined;
          });
      }
      this.cycle += 1;
      this.lastProbeCycleAt = at;
    } finally {
      this.probing = false;
    }
  }

  /** Resolves when no canary round is in flight. */
  async canaryIdle(): Promise<void> {
    await this.canary;
  }

  private async canaryRound(nodes: NodeRow[], payer: Keypair, payTo: string, at: Date): Promise<void> {
    let built: Canary;
    try {
      built = await buildCanary(payer, payTo, this.config.asset, this.network);
    } catch (err) {
      console.warn(`[mesh] canary not built: ${(err as Error).message.split("\n")[0]}`);
      return;
    }
    const checks = await Promise.all(nodes.map((n) => runCanary(n.endpoint_url, built, this.config.canaryTimeoutMs)));
    for (const [i, n] of nodes.entries()) await recordCanary(this.db, n.id, checks[i]!, at);
  }

  async snapshotCycle(): Promise<void> {
    const nodes = await activeNodes(this.db);
    await writeSnapshots(
      this.db,
      nodes.map((n) => n.id),
    );
    for (const d of await evaluateMembership(this.db, this.config)) {
      console.log(`[mesh] membership ${d.nodeId}: ${d.from} -> ${d.to} (${d.reason})`);
    }
    // Probes older than the longest window are no longer needed.
    await this.db.query(`DELETE FROM node_health_probe WHERE probed_at < $1`, [new Date(Date.now() - WINDOWS["30d"] - 86_400_000)]);
    await this.db.query(`DELETE FROM node_canary_check WHERE checked_at < $1`, [new Date(Date.now() - WINDOWS["30d"] - 86_400_000)]);
  }

  async registrySync(): Promise<void> {
    const contract = this.config.registryContract;
    if (!contract) return;
    try {
      const r = await syncRegistry(this.db, this.server, this.network, contract);
      this.lastRegistrySync = { at: new Date(), ...r };
    } catch (err) {
      this.lastRegistrySync = { at: new Date(), nodes: 0, slashes: 0, error: (err as Error).message.split("\n")[0] };
    }
  }

  // --------------------------------------------------------------------- reads

  async listNodes(includeRemoved = false): Promise<NodeView[]> {
    const nodes = (
      await this.db.query<NodeRow>(
        `SELECT * FROM node ${includeRemoved ? "" : "WHERE membership_status <> 'removed'"} ORDER BY onboarded_at, id`,
      )
    ).rows;
    const probes = (
      await this.db.query<HealthProbeRow>(
        `SELECT DISTINCT ON (node_id) * FROM node_health_probe ORDER BY node_id, probed_at DESC`,
      )
    ).rows;
    const lastSettled = (
      await this.db.query<{ node_id: string; ts: Date | null }>(
        `SELECT node_id, max(last_settlement_ts) AS ts FROM node_health_probe GROUP BY node_id`,
      )
    ).rows;
    const snaps = (
      await this.db.query<ReputationSnapshotRow>(
        `SELECT DISTINCT ON (node_id, "window") * FROM node_reputation_snapshot ORDER BY node_id, "window", computed_at DESC`,
      )
    ).rows;
    const stakes = (
      await this.db.query<{ node_id: string; staked_amount: string; unbonding_amount: string; asset: string; status: string; operator: string }>(
        `SELECT node_id, staked_amount::text, unbonding_amount::text, asset, status, operator FROM stake_position`,
      )
    ).rows;
    const slashes = (
      await this.db.query<{ node_id: string; n: number }>(
        `SELECT node_id, count(*)::int AS n FROM slash_event WHERE status <> 'reversed' GROUP BY node_id`,
      )
    ).rows;
    const staleAfter = this.config.probeIntervalMs * 3 + 5_000;

    return nodes.map((n) => {
      const p = probes.find((x) => x.node_id === n.id);
      const windows: NodeView["reputation_windows"] = {};
      for (const s of snaps.filter((x) => x.node_id === n.id)) windows[s.window] = snapshotView(s);
      const stake = stakes.find((s) => s.node_id === n.id);
      const stale = !p || Date.now() - new Date(p.probed_at).getTime() > staleAfter;
      const status: NodeView["health"]["status"] = stale
        ? "unknown"
        : !p.reachable
          ? "down"
          : p.reported_status === "degraded"
            ? "degraded"
            : "ok";
      return {
        id: n.id,
        operator_name: n.operator_name,
        endpoint_url: n.endpoint_url,
        pubkey: n.pubkey,
        membership_status: n.membership_status,
        onboarded_at: iso(n.onboarded_at)!,
        conformance_version_passed: n.conformance_version_passed,
        conformance_passed_at: iso(n.conformance_passed_at),
        uptime_commitment_pct: num(n.uptime_commitment_pct),
        health: {
          status,
          reachable: p ? p.reachable : null,
          latency_ms: p?.latency_ms ?? null,
          probed_at: iso(p?.probed_at),
          last_settlement_ts: iso(lastSettled.find((l) => l.node_id === n.id)?.ts),
          failure_type: p?.failure_type ?? null,
        },
        reputation: windows["24h"] ?? null,
        reputation_windows: windows,
        stake: stake
          ? { staked_amount: stake.staked_amount, unbonding_amount: stake.unbonding_amount, asset: stake.asset, status: stake.status, operator: stake.operator }
          : null,
        slash_count: slashes.find((s) => s.node_id === n.id)?.n ?? 0,
      };
    });
  }

  async nodeHealth(id: string) {
    const node = (await this.listNodes(true)).find((n) => n.id === id);
    if (!node) throw new HttpError(404, "unknown node");
    const recent = (
      await this.db.query<HealthProbeRow>(
        `SELECT * FROM node_health_probe WHERE node_id = $1 ORDER BY probed_at DESC LIMIT 30`,
        [id],
      )
    ).rows;
    return {
      node_id: id,
      endpoint_url: node.endpoint_url,
      membership_status: node.membership_status,
      ...node.health,
      recent_probes: recent.map((p) => ({
        probed_at: iso(p.probed_at),
        reachable: p.reachable,
        latency_ms: p.latency_ms,
        failure_type: p.failure_type,
        reported_status: p.reported_status,
      })),
    };
  }

  async nodeHistory(id: string, window: string) {
    const spans: Record<string, { ms: number; bucketS: number }> = {
      "1h": { ms: 3_600_000, bucketS: 60 },
      "24h": { ms: WINDOWS["24h"], bucketS: 900 },
      "7d": { ms: WINDOWS["7d"], bucketS: 7_200 },
      "30d": { ms: WINDOWS["30d"], bucketS: 28_800 },
    };
    const span = spans[window];
    if (!span) throw new HttpError(400, `window must be one of ${Object.keys(spans).join(", ")}`);
    const exists = (await this.db.query(`SELECT 1 FROM node WHERE id = $1`, [id])).rows.length > 0;
    if (!exists) throw new HttpError(404, "unknown node");
    const since = new Date(Date.now() - span.ms);
    const buckets = (
      await this.db.query<{ t: number; probes: number; up: number; median_latency_ms: number | null }>(
        `SELECT (floor(extract(epoch FROM probed_at) / $3) * $3)::bigint AS t,
                count(*)::int AS probes,
                count(*) FILTER (WHERE reachable AND reported_status IS DISTINCT FROM 'down')::int AS up,
                round(percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms) FILTER (WHERE reachable))::int AS median_latency_ms
           FROM node_health_probe
          WHERE node_id = $1 AND probed_at >= $2
          GROUP BY 1 ORDER BY 1`,
        [id, since, span.bucketS],
      )
    ).rows;
    const live = window === "1h" ? null : await reputationFor(this.db, id, window as ReputationWindow);
    const snapshots =
      window === "1h"
        ? []
        : (
            await this.db.query<ReputationSnapshotRow>(
              `SELECT * FROM node_reputation_snapshot WHERE node_id = $1 AND "window" = $2 ORDER BY computed_at DESC LIMIT 200`,
              [id, window],
            )
          ).rows.map(snapshotView);
    const runs = (
      await this.db.query<{ spec_version: string; passed: boolean; failing_cases: unknown; run_at: Date }>(
        `SELECT spec_version, passed, failing_cases, run_at FROM conformance_run WHERE node_id = $1 ORDER BY run_at DESC LIMIT 20`,
        [id],
      )
    ).rows;
    const membership = (
      await this.db.query<{ from_status: string | null; to_status: string; reason: string; actor: string; created_at: Date }>(
        `SELECT from_status, to_status, reason, actor, created_at FROM membership_event WHERE node_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [id],
      )
    ).rows;
    return {
      node_id: id,
      window,
      bucket_seconds: span.bucketS,
      current: live,
      buckets: buckets.map((b) => ({
        t: new Date(Number(b.t) * 1000).toISOString(),
        probes: b.probes,
        uptime_pct: b.probes > 0 ? Math.round((b.up / b.probes) * 10_000) / 100 : null,
        median_latency_ms: b.median_latency_ms,
      })),
      snapshots,
      conformance_runs: runs.map((r) => ({ ...r, run_at: iso(r.run_at) })),
      membership_events: membership.map((m) => ({ ...m, created_at: iso(m.created_at) })),
    };
  }

  /**
   * Liveness evidence for the slashing registry: the node's uptime over seven
   * days against the SLA, with a hash that pins the figures. The hash is what
   * goes on-chain as `evidence_ref`.
   */
  async livenessEvidence(id: string) {
    const exists = (await this.db.query(`SELECT 1 FROM node WHERE id = $1`, [id])).rows.length > 0;
    if (!exists) throw new HttpError(404, "unknown node");
    const rep = await reputationFor(this.db, id, "7d");
    const facts = {
      node_id: id,
      window: "7d",
      uptime_pct: rep.uptime_pct,
      probe_count: rep.sample_count,
      sla_pct: this.config.livenessSlaPct,
      generated_at: new Date().toISOString(),
    };
    const digest = createHash("sha256").update(JSON.stringify(facts)).digest("hex");
    return {
      ...facts,
      breach: rep.uptime_pct !== null && rep.uptime_pct < this.config.livenessSlaPct,
      evidence_ref: `mesh:liveness:${digest}`,
    };
  }

  async slashes() {
    return (
      await this.db.query(
        `SELECT onchain_id, node_id, reason, evidence_ref, amount_slashed::text, slashed_at, slashed_at_ledger, disputed, status
           FROM slash_event ORDER BY slashed_at DESC`,
      )
    ).rows;
  }

  // -------------------------------------------------------------------- writes

  /**
   * Checks that a self-test may start and reserves its slot. Throws an
   * `HttpError` otherwise, before anything long-running has begun.
   */
  admitSelfTest(endpointUrl: string): string {
    const { payer, payTo } = this.config;
    if (!payer || !payTo) throw new HttpError(503, "self-test is not configured on this service (no test payer)");
    const checked = checkEndpointUrl(endpointUrl, this.config.allowPrivateEndpoints);
    if (!checked.ok) throw new HttpError(400, checked.error);
    if (this.testing.has(checked.url)) throw new HttpError(409, "a self-test for this endpoint is already running");
    if (this.testing.size >= 2) throw new HttpError(429, "too many self-tests in progress, try again shortly");
    this.testing.add(checked.url);
    return checked.url;
  }

  /** Runs the suite against an admitted endpoint, records the run and releases the slot. */
  async runSelfTest(url: string, profile: Profile = "mesh", apiKey?: string, progress: SuiteProgress = {}): Promise<SelfTestReport> {
    try {
      const report = await runConformance({
        target: url,
        profile,
        payer: this.config.payer!,
        payTo: this.config.payTo!,
        asset: this.config.asset,
        amount: "1000",
        network: this.config.network,
        rpcUrl: this.config.rpcUrl,
        headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
        onCaseStart: (c) => progress.onCaseStart?.(c.id),
        onCase: progress.onCase,
      });
      const node = (await this.db.query<{ id: string }>(`SELECT id FROM node WHERE endpoint_url = $1`, [url])).rows[0];
      await this.recordRun(node?.id ?? null, url, report);
      return { ...report, node_id: node?.id ?? null };
    } finally {
      this.testing.delete(url);
    }
  }

  /** Runs the public conformance suite against an endpoint and records the run. */
  async selfTest(endpointUrl: string, profile: Profile = "mesh", apiKey?: string): Promise<SelfTestReport> {
    return this.runSelfTest(this.admitSelfTest(endpointUrl), profile, apiKey);
  }

  // ---------------------------------------------------------------------- jobs

  /** Starts a self-test and returns at once; the caller polls `job(id)`. */
  startSelfTest(endpointUrl: string, profile: Profile = "mesh", apiKey?: string): JobView {
    const url = this.admitSelfTest(endpointUrl);
    const job = this.newJob("self-test", url, profile);
    void this.runSelfTest(url, profile, apiKey, this.progressOf(job)).then(
      (report) => this.finish(job, { report }),
      (err) => this.finish(job, { error: (err as Error).message.split("\n")[0] }),
    );
    return job;
  }

  /** Starts a membership application and returns at once; the caller polls `job(id)`. */
  async startApplication(input: ApplicationInput): Promise<JobView> {
    const prepared = await this.prepareApplication(input);
    const url = this.admitSelfTest(prepared.url);
    const job = this.newJob("application", url, "mesh");
    void this.completeApplication(prepared, this.progressOf(job)).then(
      (result) => this.finish(job, { http_status: 201, result }),
      (err) =>
        err instanceof HttpError
          ? this.finish(job, { http_status: err.status, result: { error: err.message, ...err.body } })
          : this.finish(job, { error: (err as Error).message.split("\n")[0] }),
    );
    return job;
  }

  job(id: string): JobView | undefined {
    return this.jobs.get(id);
  }

  private newJob(kind: JobView["kind"], url: string, profile: Profile): JobView {
    const cutoff = Date.now() - JOB_TTL_MS;
    for (const [id, j] of this.jobs) {
      if (j.status !== "running" && (Date.parse(j.finished_at ?? j.started_at) < cutoff || this.jobs.size >= MAX_JOBS)) this.jobs.delete(id);
    }
    const job: JobView = {
      job_id: randomUUID(),
      kind,
      status: "running",
      endpoint_url: url,
      started_at: new Date().toISOString(),
      finished_at: null,
      poll_after_ms: 2_000,
      progress: { completed: 0, total: listCases(profile).length, current_case: null, cases: [] },
    };
    this.jobs.set(job.job_id, job);
    return job;
  }

  private progressOf(job: JobView): SuiteProgress {
    return {
      onCaseStart: (id) => {
        job.progress.current_case = id;
      },
      onCase: (r) => {
        job.progress.completed += 1;
        job.progress.cases.push({ id: r.id, status: r.status, durationMs: r.durationMs, detail: r.detail, note: r.note });
      },
    };
  }

  private finish(job: JobView, outcome: Pick<JobView, "report" | "http_status" | "result" | "error">): void {
    Object.assign(job, outcome);
    job.status = outcome.error === undefined ? "completed" : "failed";
    job.finished_at = new Date().toISOString();
    job.progress.current_case = null;
  }

  private async recordRun(nodeId: string | null, endpointUrl: string, report: ConformanceReport): Promise<void> {
    const failing = report.cases.filter((c) => c.status !== "pass").map((c) => ({ id: c.id, status: c.status, detail: c.detail }));
    await this.db.query(
      `INSERT INTO conformance_run (node_id, endpoint_url, spec_version, passed, failing_cases) VALUES ($1,$2,$3,$4,$5::jsonb)`,
      [nodeId, endpointUrl, report.specVersion, report.passed, JSON.stringify(failing)],
    );
    if (nodeId && report.passed) {
      await this.db.query(`UPDATE node SET conformance_version_passed = $2, conformance_passed_at = now() WHERE id = $1`, [
        nodeId,
        report.specVersion,
      ]);
    }
  }

  /** Membership application: conformance is the technical bar; passing puts the node on probation. */
  async apply(input: ApplicationInput) {
    const prepared = await this.prepareApplication(input);
    this.admitSelfTest(prepared.url);
    return this.completeApplication(prepared);
  }

  /** Everything about an application that can be refused before the suite runs. */
  private async prepareApplication(input: ApplicationInput) {
    const checked = checkEndpointUrl(input.endpoint_url, this.config.allowPrivateEndpoints);
    if (!checked.ok) throw new HttpError(400, checked.error);
    const name = input.operator_name?.trim();
    if (!name) throw new HttpError(400, "operator_name is required");
    const commitment = input.uptime_commitment_pct ?? this.config.membership.defaultUptimeCommitmentPct;
    if (!(commitment >= 90 && commitment <= 100)) throw new HttpError(400, "uptime_commitment_pct must be between 90 and 100");
    if (input.pubkey) {
      try {
        Keypair.fromPublicKey(input.pubkey);
      } catch {
        throw new HttpError(400, "pubkey is not a Stellar public key");
      }
    }
    const existing = (await this.db.query<NodeRow>(`SELECT * FROM node WHERE endpoint_url = $1`, [checked.url])).rows[0];
    if (existing && existing.membership_status !== "removed") {
      throw new HttpError(409, `endpoint is already listed as ${existing.id} (${existing.membership_status})`);
    }
    return { input, url: checked.url, name, commitment, existing };
  }

  /** Runs the suite for an admitted application and, if it passes, lists the node on probation. */
  private async completeApplication(prepared: Awaited<ReturnType<MeshService["prepareApplication"]>>, progress: SuiteProgress = {}) {
    const { input, name, commitment, existing } = prepared;
    const checked = { url: prepared.url };
    const report = await this.runSelfTest(checked.url, "mesh", undefined, progress);
    if (!report.passed) {
      throw new HttpError(422, "conformance suite did not pass", { accepted: false, conformance: report });
    }

    let id = existing?.id ?? slugify(name);
    if (!existing) {
      for (let i = 2; (await this.db.query(`SELECT 1 FROM node WHERE id = $1`, [id])).rows.length > 0; i++) {
        id = `${slugify(name)}-${i}`;
      }
      await this.db.query(
        `INSERT INTO node (id, operator_name, endpoint_url, pubkey, membership_status, conformance_version_passed,
                           conformance_passed_at, uptime_commitment_pct, contact, status_reason)
         VALUES ($1,$2,$3,$4,'probationary',$5, now(), $6,$7,$8)`,
        [id, name, checked.url, input.pubkey ?? null, SPEC_VERSION, commitment, input.contact ?? null, "passed conformance on application"],
      );
      await this.db.query(
        `INSERT INTO membership_event (node_id, from_status, to_status, reason, actor) VALUES ($1, NULL, 'probationary', $2, 'mesh:application')`,
        [id, `passed conformance ${SPEC_VERSION}; committed to ${commitment}% uptime`],
      );
    } else {
      await this.db.query(
        `UPDATE node SET operator_name = $2, pubkey = COALESCE($3, pubkey), conformance_version_passed = $4,
                         conformance_passed_at = now(), uptime_commitment_pct = $5, contact = $6, onboarded_at = now()
          WHERE id = $1`,
        [id, name, input.pubkey ?? null, SPEC_VERSION, commitment, input.contact ?? null],
      );
      await setMembership(this.db, id, "probationary", `re-applied and passed conformance ${SPEC_VERSION}`, "mesh:application");
    }
    await this.db.query(`UPDATE conformance_run SET node_id = $1 WHERE endpoint_url = $2 AND node_id IS NULL`, [id, checked.url]);
    await this.probeCycle().catch(() => undefined);
    return {
      accepted: true,
      node_id: id,
      membership_status: "probationary" as const,
      next: `promotion to vetted after ${Math.round(this.config.membership.minObservationMs / 3_600_000)}h of observed uptime at or above ${commitment}%`,
      conformance: report,
    };
  }

  async adminSetMembership(id: string, status: MembershipStatus, reason: string) {
    const node = await setMembership(this.db, id, status, reason, "admin");
    if (!node) throw new HttpError(404, "unknown node");
    return node;
  }

  /** Accepts signed request-log rows from a listed node (opt-in shared telemetry). */
  async ingestTelemetry(rawBody: string, signatureB64: string | undefined): Promise<number> {
    let body: { node_id?: string; rows?: Array<Omit<RequestLogRow, "created_at"> & { created_at?: string }> };
    try {
      body = JSON.parse(rawBody);
    } catch {
      throw new HttpError(400, "body is not JSON");
    }
    if (!body.node_id || !Array.isArray(body.rows)) throw new HttpError(400, "node_id and rows are required");
    const node = (await this.db.query<NodeRow>(`SELECT * FROM node WHERE id = $1`, [body.node_id])).rows[0];
    if (!node || node.membership_status === "removed") throw new HttpError(404, "unknown node");
    if (!node.pubkey) throw new HttpError(401, "node has no public key on record");
    let ok = false;
    try {
      ok = Keypair.fromPublicKey(node.pubkey).verify(Buffer.from(rawBody), Buffer.from(signatureB64 ?? "", "base64"));
    } catch {
      ok = false;
    }
    if (!ok) throw new HttpError(401, "signature does not match the node's public key");

    const byUrl = new Map(
      (await this.db.query<{ id: string; endpoint_url: string }>(`SELECT id, endpoint_url FROM node`)).rows.flatMap((n) => [
        [n.endpoint_url, n.id] as const,
        [n.id, n.id] as const,
      ]),
    );
    let stored = 0;
    for (const row of body.rows.slice(0, 500)) {
      if (typeof row.id !== "string") continue;
      const from = row.failed_over_from_node_id;
      await insertRequestLog(this.db, {
        id: row.id,
        node_id: node.id, // never trust the row's own node_id
        resource_server_domain: row.resource_server_domain ?? null,
        verified: row.verified === true,
        settled: row.settled === true,
        soroban_tx_hash: row.soroban_tx_hash ?? null,
        latency_ms: typeof row.latency_ms === "number" ? Math.round(row.latency_ms) : null,
        failed_over_from_node_id: from ? (byUrl.get(trimTrailingSlash(from)) ?? from) : null,
        failure_reason: row.failure_reason ?? null,
        created_at: row.created_at ? new Date(row.created_at) : undefined,
      });
      stored += 1;
    }
    return stored;
  }

  async summary() {
    const nodes = await this.listNodes();
    const failovers = (
      await this.db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM request_log WHERE settled AND failed_over_from_node_id IS NOT NULL`,
      )
    ).rows[0]?.n;
    const settled = (await this.db.query<{ n: number }>(`SELECT count(*)::int AS n FROM request_log WHERE settled`)).rows[0]?.n;
    return {
      nodes_listed: nodes.length,
      nodes_up: nodes.filter((n) => n.health.status === "ok" || n.health.status === "degraded").length,
      /** North-star metric: settlements that only happened because the gateway failed over. */
      settlements_rescued_by_failover: failovers ?? 0,
      settlements_reported: settled ?? 0,
    };
  }
}
