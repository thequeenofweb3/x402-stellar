// SPDX-License-Identifier: Apache-2.0
// XST-007b1 (structural, no verdict change). Contract: work/XST-007/CONTRACT.md 007b row and items 17-21;
// plan: work/XST-007/SPEC-007b-notes.md section 6 "007b1". Rules guarded: S3/S6 groundwork (states come in
// 007b2), S2 (offline fakes, no network), F9 (REVIEW-sec: records loaded once per process).
//
// Everything runs offline: the target is an in-process honest fake reached only through deps.fetch, the chain
// is a fake behind deps.rpc, payments come from an offline deps.build, and the global fetch is stubbed to throw.
// Every request any fake sees must go to a loopback host.
import { resolve } from "node:path";
import type { rpc } from "@stellar/stellar-sdk";
import type { BuildExactPaymentOptions, BuiltExactPayment } from "@relay-mesh/stellar";
import { decodeExactTransaction } from "@relay-mesh/stellar";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CASES_DIR, type LoadedRecords } from "../src/records.ts";
import { type ConformanceOptions, type ConformanceReport, listCases, runConformance } from "../src/suite.ts";
import { FakeChain, fakeBuilder, freshParties, honestFacilitator, isLoopback, loopbackFetch, NETWORK, PASSPHRASE } from "./fakes/offline.ts";

// F9 observation point: every call of the records loader, with what it returned. The wrapper passes
// through to the real loader, so behaviour is unchanged; the test's own loads use the real loader directly.
const hoisted = vi.hoisted(() => ({
  realLoad: undefined as unknown as (dir: string, opts?: { root?: string }) => unknown,
  loads: [] as Array<{ dir: string; result: unknown }>,
}));
vi.mock("../src/records.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/records.ts")>();
  hoisted.realLoad = actual.loadRecords;
  return {
    ...actual,
    loadRecords: (dir: string, opts?: { root?: string }) => {
      const result = actual.loadRecords(dir, opts);
      hoisted.loads.push({ dir, result });
      return result;
    },
  };
});

const realRecords = (): LoadedRecords => hoisted.realLoad(CASES_DIR) as LoadedRecords;
const defaultSetLoads = () => hoisted.loads.filter((l) => resolve(l.dir) === resolve(CASES_DIR)).map((l) => l.result);

/** Field names proposed in SPEC-007b-notes.md section 6 (007b1). */
interface RunnerDeps {
  fetch: typeof fetch;
  rpc: rpc.Server;
  records?: LoadedRecords;
  build?: (o: BuildExactPaymentOptions) => Promise<BuiltExactPayment>;
}

// Closed loopback ports: if the runner ignored deps and built its own RPC or Horizon client, it could
// still only reach this machine, never a public endpoint.
const CLOSED_LOOPBACK_RPC = "http://127.0.0.1:9/rpc";
const CLOSED_LOOPBACK_HORIZON = "http://127.0.0.1:9/horizon";
const TARGET = "http://127.0.0.1:4402";

let globalFetch: ReturnType<typeof vi.fn>;
let globalFetchUrls: string[];
beforeEach(() => {
  globalFetchUrls = [];
  globalFetch = vi.fn(async (input: string | URL | Request) => {
    globalFetchUrls.push(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    throw new TypeError("global fetch called: 007b1 requires every request to go through deps.fetch");
  });
  vi.stubGlobal("fetch", globalFetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

/** `records: null` leaves deps.records out, so the runner uses its default record set. */
function harness(over: Partial<ConformanceOptions> = {}, records: LoadedRecords | null = realRecords()) {
  const parties = freshParties();
  const chain = new FakeChain();
  const builder = fakeBuilder(chain);
  const target = honestFacilitator(chain, parties);
  const net = loopbackFetch(target.handle);
  const opts: ConformanceOptions = {
    target: TARGET,
    profile: "x402",
    payer: parties.payer,
    payTo: parties.payTo,
    asset: parties.asset,
    amount: parties.amount,
    network: NETWORK,
    rpcUrl: CLOSED_LOOPBACK_RPC,
    horizonUrl: CLOSED_LOOPBACK_HORIZON,
    maxTimeoutSeconds: 60,
    requestTimeoutMs: 5_000,
    ...over,
  };
  const deps: RunnerDeps = { fetch: net.fetch, rpc: chain.rpc(), build: builder.build, ...(records ? { records } : {}) };
  return { parties, chain, builder, target, net, opts, deps };
}

type Harness = ReturnType<typeof harness>;

async function run(h: Harness): Promise<ConformanceReport> {
  const report = await runConformance(h.opts, h.deps);
  assertOffline(h);
  return report;
}

/** No request left this machine and the global fetch was never used. */
function assertOffline(h: Harness): void {
  expect(globalFetch, "global fetch must never be called when deps are given").not.toHaveBeenCalled();
  expect(globalFetchUrls.filter((u) => !isLoopback(u)), "requests to non-loopback hosts").toEqual([]);
  expect(h.net.offLoopback, "deps.fetch asked for a non-loopback host").toEqual([]);
  expect(h.net.requests.every((r) => isLoopback(r.url))).toBe(true);
}

const statusById = (r: ConformanceReport) => Object.fromEntries(r.cases.map((c) => [c.id, c.status]));
const x402Ids = (l: LoadedRecords) => l.records.filter((r) => r.profile !== "mesh").map((r) => r.id).sort();
const allIds = (l: LoadedRecords) => l.records.map((r) => r.id).sort();

// Legacy status each row has under the 1.0.0-era checks in packages/conformance/src/suite.ts (HEAD), for the
// honest fake of ./fakes/offline.ts. Derived by reading the checks (line numbers as in SPEC-007b-notes.md
// sections 2-3), not by running them. The honest fake answers 200 with the x402 v2 shapes (spec 5.3.2, 5.4.2,
// 7.3), names the payer, sponsors fees from its own advertised signer, and rejects every probe with a
// non-empty reason; a reason that differs from the reference list is a Note, which keeps "pass".
const LEGACY_X402_HONEST: Record<string, "pass" | "fail" | "skip"> = {
  "supported.shape": "pass", // 246 200; 247-248 parses; 249-252 v2 exact kind on stellar:testnet; 253 areFeesSponsored true; 254-257 signer under "stellar:*"; 259 extensions [] is an array
  "verify.accepts-valid": "pass", // VO 197-201: 200, parses, isValid true, payer == signing account
  "verify.is-read-only": "pass", // VO twice; 280-281 nonce not consumed on the fake chain after /verify
  "verify.rejects.x402-version": "pass", // ER 181-192: <500, parses, isValid false, non-empty invalidReason
  "verify.rejects.scheme": "pass", // ER
  "verify.rejects.network-mismatch": "pass", // ER
  "verify.rejects.malformed-transaction": "pass", // ER
  "verify.rejects.multiple-operations": "pass", // ER
  "verify.rejects.wrong-function": "pass", // ER
  "verify.rejects.wrong-asset": "pass", // ER
  "verify.rejects.wrong-recipient": "pass", // ER
  "verify.rejects.wrong-amount": "pass", // ER
  "verify.rejects.unsigned-authorization": "pass", // ER
  "verify.rejects.forged-signature": "pass", // ER
  "verify.rejects.tampered-arguments": "pass", // ER
  "verify.rejects.expiration-too-far": "pass", // ER (latest + 5000 > latest + ceil(60 / 5))
  "verify.rejects.sub-invocations": "pass", // ER
  "verify.rejects.facilitator-as-source": "pass", // signer listed (496-497 no Skip), then ER
  "settle.rejects-invalid": "pass", // 511 <500; 512-513 parses; 514 success false; 515 transaction ""; 516 errorReason non-empty
  "settle.settles-valid": "pass", // 528 200; 529-531 parses, success; 532 network; 533 payer; SC 206-228 lower-case hex, SUCCESS, payer not source, nonce consumed; signer advertised so no Note
  "settle.rejects-replay": "pass", // depends met; 549 <500; 550-552 parses, success false (nonce already consumed)
  "verify.rejects-settled": "pass", // depends met; ER (nonce consumed: rejected)
};

// The same fake has no /x402/v1 routes: it answers 404 { "error": "not found" } there.
const LEGACY_MESH_ROWS_ON_X402_ONLY_FAKE: Record<string, "pass" | "fail" | "skip"> = {
  "mesh.health.shape": "fail", // 575 status must be 200 or 503; it is 404
  "mesh.verify.issues-ref": "fail", // 588 status must be 200; it is 404
  "mesh.verify.rejects-invalid": "fail", // 604 404 < 500 holds; 605-606 body lacks "verified": not a mesh verify response
  "mesh.settle.unknown-ref": "fail", // 619 404 < 500 holds; 620-621 body lacks "soroban_tx_hash"/"status": not a mesh settle response
  "mesh.settle.confirms": "fail", // 634 meshVerifyResponseSchema.parse throws on the 404 body; not Skip/Note, so fail (857-865)
  "mesh.settle.ref-single-use": "skip", // 655 meshUsedRef never set: Skip
  "mesh.health.last-settlement": "skip", // 670 meshSettledAt never set: Skip
};

// x402 cases with movesFunds: true (524, 544, 560); with settle === false they are skipped (850-853).
const MOVES_FUNDS_X402 = ["settle.settles-valid", "settle.rejects-replay", "verify.rejects-settled"];

describe("007b1 runConformance(opts, deps): injected fetch, RPC, records and build", () => {
  it("a run with deps returns a report, and the global fetch stub is never called", async () => {
    const h = harness();
    const report = await run(h);
    expect(report.cases.map((c) => c.id).sort()).toEqual(x402Ids(realRecords()));
    expect(h.net.requests.length, "the fake target received the run's requests through deps.fetch").toBeGreaterThan(0);
    expect(h.net.requests[0]).toMatchObject({ method: "GET", path: "/supported" });
  });

  it("every RPC read goes to deps.rpc: health samples, nonce reads and the settled transaction", async () => {
    const h = harness();
    const report = await run(h);
    // SPEC 2.7: three getLatestLedger samples before the target (suite.ts 750-754 today).
    expect(h.chain.calls.filter((c) => c === "getLatestLedger").length).toBeGreaterThanOrEqual(3);
    expect(h.chain.calls).toContain("getLedgerEntries");
    expect(h.chain.calls).toContain("getTransaction");
    // The one settlement the honest fake made is the one the report records.
    expect(h.chain.settledHashes).toHaveLength(1);
    expect(report.transactions).toEqual(h.chain.settledHashes);
  });

  it("every payment the run sends comes from deps.build (no buildExactPayment, no Horizon estimate)", async () => {
    const h = harness();
    await run(h);
    expect(h.builder.calls).toBeGreaterThan(0);
    const sentNonces: bigint[] = [];
    for (const r of h.net.requests) {
      const tx = (r.body as { paymentPayload?: { payload?: { transaction?: unknown } } } | undefined)?.paymentPayload?.payload?.transaction;
      if (typeof tx !== "string") continue;
      let nonce: bigint | undefined;
      try {
        nonce = decodeExactTransaction(tx, PASSPHRASE).auth[0]?.nonce;
      } catch {
        continue; // the malformed-transaction probe
      }
      if (nonce !== undefined) sentNonces.push(nonce);
    }
    expect(sentNonces.length).toBeGreaterThan(0);
    expect(sentNonces.filter((n) => !h.builder.nonces.has(n)), "payments not built by deps.build").toEqual([]);
  });

  it("deps.records replaces the records on disk: a coded case missing from deps.records is unscored and not sent", async () => {
    const loaded = realRecords();
    const dropped = "verify.rejects.scheme";
    expect(loaded.records.map((r) => r.id)).toContain(dropped);
    const h = harness({}, { records: loaded.records.filter((r) => r.id !== dropped), unscored: loaded.unscored });
    const report = await run(h);
    // SPEC 1.8: a coded case with no record keeps its row, unscored; legacy view "skip".
    const row = report.cases.find((c) => c.id === dropped);
    expect(row?.status).toBe("skip");
    // Its probe (scheme "upto" in paymentRequirements) was never sent.
    const schemes = h.net.requests.map((r) => (r.body as { paymentRequirements?: { scheme?: unknown } } | undefined)?.paymentRequirements?.scheme);
    expect(schemes.filter((s) => s !== undefined && s !== "exact")).toEqual([]);
  });
});

describe("007b1 no verdict change: legacy status per row against a fixed honest fake", () => {
  it("records precondition: the 29 records load scored and active (expected values below assume it)", () => {
    const loaded = realRecords();
    expect(loaded.unscored).toEqual([]);
    expect(loaded.records).toHaveLength(29);
    expect(loaded.records.every((r) => r.status === "active")).toBe(true);
    expect(Object.keys(LEGACY_X402_HONEST).sort()).toEqual(x402Ids(loaded));
    expect([...Object.keys(LEGACY_X402_HONEST), ...Object.keys(LEGACY_MESH_ROWS_ON_X402_ONLY_FAKE)].sort()).toEqual(allIds(loaded));
  });

  it("--profile x402, settle on: every row keeps its 1.0.0-era legacy status", async () => {
    const report = await run(harness({ profile: "x402" }));
    expect(statusById(report)).toEqual(LEGACY_X402_HONEST);
    expect(report.counts).toEqual({ pass: 22, fail: 0, skip: 0 });
    expect(report.passed).toBe(true);
  });

  it("--profile x402, settle: false: the three fund-moving rows are skip, the rest keep their status", async () => {
    const h = harness({ profile: "x402", settle: false });
    const report = await run(h);
    const expected = { ...LEGACY_X402_HONEST };
    for (const id of MOVES_FUNDS_X402) expected[id] = "skip";
    expect(statusById(report)).toEqual(expected);
    expect(report.counts).toEqual({ pass: 19, fail: 0, skip: 3 });
    expect(report.passed).toBe(false);
    expect(h.chain.settledHashes).toEqual([]);
  });

  it("--profile mesh against the x402-only fake: x402 rows pass, mesh rows keep their fail/skip", async () => {
    const report = await run(harness({ profile: "mesh" }));
    expect(statusById(report)).toEqual({ ...LEGACY_X402_HONEST, ...LEGACY_MESH_ROWS_ON_X402_ONLY_FAKE });
    expect(report.counts).toEqual({ pass: 22, fail: 5, skip: 2 });
    expect(report.passed).toBe(false);
  });
});

describe("007b1 F9: records from the default directory are loaded once per process", () => {
  it("two listCases calls and one run without deps.records use the same record set object", async () => {
    const a = listCases("x402");
    const b = listCases("mesh");
    expect(a.length).toBeGreaterThan(0);
    expect(b.length).toBeGreaterThan(a.length);
    const afterList = defaultSetLoads();
    expect(afterList.length, "listCases read the default records").toBeGreaterThan(0);
    expect(new Set(afterList).size, "distinct default record sets after two listCases calls").toBe(1);

    const h = harness({ profile: "x402" }, null);
    const report = await run(h);
    expect(report.cases).toHaveLength(22);
    expect(new Set(defaultSetLoads()).size, "distinct default record sets after two listCases calls and one run").toBe(1);
  });
});
