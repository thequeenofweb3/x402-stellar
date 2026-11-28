// SPDX-License-Identifier: Apache-2.0
/**
 * End-to-end proof on Stellar testnet. One command, real transactions.
 *
 *   pnpm e2e
 *
 * Starts two independently configured facilitator nodes (separate keys,
 * ports and databases), the mesh service and the demo resource server, then:
 *
 *    1. conformance suite against node A through the mesh self-test endpoint
 *    2. node B joins through the membership process (conformance on application)
 *    3. reference-stack interop: official x402 client and facilitator client
 *    4. a paid request, settled on testnet; node B promoted to vetted
 *    5. outage drill: primary killed, payments keep settling through failover
 *    6. outage drill: primary frozen (accepts connections, never answers)
 *    7. outage drill: mesh service down, gateway routes on last-known-good
 *    8. outage drill: primary settles on-chain, then dies before answering
 *    9. outage drill: both nodes down, OpenZeppelin's hosted facilitator settles (optional)
 *   10. batching: concurrent payments settled in one transaction
 *   11. payer shapes: a 2-of-3 multisig account and a contract account pay
 *   12. MCP tool x402.pay_via_mesh pays for the resource
 *   13. mesh API and health board checks
 *
 * Exits non-zero if any payment is dropped or any check fails.
 *
 * The run measures its link to the RPC first and prints it. Timeouts and
 * payment lifetimes are stretched to match a slow link, waits are on
 * conditions rather than fixed sleeps, and the conformance suite runs as a
 * polled job, so a slow network makes the run slower, not red. The failover
 * target is only enforced when the link is healthy enough for it to mean
 * anything.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { officialClientRoundTrip, paidFetch, type PaidFetchResult } from "@relay-mesh/demo";
import { type PaymentRequirements, type SettleResponse, STELLAR_TESTNET } from "@relay-mesh/protocol";
import { Address, Keypair, nativeToScVal } from "@stellar/stellar-sdk";
import { readContract } from "@relay-mesh/mesh";
import { buildExactPayment, contractAccountPayer, multisigPayer, nativeAssetContract, type PayerSigner } from "@relay-mesh/stellar";
import { ensureMultisig } from "./multisig.ts";
import {
  describeLink,
  HEALTHY_RPC_MS,
  invoke,
  keypair,
  type LinkMeasurement,
  measureLink,
  runMeshJob,
  loadContracts,
  loadKeys,
  NETWORK,
  ROOT,
  server,
  type Service,
  signalService,
  sleep,
  startService,
  stopService,
  waitForHttp,
  xlmBalance,
} from "./lib.ts";

const PORT = { mesh: 4100, nodeA: 4101, nodeB: 4102, resource: 4110 };
const url = (port: number) => `http://127.0.0.1:${port}`;
const PRICE = 10_000n; // 0.001 XLM
const VERBOSE = process.argv.includes("--verbose");
// Set from the link measurement at the start of the run.
let link: LinkMeasurement;
/** Slowest of ten trivial local requests at the start of the run. */
let localWorstMs = 0;
let probeTimeoutMs = "3000";
/** Above this, the machine is too busy for sub-second probe budgets to be fair. */
const LOADED_LOCAL_MS = 300;
let PAYMENT_TIMEOUT_SECONDS = "180";

const keys = loadKeys();
const contracts = loadContracts();
const asset = nativeAssetContract(STELLAR_TESTNET);
// Optional third, fully independent facilitator: OpenZeppelin's hosted testnet
// service. Used only if an API key is present (see README).
const OZ_URL = "https://channels.openzeppelin.com/x402/testnet";
// Operator API keys come from the environment only, never a file (ENGINEERING.md section 7; XST-002 review F1).
const ozKey = process.env.OZ_API_KEY?.trim() ?? "";
const services = new Map<string, Service>();
const settled: Array<{ step: string; tx: string; via: string | null | undefined }> = [];
const failovers: Array<{ drill: string; ms: number; stage: string; detection: number; node: string }> = [];
let attempted = 0;
let dropped = 0;
let stepNo = 0;

const isNodeA = (label: string | null | undefined) => label === "node-a" || label === url(PORT.nodeA);

function step(title: string): void {
  stepNo += 1;
  console.log(`\n[${String(stepNo).padStart(2, "0")}] ${title}`);
}
const ok = (msg: string) => console.log(`     ok  ${msg}`);
function check(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

function nodeEnv(id: "nodeA" | "nodeB", extra: Record<string, string> = {}): Record<string, string> {
  return {
    NODE_ID: id === "nodeA" ? "node-a" : "node-b",
    OPERATOR_NAME: id === "nodeA" ? "Founding Operator A" : "Independent Operator B",
    PORT: String(PORT[id]),
    FACILITATOR_SECRETS: keys[id].secret,
    MESH_URL: url(PORT.mesh),
    RELAYMESH_FAULT: "",
    ...extra,
  };
}

async function startNode(id: "nodeA" | "nodeB", extra: Record<string, string> = {}): Promise<void> {
  const svc = startService(id, "packages/facilitator/src/cli.ts", nodeEnv(id, extra), VERBOSE);
  services.set(id, svc);
  await waitForHttp(`${url(PORT[id])}/x402/v1/health`, 300_000, (s) => s === 200);
}

async function startMesh(dataDir: string): Promise<void> {
  const svc = startService(
    "mesh",
    "packages/mesh/src/cli.ts",
    {
      PORT: String(PORT.mesh),
      DATA_DIR: dataDir,
      SEED_NODES: JSON.stringify([
        { id: "node-a", operator_name: "Founding Operator A", endpoint_url: url(PORT.nodeA), pubkey: keys.nodeA.public, membership_status: "founding" },
      ]),
      PROBE_INTERVAL_MS: "2000",
      PROBE_TIMEOUT_MS: probeTimeoutMs,
      SNAPSHOT_INTERVAL_MS: "5000",
      CANARY_EVERY: "5",
      MESH_PAYER_SECRET: keys.conformancePayer.secret,
      MESH_PAY_TO: keys.conformanceSink.public,
      ALLOW_PRIVATE_ENDPOINTS: "true",
      ADMIN_TOKEN: "e2e-admin-token",
      MEMBERSHIP_MIN_OBSERVATION_MS: "20000",
      MEMBERSHIP_MIN_PROBES: "5",
      REGISTRY_CONTRACT: contracts.registry ?? "",
      REGISTRY_SYNC_INTERVAL_MS: "15000",
    },
    VERBOSE,
  );
  services.set("mesh", svc);
  await waitForHttp(`${url(PORT.mesh)}/v1/status`, 400_000, (s) => s === 200);
}

async function assertOnChain(tx: string): Promise<void> {
  for (let i = 0; i < 15; i++) {
    const got = await server.getTransaction(tx).catch(() => undefined);
    if (got?.status === "SUCCESS") return;
    if (got?.status === "FAILED") throw new Error(`transaction ${tx} FAILED on-chain`);
    await sleep(1_000);
  }
  throw new Error(`transaction ${tx} not found on-chain`);
}

interface Route {
  node?: string | null;
  failedOver?: boolean;
  failoverMs?: number | null;
  reconciled?: boolean;
  nodeSource?: string;
  attempts?: Array<{ node: string; op: string; ok: boolean; ms: number; failure?: string; timings?: Record<string, number> }>;
}

/** One paid request through the whole loop. Counts toward the dropped-payment tally. */
async function pay(
  label: string,
  /** Runs after the client has signed and before it sends the paid request: the outage strikes mid-flight. */
  strike?: () => Promise<void>,
): Promise<PaidFetchResult & { routes: { verify?: Route; settle?: Route } }> {
  attempted += 1;
  let result: PaidFetchResult | undefined;
  // A failure before the client has signed anything (no network to build the
  // payment with) leaves no payment in existence, so trying again is safe and
  // is what a real client would do. Once a proof is signed, it is never retried here.
  for (let attempt = 1; !result; attempt++) {
    let signed = false;
    try {
      result = await paidFetch({
        url: `${url(PORT.resource)}/weather?city=Lagos`,
        payerSecret: keys.payer.secret,
        maxAmount: PRICE,
        onPayload: () => {
          signed = true;
        },
        beforePaidRequest: strike,
      });
    } catch (err) {
      const cause = (err as { cause?: { code?: string } }).cause?.code;
      if (!signed && attempt < 4) {
        console.log(`     note  ${label}: the client could not build the payment (${(err as Error).message}${cause ? `, ${cause}` : ""}); nothing was signed, trying again`);
        await sleep(5_000 * attempt);
        continue;
      }
      dropped += 1;
      throw new Error(`${label}: payment dropped: ${(err as Error).message}${cause ? ` (${cause})` : ""}${signed ? " after signing" : ""}`);
    }
  }
  const routes = (result.route ?? {}) as { verify?: Route; settle?: Route };
  if (!result.paid || !result.settlement?.success) {
    dropped += 1;
    throw new Error(`${label}: payment dropped: HTTP ${result.status} ${result.body.slice(0, 200)} ${result.serverError ?? ""} ${JSON.stringify(routes)}`);
  }
  await assertOnChain(result.settlement.transaction);
  settled.push({ step: label, tx: result.settlement.transaction, via: routes.settle?.node });
  return { ...result, routes };
}

/** Time from the first attempt at the failed node to the first good answer elsewhere. */
function failoverMs(routes: { verify?: Route; settle?: Route }): number | null {
  for (const r of [routes.verify, routes.settle]) if (r?.failedOver && typeof r.failoverMs === "number") return r.failoverMs;
  return null;
}

const phases = (t?: Record<string, number>): string =>
  t
    ? Object.entries(t)
        .filter(([k]) => k !== "totalMs" && k !== "verifyMs")
        .map(([k, v]) => `${k.replace(/Ms$/, "")} ${v}`)
        .join(", ")
    : "no breakdown reported (not a Relay Mesh node)";

/** Records a failover and prints where its time went: detecting the dead node, then the surviving node's own work. */
function recordFailover(drill: string, routes: { verify?: Route; settle?: Route }): number | null {
  const stage = routes.verify?.failedOver ? "verify" : routes.settle?.failedOver ? "settle" : null;
  if (!stage) return null;
  const route = routes[stage]!;
  const total = route.failoverMs!;
  const attempts = route.attempts ?? [];
  const won = attempts.find((a) => a.ok && a.op === stage);
  const detection = attempts.filter((a) => !a.ok).reduce((sum, a) => sum + a.ms, 0);
  failovers.push({ drill, ms: total, stage, detection, node: route.node ?? "?" });
  console.log(`         failover breakdown (${stage} stage, ${total} ms):`);
  for (const a of attempts.filter((x) => !x.ok)) console.log(`           ${String(a.ms).padStart(6)} ms  ruling out ${a.node}: ${a.op} ${a.failure}`);
  if (won) {
    console.log(`           ${String(won.ms).padStart(6)} ms  ${stage} on ${won.node}: ${phases(won.timings)} ms`);
    const overhead = total - detection - won.ms;
    console.log(`           ${String(Math.max(0, overhead)).padStart(6)} ms  gateway overhead and liveness probe of the fallback`);
  }
  if (stage === "verify") {
    const settle = routes.settle?.attempts?.find((a) => a.ok && a.op === "settle");
    if (settle) console.log(`         then, outside the failover figure, settle on ${settle.node} took ${settle.ms} ms: ${phases(settle.timings)} ms`);
  }
  return total;
}

async function meshJson<T>(path: string, init?: RequestInit): Promise<T> {
  // Short local reads: a request lost in transit is asked again.
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(`${url(PORT.mesh)}${path}`, { ...init, signal: AbortSignal.timeout(20_000) });
      return (await res.json()) as T;
    } catch (err) {
      if (attempt >= 3) throw new Error(`mesh ${path}: ${(err as Error).message} (${(err as { cause?: { code?: string } }).cause?.code ?? "no cause code"})`);
      await sleep(1_000);
    }
  }
}

/** Waits until the mesh prober reports a node in the given state. */
async function waitForMeshHealth(nodeId: string, want: "ok" | "down", timeoutMs = 120_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let seen = "";
  while (Date.now() < deadline) {
    const nodes = (await meshJson<{ nodes: Array<{ id: string; health: { status: string } }> }>("/v1/nodes")).nodes;
    seen = nodes.find((n) => n.id === nodeId)?.health.status ?? "unlisted";
    if (seen === want || (want === "ok" && seen === "degraded")) return;
    await sleep(1_000);
  }
  throw new Error(`mesh still reports ${nodeId} as ${seen} after ${timeoutMs} ms, expected ${want}`);
}

/** Runs a conformance job on the mesh, printing progress as cases complete. */
async function conformanceJob<R>(path: string, body: Record<string, unknown>) {
  let printed = -1;
  const started = Date.now();
  return runMeshJob<R>(url(PORT.mesh), path, body, (job) => {
    if (job.progress.completed === printed) return;
    printed = job.progress.completed;
    if (printed % 5 === 0) console.log(`     ...  ${printed}/${job.progress.total} cases after ${Math.round((Date.now() - started) / 1000)} s, running ${job.progress.current_case ?? "-"}`);
  });
}

interface Report {
  passed: boolean;
  specVersion: string;
  counts: { pass: number; fail: number; skip: number };
  cases: Array<{ id: string; status: string; detail?: string; note?: string }>;
  transactions: string[];
  conditions?: { rpcRoundTripMs: number; maxTimeoutSeconds: number };
}

function printReport(name: string, report: Report): void {
  for (const c of report.cases) {
    if (c.status !== "pass") console.log(`     ${c.status.toUpperCase()}  ${c.id}: ${c.detail ?? ""}`);
    else if (c.note) console.log(`     note  ${c.id}: ${c.note}`);
  }
  check(report.passed, `${name} did not pass conformance: ${report.counts.fail} failed, ${report.counts.skip} skipped`);
  ok(`${name} passes conformance ${report.specVersion}: ${report.counts.pass}/${report.cases.length} cases, settlements ${report.transactions.join(", ")}`);
  if (report.conditions) ok(`suite measured an RPC round trip of ${report.conditions.rpcRoundTripMs} ms and used ${report.conditions.maxTimeoutSeconds} s payment lifetimes`);
  for (const tx of report.transactions) settled.push({ step: `conformance ${name}`, tx, via: name });
}

async function main(): Promise<void> {
  const started = Date.now();
  console.log("Relay Mesh end-to-end on Stellar testnet");
  console.log(`  rpc        ${NETWORK.rpcUrl}`);
  console.log(`  asset      ${asset} (native XLM asset contract)`);
  console.log(`  payer      ${keys.payer.public}`);
  console.log(`  merchant   ${keys.merchant.public}`);
  console.log(`  node A     ${keys.nodeA.public}  ${url(PORT.nodeA)}`);
  console.log(`  node B     ${keys.nodeB.public}  ${url(PORT.nodeB)}`);
  console.log(`  registry   ${contracts.registry ?? "(not deployed)"}`);
  console.log(`  router     ${contracts.batchRouter ?? "(not deployed; batching step will be skipped)"}`);

  link = await measureLink();
  const slow = link.rpcMedianMs > HEALTHY_RPC_MS;
  console.log(`  link       ${describeLink(link)}`);
  // Budgets in RPC round trips: a verification is one, a settlement about five plus a ledger close.
  const rt = Number.isFinite(link.rpcMedianMs) ? link.rpcMedianMs : 15_000;
  const verifyTimeoutMs = process.env.GATEWAY_VERIFY_TIMEOUT_MS ?? String(Math.max(40_000, rt * 8));
  const settleTimeoutMs = process.env.GATEWAY_SETTLE_TIMEOUT_MS ?? String(Math.max(75_000, rt * 20));
  PAYMENT_TIMEOUT_SECONDS = process.env.PAYMENT_TIMEOUT_SECONDS ?? String(Math.min(600, Math.max(180, Math.ceil((rt * 40) / 1000))));
  // Payments join a batch once verified, and verification takes one RPC round
  // trip, so the window has to be wider than the spread of round-trip times.
  const batchWindowMs = String(Math.min(20_000, Math.max(1_500, rt * 3)));
  if (slow) {
    console.log(`  DEGRADED LINK: an RPC round trip takes ${link.rpcMedianMs} ms (healthy is under ${HEALTHY_RPC_MS}).`);
    console.log(`  The run continues with verify timeout ${verifyTimeoutMs} ms, settle timeout ${settleTimeoutMs} ms, payment lifetime ${PAYMENT_TIMEOUT_SECONDS} s.`);
    console.log("  Failover times below are dominated by the link and are reported, not judged against the PRD targets.");
  }

  const merchantBefore = await xlmBalance(keys.merchant.public);
  const payerBefore = await xlmBalance(keys.payer.public);

  step("start two facilitator nodes, the mesh service and the resource server");
  const dataDir = mkdtempSync(join(tmpdir(), "relaymesh-e2e-"));
  await Promise.all([
    startNode("nodeA", { DATA_DIR: join(dataDir, "node-a") }),
    startNode("nodeB", {
      DATA_DIR: join(dataDir, "node-b"),
      BATCH_ROUTER_CONTRACT: contracts.batchRouter ?? "",
      BATCH_WINDOW_MS: batchWindowMs,
    }),
  ]);
  ok(`node A and node B healthy, separate keys and embedded Postgres databases`);
  // How long does a trivial local request take right now? On a busy machine it
  // can be seconds, and a liveness probe with a 1.5 s budget would then call a
  // healthy node dead. The probe budgets are set from this measurement.
  const local: number[] = [];
  for (let i = 0; i < 10; i++) {
    const t = Date.now();
    await fetch(`${url(i % 2 ? PORT.nodeA : PORT.nodeB)}/supported`).then((r) => r.text());
    local.push(Date.now() - t);
    await sleep(100);
  }
  localWorstMs = Math.max(...local);
  const healthTimeoutMs = process.env.GATEWAY_HEALTH_TIMEOUT_MS ?? String(Math.min(15_000, Math.max(1_500, localWorstMs * 5)));
  probeTimeoutMs = String(Math.min(20_000, Math.max(3_000, localWorstMs * 5)));
  ok(`local request latency ${local.join(", ")} ms; liveness probe budget ${healthTimeoutMs} ms`);
  if (localWorstMs > LOADED_LOCAL_MS) {
    console.log(`     note  BUSY MACHINE: a local request took ${localWorstMs} ms (normal is a few ms). Probe budgets are widened; failover times include them and are not judged against the PRD targets.`);
  }
  await startMesh(join(dataDir, "mesh"));
  ok(`mesh service up, node A seeded as founding member`);
  services.set(
    "resource",
    startService(
      "resource",
      "packages/demo/src/resource-server.ts",
      {
        PORT: String(PORT.resource),
        PAY_TO: keys.merchant.public,
        PRICE_ATOMIC: PRICE.toString(),
        // Node A is the primary; node B is the fallback. Mesh discovery adds reputation.
        FACILITATOR_URLS: [url(PORT.nodeA), url(PORT.nodeB), ...(ozKey ? [OZ_URL] : [])].join(","),
        FACILITATOR_HEADERS: ozKey ? JSON.stringify({ [OZ_URL]: { Authorization: `Bearer ${ozKey}` } }) : "",
        MESH_URL: url(PORT.mesh),
        GATEWAY_ORDERING: "configured",
        GATEWAY_COOLDOWN_MS: "2000",
        GATEWAY_VERIFY_TIMEOUT_MS: verifyTimeoutMs,
        GATEWAY_SETTLE_TIMEOUT_MS: settleTimeoutMs,
        MAX_TIMEOUT_SECONDS: PAYMENT_TIMEOUT_SECONDS,
        GATEWAY_HEALTH_TIMEOUT_MS: healthTimeoutMs,
        DISCOVERY_TTL_MS: "2000",
      },
      VERBOSE,
    ),
  );
  await waitForHttp(`${url(PORT.resource)}/`, 200_000, (s) => s === 200);
  ok(`resource server up, GET /weather costs ${PRICE} stroops`);

  step("conformance: node A through POST /v1/conformance/self-test (as a polled job)");
  const selfTest = await conformanceJob<Report>("/v1/conformance/self-test", { endpoint_url: url(PORT.nodeA) });
  check(selfTest.report, `self-test job ended ${selfTest.status}: ${selfTest.error ?? "no report"}`);
  printReport("node-a", selfTest.report);

  step("membership: node B applies, passes conformance, joins on probation");
  const applied = await conformanceJob<Report>("/v1/membership/applications", {
    operator_name: "node-b",
    endpoint_url: url(PORT.nodeB),
    pubkey: keys.nodeB.public,
    uptime_commitment_pct: 99,
    contact: "ops@operator-b.example",
  });
  const application = (applied.result ?? {}) as { accepted?: boolean; node_id?: string; membership_status?: string; conformance?: Report; error?: string };
  check(application.conformance, `application ended ${applied.status} (HTTP ${applied.http_status}): ${application.error ?? applied.error}`);
  printReport("node-b", application.conformance);
  check(application.accepted && application.membership_status === "probationary", "node B was not admitted on probation");
  ok(`node B listed as ${application.node_id} (${application.membership_status})`);

  step("interop: official @x402 client and facilitator client against both nodes");
  const requirements: PaymentRequirements = {
    scheme: "exact",
    network: STELLAR_TESTNET,
    amount: "1000",
    asset,
    payTo: keys.conformanceSink.public,
    maxTimeoutSeconds: Number(PAYMENT_TIMEOUT_SECONDS),
    extra: { areFeesSponsored: true },
  };
  for (const [name, port] of [["node-a", PORT.nodeA], ["node-b", PORT.nodeB]] as const) {
    const r = await officialClientRoundTrip(url(port), keys.conformancePayer.secret, requirements, true);
    check(r.verify.isValid, `${name} rejected a payment built by the official client: ${r.verify.invalidReason}`);
    check(r.settle?.success, `${name} failed to settle a payment built by the official client: ${r.settle?.errorReason}`);
    await assertOnChain(r.settle.transaction);
    settled.push({ step: `official client via ${name}`, tx: r.settle.transaction, via: name });
    ok(`${name}: official HTTPFacilitatorClient verify + settle, tx ${r.settle.transaction}`);
  }

  step("paid request: client -> 402 -> sign -> gateway -> verify -> settle -> resource");
  const first = await pay("baseline");
  check(isNodeA(first.routes.settle?.node), `expected the primary to settle, got ${first.routes.settle?.node}`);
  ok(`HTTP 200, body ${first.body}`);
  ok(`settled by primary in ${first.timings.paidRequestMs} ms, tx ${first.settlement!.transaction}`);

  step("membership: node B is promoted after its observation period");
  let statusB = "";
  for (let i = 0; i < 40 && statusB !== "vetted"; i++) {
    const nodes = (await meshJson<{ nodes: Array<{ id: string; membership_status: string }> }>("/v1/nodes")).nodes;
    statusB = nodes.find((n) => n.id === "node-b")?.membership_status ?? "";
    if (statusB !== "vetted") await sleep(3_000);
  }
  check(statusB === "vetted", `node B should have been promoted to vetted, is ${statusB}`);
  ok("node B promoted from probationary to vetted: conformance pass, observation period served, uptime at or above its 99% commitment");

  step("outage drill 1: primary node killed (connection refused)");
  // The node dies after the client has signed and before the paid request
  // arrives, so neither the gateway nor the mesh knows yet: a true failover.
  const killed = await pay("drill 1 payment 1", async () => {
    await stopService(services.get("nodeA")!);
  });
  const killedMs = failoverMs(killed.routes);
  check(killedMs !== null, `expected a failover away from the dead node, got ${JSON.stringify(killed.routes)}`);
  check(!isNodeA(killed.routes.settle?.node), "payment was not routed away from the dead node");
  ok(`node A killed with SIGKILL mid-payment; settled via ${killed.routes.settle?.node}, tx ${killed.settlement!.transaction}, failover ${killedMs} ms`);
  recordFailover("killed", killed.routes);
  for (let i = 2; i <= 3; i++) {
    const r = await pay(`drill 1 payment ${i}`);
    check(!isNodeA(r.routes.settle?.node), "payment was not routed away from the dead node");
    const ms = failoverMs(r.routes);
    ok(`payment ${i} settled via ${r.routes.settle?.node}, tx ${r.settlement!.transaction}${ms !== null ? `, failover ${ms} ms` : ", routed around the dead node up front (mesh health)"}`);
    recordFailover("killed", r.routes);
  }

  step("outage drill 2: primary frozen (accepts connections, never answers)");
  await startNode("nodeA", { DATA_DIR: join(dataDir, "node-a") });
  await waitForMeshHealth("node-a", "ok"); // the mesh has probed node A healthy again
  await sleep(4_500); // the gateway's discovery TTL and cooldown lapse
  const warm = await pay("drill 2 warm-up");
  check(isNodeA(warm.routes.settle?.node), `node A should be primary again, settled via ${warm.routes.settle?.node}`);
  ok(`node A restarted and primary again: settled via ${warm.routes.settle?.node}`);
  const frozen = await pay("drill 2 payment", async () => {
    await sleep(3_200); // the gateway's cached "healthy" verdict for node A expires
    signalService(services.get("nodeA")!, "SIGSTOP");
  });
  const frozenMs = failoverMs(frozen.routes);
  check(frozenMs !== null, `expected a failover away from the frozen node, got ${JSON.stringify(frozen.routes)}`);
  ok(`node A frozen with SIGSTOP mid-payment (the silent-stall failure mode); settled via ${frozen.routes.settle?.node}, tx ${frozen.settlement!.transaction}, failover ${frozenMs} ms`);
  recordFailover("frozen", frozen.routes);
  signalService(services.get("nodeA")!, "SIGCONT");
  await waitForMeshHealth("node-a", "ok");

  step("outage drill 3: mesh service down, gateway falls back to last-known-good nodes");
  await stopService(services.get("mesh")!);
  await sleep(2_500);
  const meshless = await pay("drill 3 payment");
  check(meshless.routes.settle?.nodeSource === "last-known-good", `expected last-known-good routing, got ${meshless.routes.settle?.nodeSource}`);
  ok(`mesh unreachable; settled via ${meshless.routes.settle?.node} on ${meshless.routes.settle?.nodeSource} list, tx ${meshless.settlement!.transaction}`);
  await startMesh(join(dataDir, "mesh"));
  ok("mesh service restarted on the same database");

  step("outage drill 4: primary settles on-chain, then dies before answering");
  await stopService(services.get("nodeA")!);
  await startNode("nodeA", { DATA_DIR: join(dataDir, "node-a"), RELAYMESH_FAULT: "drop_settle_response" });
  await waitForMeshHealth("node-a", "ok"); // the restarted mesh has probed node A as healthy
  await sleep(4_500);
  const before4 = await xlmBalance(keys.merchant.public);
  const lost = await pay("drill 4 payment");
  const after4 = await xlmBalance(keys.merchant.public);
  check(lost.routes.settle?.reconciled === true, `expected a reconciled settlement, got ${JSON.stringify(lost.routes.settle)}`);
  check(after4 - before4 === PRICE, `merchant received ${after4 - before4} stroops, expected exactly one payment of ${PRICE}`);
  const ms4 = failoverMs(lost.routes);
  ok(`node A settled and went silent; node B found the authorization consumed and returned the receipt`);
  ok(`payer charged exactly once (${after4 - before4} stroops), tx ${lost.settlement!.transaction}, recovery ${ms4} ms`);
  recordFailover("lost response", lost.routes);
  await stopService(services.get("nodeA")!);
  await startNode("nodeA", { DATA_DIR: join(dataDir, "node-a") });

  step("outage drill 5: every Relay Mesh node down, OpenZeppelin's hosted facilitator settles");
  if (!ozKey) {
    console.log(`     skipped: OZ_API_KEY is not set (get a testnet key: curl https://channels.openzeppelin.com/testnet/gen)`);
  } else {
    await Promise.all([stopService(services.get("nodeA")!), stopService(services.get("nodeB")!)]);
    ok("node A and node B both killed");
    const viaOz = await pay("drill 5 payment");
    check(viaOz.routes.settle?.node === OZ_URL, `expected OpenZeppelin to settle, got ${viaOz.routes.settle?.node}`);
    const ms5 = failoverMs(viaOz.routes);
    ok(`settled by a different implementation and operator, tx ${viaOz.settlement!.transaction}${ms5 !== null ? `, failover ${ms5} ms` : ", both dead nodes already known down (mesh health)"}`);
    recordFailover("federation down", viaOz.routes);
    await Promise.all([
      startNode("nodeA", { DATA_DIR: join(dataDir, "node-a") }),
      startNode("nodeB", { DATA_DIR: join(dataDir, "node-b"), BATCH_ROUTER_CONTRACT: contracts.batchRouter ?? "", BATCH_WINDOW_MS: batchWindowMs }),
    ]);
    ok("node A and node B restarted");
  }

  step("batching: concurrent payments settled in one transaction");
  if (!contracts.batchRouter) {
    console.log("     skipped: batch router not deployed (run pnpm contracts:deploy)");
  } else {
    const batchReq: PaymentRequirements = { ...requirements, payTo: keys.merchant.public, amount: "2000" };
    const payer = keypair(keys, "payer");
    const proofs = [];
    for (let i = 0; i < 3; i++) proofs.push((await buildExactPayment({ requirements: batchReq, payer, network: NETWORK })).paymentPayload);
    const results = await Promise.all(
      proofs.map(async (p) => {
        attempted += 1;
        const res = await fetch(`${url(PORT.nodeB)}/settle`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ x402Version: 2, paymentPayload: p, paymentRequirements: batchReq }),
        });
        return (await res.json()) as SettleResponse;
      }),
    );
    for (const r of results) if (!r.success) dropped += 1;
    check(results.every((r) => r.success), `batched settlement failed: ${JSON.stringify(results.map((r) => (r.success ? "ok" : `${r.errorReason}: ${r.errorMessage ?? ""}`)))}`);
    // Requests join a batch after they verify, and verification time varies
    // with the RPC, so all three sharing one window is likely but not certain.
    const hashes = [...new Set(results.map((r) => r.transaction))];
    if (slow && hashes.length === results.length) {
      console.log(`     note  not batched this run: on this link the three verifications finished more than ${batchWindowMs} ms apart. All three settled individually.`);
    } else {
      check(hashes.length < results.length, `no payments were batched: ${hashes.length} transactions for ${results.length} payments`);
    }
    for (const tx of hashes) {
      await assertOnChain(tx);
      settled.push({ step: `batch (${results.filter((r) => r.transaction === tx).length} payments)`, tx, via: "node-b" });
    }
    ok(`${results.length} payments settled in ${hashes.length} transaction${hashes.length === 1 ? "" : "s"}: ${hashes.join(", ")}`);
  }

  step("payer shapes: a 2-of-3 multisig account and a contract account");
  // These pay the conformance sink, so the payer/merchant balance check at the end is unaffected.
  const shapeReq: PaymentRequirements = { ...requirements, amount: "3000" };
  const facilitate = async <T>(port: number, op: "verify" | "settle", payload: unknown): Promise<T> => {
    const res = await fetch(`${url(port)}/${op}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ x402Version: 2, paymentPayload: payload, paymentRequirements: shapeReq }),
      signal: AbortSignal.timeout(Number(settleTimeoutMs)),
    });
    return (await res.json()) as T;
  };
  type Verdict = { isValid: boolean; invalidReason?: string; invalidMessage?: string; payer?: string };
  /** A payer of this shape is verified and settled by both nodes; an under-authorized proof is refused by both. */
  const exercise = async (shape: string, good: PayerSigner, bad: PayerSigner): Promise<void> => {
    for (const [name, port] of [["node-a", PORT.nodeA], ["node-b", PORT.nodeB]] as const) {
      const refused = (await buildExactPayment({ requirements: shapeReq, payer: bad, network: NETWORK, overrides: { skipFinalSimulation: true } })).paymentPayload;
      const no = await facilitate<Verdict>(port, "verify", refused);
      check(no.isValid === false, `${name} accepted an under-authorized ${shape} payment`);
      const noSettle = await facilitate<SettleResponse>(port, "settle", refused);
      check(noSettle.success === false && noSettle.transaction === "", `${name} settled an under-authorized ${shape} payment`);
      ok(`${name} refuses the ${shape} payer when under-authorized: ${no.invalidReason}`);

      attempted += 1;
      const proof = (await buildExactPayment({ requirements: shapeReq, payer: good, network: NETWORK })).paymentPayload;
      const yes = await facilitate<Verdict>(port, "verify", proof);
      if (!yes.isValid) dropped += 1;
      check(yes.isValid && yes.payer === good.address, `${name} rejected a valid ${shape} payment: ${yes.invalidReason} ${yes.invalidMessage ?? ""}`);
      const done = await facilitate<SettleResponse>(port, "settle", proof);
      if (!done.success) dropped += 1;
      check(done.success && done.payer === good.address, `${name} failed to settle a ${shape} payment: ${done.errorReason} ${done.errorMessage ?? ""}`);
      await assertOnChain(done.transaction);
      settled.push({ step: `${shape} via ${name}`, tx: done.transaction, via: name });
      ok(`${name} verifies and settles for the ${shape} payer ${good.address.slice(0, 8)}..., tx ${done.transaction}`);
    }
  };

  const msig = keypair(keys, "multisigPayer");
  const cosignB = keypair(keys, "payerSignerB");
  const cosignC = keypair(keys, "payerSignerC");
  const setupTx = await ensureMultisig(msig, [cosignB.publicKey(), cosignC.publicKey()], 2);
  ok(`multisig payer ${msig.publicKey()} is 2-of-3${setupTx ? `, set up in tx ${setupTx}` : " (already set up)"}`);
  // Valid: the two added signers, without the account's own key. Refused: one signature, weight 1 of 2.
  await exercise("multisig", multisigPayer(msig.publicKey(), [cosignB, cosignC]), multisigPayer(msig.publicKey(), [msig]));

  if (!contracts.simpleAccount) {
    console.log("     skipped: contract account not deployed (run pnpm contracts:deploy)");
  } else {
    const account = contracts.simpleAccount;
    const balance = (await readContract(server, NETWORK, asset, "balance", [Address.fromString(account).toScVal()])) as bigint;
    if (balance < 1_000_000n) {
      const funder = keypair(keys, "conformancePayer");
      const funded = await invoke(asset, "transfer", [Address.fromString(funder.publicKey()).toScVal(), Address.fromString(account).toScVal(), nativeToScVal(10_000_000n, { type: "i128" })], funder);
      ok(`contract account ${account} funded with 1 XLM, tx ${funded.hash}`);
    }
    // Valid: signed by the key the contract was deployed with. Refused: signed by some other key.
    await exercise("contract-account", contractAccountPayer(account, keypair(keys, "contractPayerOwner")), contractAccountPayer(account, Keypair.random()));
  }

  step("MCP: x402.pay_via_mesh pays for the resource");
  attempted += 1;
  const transport = new StdioClientTransport({
    command: join(ROOT, "node_modules/.bin/tsx"),
    args: [join(ROOT, "packages/mcp/src/cli.ts")],
    env: {
      ...(process.env as Record<string, string>),
      RELAY_MESH_NODES: `${url(PORT.nodeA)},${url(PORT.nodeB)}`,
      RELAY_MESH_URL: url(PORT.mesh),
      RELAY_MESH_PAYER_SECRET: keys.payer.secret,
      RELAY_MESH_MAX_AMOUNT: PRICE.toString(),
    },
    stderr: "ignore",
  });
  const mcp = new Client({ name: "relay-mesh-e2e", version: "0.1.0" });
  await mcp.connect(transport);
  try {
    const tools = (await mcp.listTools()).tools.map((t) => t.name);
    check(tools.includes("x402.pay_via_mesh"), `tool x402.pay_via_mesh not offered (got ${tools.join(", ")})`);
    const call = await mcp.callTool({ name: "x402.pay_via_mesh", arguments: { url: `${url(PORT.resource)}/weather?city=Abuja` } }, undefined, { timeout: 400_000 });
    const text = (call.content as Array<{ type: string; text: string }>)[0]?.text ?? "";
    if (call.isError) dropped += 1;
    check(!call.isError, `tool call failed: ${text}`);
    const out = JSON.parse(text) as { paid: boolean; settlement: SettleResponse };
    check(out.paid && out.settlement.success, "tool did not report a paid request");
    await assertOnChain(out.settlement.transaction);
    settled.push({ step: "mcp tool", tx: out.settlement.transaction, via: "mcp" });
    ok(`tools: ${tools.join(", ")}`);
    ok(`agent paid through the MCP tool, tx ${out.settlement.transaction}`);
  } finally {
    await mcp.close().catch(() => undefined);
  }

  step("mesh API and health board");
  await waitForMeshHealth("node-a", "ok");
  await waitForMeshHealth("node-b", "ok");
  await sleep(7_000); // a snapshot cycle after the restarts
  const list = await meshJson<{ nodes: Array<{ id: string; membership_status: string; health: { status: string; last_settlement_ts: string | null }; reputation: { score: number | null; uptime_pct: number | null; settlement_correctness_pct: number | null } | null; stake: { staked_amount: string } | null }> }>("/v1/nodes");
  check(list.nodes.length === 2, `expected 2 listed nodes, got ${list.nodes.length}`);
  for (const n of list.nodes) {
    check(n.reputation && n.reputation.score !== null, `${n.id} has no reputation snapshot`);
    console.log(
      `     ${n.id.padEnd(8)} ${n.membership_status.padEnd(13)} ${n.health.status.padEnd(9)} uptime ${String(n.reputation.uptime_pct).padStart(7)}%  correct ${String(n.reputation.settlement_correctness_pct ?? "--").padStart(5)}%  score ${String(n.reputation.score).padStart(6)}  stake ${n.stake ? `${BigInt(n.stake.staked_amount) / 10_000_000n} XLM` : "--"}`,
    );
  }
  const a = list.nodes.find((n) => n.id === "node-a")!;
  const b = list.nodes.find((n) => n.id === "node-b")!;
  check(a.health.last_settlement_ts || b.health.last_settlement_ts, "no node reports a last settlement");
  check(a.reputation!.uptime_pct! < 100, "node A's outages are not reflected in its uptime");
  ok("node A's uptime reflects the drills; reputation snapshots computed for both nodes");
  if (b.membership_status !== "vetted") {
    ok(`node B is ${b.membership_status} again: it was killed in drill 5 and fell more than 5 points under its 99% commitment`);
  }
  const history = await meshJson<{ buckets: unknown[]; membership_events: unknown[] }>("/v1/nodes/node-b/history?window=24h");
  const health = await meshJson<{ recent_probes: unknown[] }>("/v1/nodes/node-a/health");
  check(history.buckets.length > 0 && health.recent_probes.length > 0, "history or health endpoint returned no data");
  ok(`GET /v1/nodes/{id}/health and /history?window=24h answer (${health.recent_probes.length} probes, ${history.membership_events.length} membership events)`);
  const status = await meshJson<{ settlements_rescued_by_failover: number; settlements_reported: number }>("/v1/status");
  check(status.settlements_rescued_by_failover > 0, "no settlement was recorded as rescued by failover");
  ok(`telemetry: ${status.settlements_reported} settlements reported by nodes, ${status.settlements_rescued_by_failover} rescued by failover`);
  const board = await fetch(`${url(PORT.mesh)}/`);
  check(board.ok && (await board.text()).includes("Node Health Board"), "health board page is not served");
  ok(`health board served at ${url(PORT.mesh)}/`);

  // ------------------------------------------------------------------ summary
  const merchantAfter = await xlmBalance(keys.merchant.public);
  const payerAfter = await xlmBalance(keys.payer.public);
  const sorted = failovers.map((f) => f.ms).sort((x, y) => x - y);
  const medianFailover = sorted.length ? sorted[Math.floor((sorted.length - 1) / 2)]! : null;

  console.log("\n================================ RESULT ================================");
  console.log(`payments attempted        ${attempted}`);
  console.log(`payments dropped          ${dropped}`);
  console.log(`on-chain settlements      ${new Set(settled.map((s) => s.tx)).size} distinct transactions`);
  console.log(`merchant balance change   +${merchantAfter - merchantBefore} stroops`);
  console.log(`payer balance change      ${payerAfter - payerBefore} stroops (payer pays no network fees)`);
  for (const f of failovers) console.log(`failover (${f.drill.padEnd(15)})  ${String(f.ms).padStart(6)} ms  at ${f.stage}, of which ${f.detection} ms ruling out the dead node, answered by ${f.node}`);
  const closing = await measureLink(3);
  const healthy = Math.max(link.rpcMedianMs, closing.rpcMedianMs) <= HEALTHY_RPC_MS && localWorstMs <= LOADED_LOCAL_MS;
  console.log(`median failover time      ${medianFailover} ms   (PRD target: < 5000 ms Phase 1, < 3000 ms Phase 2)`);
  console.log(`local latency at start    worst of ten requests ${localWorstMs} ms`);
  console.log(`link at start             ${describeLink(link)}`);
  console.log(`link at end               ${describeLink(closing)}`);
  if (medianFailover !== null) {
    if (healthy) console.log(`failover vs PRD targets   Phase 1 ${medianFailover < 5_000 ? "met" : "MISSED"}, Phase 2 ${medianFailover < 3_000 ? "met" : "MISSED"}`);
    else console.log(`failover vs PRD targets   not judged: ${localWorstMs > LOADED_LOCAL_MS ? `the machine was busy (a local request took ${localWorstMs} ms)` : `an RPC round trip took over ${HEALTHY_RPC_MS} ms during this run, and a failover costs at least one`}`);
  }
  console.log("\ntransactions (https://stellar.expert/explorer/testnet/tx/<hash>)");
  for (const s of settled) console.log(`  ${s.step.padEnd(28)} ${s.tx}`);
  console.log(`\nelapsed ${Math.round((Date.now() - started) / 1000)} s`);

  check(dropped === 0, `${dropped} payments were dropped`);
  check(payerBefore - payerAfter === merchantAfter - merchantBefore, "payer paid something other than the merchant's receipts (fees were not sponsored)");
  check(medianFailover !== null, "no failover was measured");
  // On a degraded link the figure measures the link, not the system; it is reported above and not judged.
  if (healthy) check(medianFailover < 5_000, `median failover ${medianFailover} ms misses the Phase 1 target`);
  console.log("\nE2E PASSED: zero dropped payments");
}

async function shutdown(): Promise<void> {
  await Promise.all([...services.values()].map((s) => stopService(s)));
}

process.on("SIGINT", () => void shutdown().then(() => process.exit(130)));

main()
  .then(async () => {
    await shutdown();
    process.exit(0);
  })
  .catch(async (err) => {
    console.error(`\nE2E FAILED: ${(err as Error).message}`);
    console.error(`payments attempted ${attempted}, dropped ${dropped}, reached step ${stepNo}`);
    if (link) console.error(`link at start: ${describeLink(link)}`);
    console.error(`link now:      ${describeLink(await measureLink(3).catch(() => ({ rpcMs: [], rpcMedianMs: Number.POSITIVE_INFINITY, pingLossPct: null, pingAvgMs: null })))}`);
    for (const [name, svc] of services) {
      const tail = svc.output.slice(-6);
      if (tail.length > 0) console.error(`--- last output of ${name} ---\n${tail.join("\n")}`);
    }
    await shutdown();
    process.exit(1);
  });
