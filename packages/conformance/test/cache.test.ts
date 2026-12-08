// SPDX-License-Identifier: Apache-2.0
// XST-007b1, REVIEW-sec-007b1 B1-5 (resolution: "Deep-freeze the cached set"). Guards S1 (the case records
// are the source of every verdict): the record set the runner caches for the whole process (F9) must not be
// changeable in place, so no code path can alter a record's spec quote or expected items between runs.
//
// Observation point, as in states.test.ts F9: the records loader is wrapped (pass-through) and every set it
// returns for the default directory is captured. F9 asserts the runner keeps that one object for the
// process; this file asserts it is deeply frozen, after listCases and after a run without deps.records.
// Offline only: the run goes to an in-process honest fake through deps.fetch; the global fetch throws.
// ES modules are strict mode, so a write to a frozen object throws a TypeError here.
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CASES_DIR, type LoadedRecords } from "../src/records.ts";
import { type ConformanceOptions, listCases, runConformance } from "../src/suite.ts";
import { FakeChain, fakeBuilder, freshParties, honestFacilitator, loopbackFetch, NETWORK } from "./fakes/offline.ts";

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

/** A fresh, uncached load of the default directory (not captured, never frozen by the runner). */
const freshRecords = (): LoadedRecords => hoisted.realLoad(CASES_DIR) as LoadedRecords;
const defaultSets = (): LoadedRecords[] => [
  ...new Set(hoisted.loads.filter((l) => resolve(l.dir) === resolve(CASES_DIR)).map((l) => l.result as LoadedRecords)),
];

/** The one default record set the runner cached (F9 precondition: exactly one distinct set was loaded). */
function cachedSet(): LoadedRecords {
  const sets = defaultSets();
  expect(sets, "distinct default record sets loaded (F9: once per process)").toHaveLength(1);
  return sets[0]!;
}

/** Every object or array reachable from `root` that is not frozen, by dotted path. */
function unfrozenPaths(root: unknown, path = "set"): string[] {
  if (root === null || typeof root !== "object") return [];
  const own = Object.isFrozen(root) ? [] : [path];
  return own.concat(
    ...Object.entries(root as Record<string, unknown>).map(([k, v]) => unfrozenPaths(v, Array.isArray(root) ? `${path}[${k}]` : `${path}.${k}`)),
  );
}

type Loose = Record<string, unknown>;

/** Each attempted in-place change must throw (strict mode) and leave the set as a fresh load reads it. */
function assertWritesRejected(set: LoadedRecords): void {
  const before = structuredClone(set);
  expect(set.records.length, "the default set has records to check").toBeGreaterThan(0);

  const attempts: Array<[string, () => void]> = [
    ["set.records = []", () => void ((set as unknown as Loose).records = [])],
    ["set.records.push(...)", () => void (set.records as unknown[]).push({ id: "injected" })],
    ["set.unscored.push(...)", () => void (set.unscored as unknown[]).push({ file: "injected.yaml", errors: [] })],
  ];
  for (const [i, rec] of set.records.entries()) {
    const r = rec as unknown as Loose;
    const spec = r.spec as Loose;
    const expected = r.expected as Loose;
    attempts.push(
      [`records[${i}].status = "deprecated"`, () => void (r.status = "deprecated")],
      [`records[${i}].title = ...`, () => void (r.title = "changed in place")],
      [`records[${i}].injected = ...`, () => void (r.injected = true)],
      [`delete records[${i}].expected`, () => void delete r.expected],
      [`records[${i}].spec.quote = ...`, () => void (spec.quote = "changed in place")],
      [`records[${i}].spec.level = "MAY"`, () => void (spec.level = "MAY")],
      [`records[${i}].expected.injected = ...`, () => void (expected.injected = ["changed in place"])],
    );
    for (const [key, items] of Object.entries(expected)) {
      if (Array.isArray(items)) {
        attempts.push(
          [`records[${i}].expected.${key}.push(...)`, () => void items.push("changed in place")],
          [`records[${i}].expected.${key}.length = 0`, () => void (items.length = 0)],
        );
      }
    }
  }
  const accepted = attempts.filter(([, write]) => {
    try {
      write();
      return true;
    } catch (e) {
      expect(e, "a write to a frozen object throws a TypeError in strict mode").toBeInstanceOf(TypeError);
      return false;
    }
  });
  expect(accepted.map(([what]) => what), "in-place writes the cached record set accepted").toEqual([]);
  expect(set, "the cached set is unchanged after the attempted writes").toEqual(before);
  expect(set, "the cached set reads the same as a fresh load of the records").toEqual(freshRecords());
}

let globalFetch: ReturnType<typeof vi.fn>;
beforeEach(() => {
  globalFetch = vi.fn(async () => {
    throw new TypeError("global fetch called: this test is offline and passes every request through deps.fetch");
  });
  vi.stubGlobal("fetch", globalFetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("REVIEW-sec-007b1 B1-5: the cached default record set is deeply frozen", () => {
  it("after two listCases calls: the set, its arrays, every record and its nested spec/expected are frozen and reject writes", () => {
    expect(listCases("x402").length).toBeGreaterThan(0);
    expect(listCases("mesh").length).toBeGreaterThan(0);
    const set = cachedSet();
    expect(unfrozenPaths(set), "objects in the cached record set that are not frozen").toEqual([]);
    for (const rec of set.records) {
      const r = rec as unknown as Loose;
      expect(Object.isFrozen(r), `${String(r.id)}: record frozen`).toBe(true);
      expect(Object.isFrozen(r.spec), `${String(r.id)}: spec frozen`).toBe(true);
      expect(Object.isFrozen(r.expected), `${String(r.id)}: expected frozen`).toBe(true);
    }
    assertWritesRejected(set);
  });

  it("a run without deps.records uses that same set, and it is still deeply frozen afterwards", async () => {
    listCases("mesh");
    const parties = freshParties();
    const chain = new FakeChain();
    const builder = fakeBuilder(chain);
    const net = loopbackFetch(honestFacilitator(chain, parties).handle);
    const opts: ConformanceOptions = {
      target: "http://127.0.0.1:4402",
      profile: "x402",
      payer: parties.payer,
      payTo: parties.payTo,
      asset: parties.asset,
      amount: parties.amount,
      network: NETWORK,
      // Closed loopback ports: a runner that ignored deps could still reach only this machine.
      rpcUrl: "http://127.0.0.1:9/rpc",
      horizonUrl: "http://127.0.0.1:9/horizon",
      maxTimeoutSeconds: 60,
      requestTimeoutMs: 5_000,
    };
    const report = await runConformance(opts, { fetch: net.fetch, rpc: chain.rpc(), build: builder.build });
    expect(report.cases.length, "the run used the default records").toBeGreaterThan(0);
    expect(globalFetch, "global fetch must never be called when deps are given").not.toHaveBeenCalled();
    expect(net.offLoopback, "deps.fetch asked for a non-loopback host").toEqual([]);

    const set = cachedSet();
    expect(unfrozenPaths(set), "objects in the cached record set that are not frozen after a run").toEqual([]);
    assertWritesRejected(set);
  });
});
