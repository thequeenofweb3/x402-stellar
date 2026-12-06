// SPDX-License-Identifier: Apache-2.0
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Keypair } from "@stellar/stellar-sdk";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CaseResult } from "@relay-mesh/conformance";
import { type Db, openDb } from "@relay-mesh/store";
import { createMeshApp } from "../src/api.ts";
import { loadMeshConfig } from "../src/config.ts";
import { evaluateMembership } from "../src/membership.ts";
import { probeNode } from "../src/prober.ts";
import { type JobView, MeshService, type SelfTestReport, type SuiteProgress } from "../src/service.ts";

let db: Db;
let service: MeshService;
let healthy: Server;
let standardOnly: Server;
let healthyUrl: string;
let standardUrl: string;
let deadUrl: string;
const nodeKey = Keypair.random();
const SUPPORTED = { kinds: [{ x402Version: 2, scheme: "exact", network: "stellar:testnet" }], extensions: [], signers: { "stellar:testnet": ["GA"] } };

async function listen(handler: Parameters<typeof createServer>[1]): Promise<[Server, string]> {
  const s = createServer(handler);
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return [s, `http://127.0.0.1:${(s.address() as AddressInfo).port}`];
}

beforeAll(async () => {
  [healthy, healthyUrl] = await listen((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/x402/v1/health") return res.end(JSON.stringify({ status: "ok", version: "0.1.0", last_settlement_ts: "2026-10-01T00:00:00.000Z" }));
    res.statusCode = 404;
    res.end("{}");
  });
  [standardOnly, standardUrl] = await listen((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/supported") return res.end(JSON.stringify(SUPPORTED));
    res.statusCode = 404;
    res.end("{}");
  });
  const [closed, closedUrl] = await listen(() => undefined);
  await new Promise<void>((r) => closed.close(() => r()));
  deadUrl = closedUrl;
  db = await openDb({ databaseUrl: process.env.TEST_DATABASE_URL });
  if (db.kind === "postgres") {
    // A server database outlives the run; start from an empty schema.
    await db.exec("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
    await db.close();
    db = await openDb({ databaseUrl: process.env.TEST_DATABASE_URL });
  }
  const config = loadMeshConfig({
    SEED_NODES: JSON.stringify([
      { id: "up", operator_name: "Up Operator", endpoint_url: healthyUrl, pubkey: nodeKey.publicKey() },
      { id: "oz-style", operator_name: "Standard API only", endpoint_url: standardUrl },
      { id: "dead", operator_name: "Dead Operator", endpoint_url: deadUrl },
    ]),
    PROBE_INTERVAL_MS: "600000",
    SNAPSHOT_INTERVAL_MS: "600000",
    CANARY_EVERY: "0",
    ADMIN_TOKEN: "secret",
    MEMBERSHIP_MIN_OBSERVATION_MS: "0",
    MEMBERSHIP_MIN_PROBES: "1",
  });
  service = new MeshService(db, config);
  await service.start();
});

afterAll(async () => {
  service?.stop();
  healthy?.close();
  standardOnly?.close();
  await db?.close();
});

describe("probeNode", () => {
  it("reads the mesh health endpoint", async () => {
    const r = await probeNode(healthyUrl, 1_000);
    expect(r).toMatchObject({ reachable: true, failure_type: null, reported_status: "ok", last_settlement_ts: "2026-10-01T00:00:00.000Z" });
  });

  it("falls back to /supported for a facilitator with only the standard API", async () => {
    expect(await probeNode(standardUrl, 1_000)).toMatchObject({ reachable: true, last_settlement_ts: null });
  });

  it("classifies a refused connection", async () => {
    expect(await probeNode(deadUrl, 1_000)).toMatchObject({ reachable: false, failure_type: "connection_refused" });
  });
});

describe("mesh API", () => {
  const call = async (path: string, init?: RequestInit) => {
    const res = await createMeshApp(service).request(path, init);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };

  it("GET /v1/nodes lists nodes with health and the latest reputation snapshot", async () => {
    const { status, body } = await call("/v1/nodes");
    expect(status).toBe(200);
    const nodes = body.nodes as Array<Record<string, any>>;
    expect(nodes.map((n) => n.id).sort()).toEqual(["dead", "oz-style", "up"]);
    const up = nodes.find((n) => n.id === "up")!;
    expect(up.membership_status).toBe("founding");
    expect(up.health).toMatchObject({ status: "ok", reachable: true, last_settlement_ts: "2026-10-01T00:00:00.000Z" });
    expect(up.reputation).toMatchObject({ window: "24h", uptime_pct: 100, sample_count: 1 });
    expect(Object.keys(up.reputation_windows).sort()).toEqual(["24h", "30d", "7d"]);
    const dead = nodes.find((n) => n.id === "dead")!;
    expect(dead.health).toMatchObject({ status: "down", failure_type: "connection_refused" });
    expect(dead.reputation.uptime_pct).toBe(0);
  });

  it("GET /v1/nodes/{id}/health and /history answer, and reject unknown input", async () => {
    const health = await call("/v1/nodes/up/health");
    expect(health.body).toMatchObject({ node_id: "up", status: "ok" });
    expect((health.body.recent_probes as unknown[]).length).toBe(1);
    for (const window of ["24h", "7d", "30d"]) {
      const history = await call(`/v1/nodes/up/history?window=${window}`);
      expect(history.status).toBe(200);
      expect((history.body.buckets as Array<{ uptime_pct: number }>)[0]?.uptime_pct).toBe(100);
    }
    expect((await call("/v1/nodes/up/history?window=1y")).status).toBe(400);
    expect((await call("/v1/nodes/nope/health")).status).toBe(404);
  });

  it("refuses a self-test when no test payer is configured, and bad endpoints always", async () => {
    const res = await call("/v1/conformance/self-test", { method: "POST", body: JSON.stringify({ endpoint_url: "https://example.org" }) });
    expect(res.status).toBe(503);
    expect((await call("/v1/conformance/self-test", { method: "POST", body: "{}" })).status).toBe(400);
  });

  it("accepts telemetry only when signed by the node's key", async () => {
    const body = JSON.stringify({
      node_id: "up",
      rows: [{ id: "t1", node_id: "someone-else", verified: true, settled: true, soroban_tx_hash: "ff".repeat(32), latency_ms: 4000, failed_over_from_node_id: "dead", failure_reason: null }],
    });
    const post = (signature: string) =>
      call("/v1/telemetry/requests", { method: "POST", body, headers: { "x-relay-signature": signature } });
    expect((await post(Buffer.from(Keypair.random().sign(Buffer.from(body))).toString("base64"))).status).toBe(401);
    expect((await post(Buffer.from(nodeKey.sign(Buffer.from(body))).toString("base64"))).body).toEqual({ stored: 1 });
    const row = (await db.query<{ node_id: string; failed_over_from_node_id: string }>(`SELECT * FROM request_log WHERE id = 't1'`)).rows[0];
    // Attributed to the signer, and the failed-over-from URL is resolved to a node id.
    expect(row).toMatchObject({ node_id: "up", failed_over_from_node_id: "dead" });
    expect((await call("/v1/status")).body).toMatchObject({ settlements_rescued_by_failover: 1, nodes_listed: 3, nodes_up: 2 });
  });

  it("produces liveness evidence with a breach flag and a stable-format reference", async () => {
    const dead = (await call("/v1/nodes/dead/liveness-evidence")).body;
    expect(dead).toMatchObject({ uptime_pct: 0, sla_pct: 95, breach: true });
    expect(dead.evidence_ref).toMatch(/^mesh:liveness:[0-9a-f]{64}$/);
    expect((await call("/v1/nodes/up/liveness-evidence")).body.breach).toBe(false);
  });
});

describe("membership", () => {
  const admin = (id: string, status: string, token = "secret") =>
    createMeshApp(service).request(`/v1/admin/nodes/${id}/membership`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ status, reason: "test decision" }),
    });

  it("requires the admin token for manual decisions", async () => {
    expect((await admin("up", "removed", "wrong")).status).toBe(401);
    expect((await admin("up", "nonsense")).status).toBe(400);
  });

  it("promotes a probationary node that meets its commitment and leaves a failing one", async () => {
    await db.query(`UPDATE node SET membership_status = 'probationary', conformance_version_passed = '1.0.0', uptime_commitment_pct = 99 WHERE id IN ('up', 'dead')`);
    const decisions = await evaluateMembership(db, service.config);
    expect(decisions.map((d) => [d.nodeId, d.to])).toEqual([["up", "vetted"]]);
    const events = await db.query<{ to_status: string; actor: string }>(`SELECT * FROM membership_event WHERE node_id = 'up'`);
    expect(events.rows.at(-1)).toMatchObject({ to_status: "vetted", actor: "mesh:auto" });
  });

  it("demotes a vetted node that falls well under its commitment", async () => {
    await db.query(`UPDATE node SET membership_status = 'vetted' WHERE id = 'dead'`);
    const decisions = await evaluateMembership(db, service.config);
    expect(decisions.map((d) => [d.nodeId, d.to])).toEqual([["dead", "probationary"]]);
  });

  it("removes a node from the listing on an admin decision", async () => {
    expect((await admin("dead", "removed")).status).toBe(200);
    const nodes = ((await (await createMeshApp(service).request("/v1/nodes")).json()) as { nodes: Array<{ id: string }> }).nodes;
    expect(nodes.map((n) => n.id)).not.toContain("dead");
  });
});

describe("long-running conformance requests", () => {
  const target = "http://127.0.0.1:4199";
  let testing: MeshService;
  /** Lets a test decide when the stubbed suite finishes. */
  let waiting: ((passed: boolean) => void) | undefined;
  /** Finishes the suite run currently in flight, once it has reached its waiting point. */
  const release = async (passed: boolean) => {
    await vi.waitFor(() => expect(waiting).toBeDefined());
    const finish = waiting!;
    waiting = undefined;
    finish(passed);
  };

  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    createMeshApp(testing).request(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const job = async (path: string) => (await (await createMeshApp(testing).request(path)).json()) as JobView & { status_url: string };

  beforeAll(() => {
    testing = new MeshService(
      db,
      loadMeshConfig({
        CANARY_EVERY: "0",
        ALLOW_PRIVATE_ENDPOINTS: "true",
        MESH_PAYER_SECRET: Keypair.random().secret(),
        MESH_PAY_TO: Keypair.random().publicKey(),
      }),
    );
    // The real suite needs a chain. This stand-in reports two cases, then waits to be released.
    vi.spyOn(testing, "runSelfTest").mockImplementation(async (url: string, _profile, _key, progress: SuiteProgress = {}) => {
      const cases: CaseResult[] = [];
      for (const id of ["supported.shape", "verify.accepts-valid"]) {
        progress.onCaseStart?.(id);
        const result: CaseResult = { id, title: id, requirement: "", status: "pass", durationMs: 1 };
        cases.push(result);
        progress.onCase?.(result);
      }
      progress.onCaseStart?.("settle.settles-valid");
      const passed = await new Promise<boolean>((r) => (waiting = r));
      (testing as unknown as { testing: Set<string> }).testing.delete(url);
      return { passed, specVersion: "1.0.0", cases, counts: { pass: 2, fail: passed ? 0 : 1, skip: 0 }, transactions: [], node_id: null } as unknown as SelfTestReport;
    });
  });

  it("starts a self-test as a job, reports progress, and serves the report when done", async () => {
    const res = await post("/v1/conformance/self-test", { endpoint_url: target, async: true });
    expect(res.status).toBe(202);
    const started = (await res.json()) as JobView & { status_url: string };
    expect(started).toMatchObject({ status: "running", kind: "self-test", endpoint_url: target });
    expect(res.headers.get("location")).toBe(started.status_url);

    const running = await job(started.status_url);
    expect(running.progress).toMatchObject({ completed: 2, total: 29, current_case: "settle.settles-valid" });
    expect(running.progress.cases.map((c) => c.id)).toEqual(["supported.shape", "verify.accepts-valid"]);
    expect(running.report).toBeUndefined();

    // A second run against the same endpoint is refused while the first is going.
    expect((await post("/v1/conformance/self-test", { endpoint_url: target, async: true })).status).toBe(409);

    await release(true);
    await vi.waitFor(async () => expect((await job(started.status_url)).status).toBe("completed"));
    const done = await job(started.status_url);
    expect(done.report).toMatchObject({ passed: true });
    expect(done.finished_at).not.toBeNull();
    expect((await createMeshApp(testing).request("/v1/conformance/self-test/nope")).status).toBe(404);
    // A self-test job is not readable as an application.
    expect((await createMeshApp(testing).request(`/v1/membership/applications/${started.job_id}`)).status).toBe(404);
  });

  it("also accepts the request header form", async () => {
    const res = await post("/v1/conformance/self-test", { endpoint_url: target }, { prefer: "respond-async" });
    expect(res.status).toBe(202);
    await release(true);
    const { status_url } = (await res.json()) as { status_url: string };
    await vi.waitFor(async () => expect((await job(status_url)).status).toBe("completed"));
  });

  it("answers a plain request with the report itself, behind leading whitespace", async () => {
    const res = await post("/v1/conformance/self-test", { endpoint_url: target });
    // Status and headers are available before the suite has finished.
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = res.text();
    await release(true);
    const text = await body;
    expect(text.startsWith("\n")).toBe(true);
    expect(JSON.parse(text)).toMatchObject({ passed: true });
  });

  it("refuses a bad endpoint with its own status in both forms", async () => {
    expect((await post("/v1/conformance/self-test", { endpoint_url: "ftp://nope" })).status).toBe(400);
    expect((await post("/v1/conformance/self-test", { endpoint_url: "ftp://nope", async: true })).status).toBe(400);
  });

  it("runs a membership application as a job and reports the outcome a plain request would get", async () => {
    const application = { operator_name: "Job Operator", endpoint_url: target, uptime_commitment_pct: 99 };
    const refused = await post("/v1/membership/applications", { ...application, async: true });
    expect(refused.status).toBe(202);
    const first = (await refused.json()) as { status_url: string };
    await release(false);
    await vi.waitFor(async () => expect((await job(first.status_url)).status).toBe("completed"));
    expect(await job(first.status_url)).toMatchObject({ kind: "application", http_status: 422, result: { accepted: false } });

    const admitted = await post("/v1/membership/applications", { ...application, async: true });
    const second = (await admitted.json()) as { status_url: string };
    await release(true);
    await vi.waitFor(async () => expect((await job(second.status_url)).status).toBe("completed"));
    expect(await job(second.status_url)).toMatchObject({ http_status: 201, result: { accepted: true, node_id: "job-operator", membership_status: "probationary" } });

    // Refusals that need no suite run are immediate, not jobs.
    expect((await post("/v1/membership/applications", { ...application, async: true })).status).toBe(409);
  });
});
