// SPDX-License-Identifier: Apache-2.0
// XST-007b1, REVIEW-sec-007b1 B1-1 and REVIEW-spec-007b1 F1 (resolution: `build` required whenever `deps` is
// given). Guards S2 (offline runs reach nothing outside the injected deps): with `deps` given but no
// `deps.build`, the default builder would read Horizon through the global `fetch`. The runner must refuse
// such a call before any RPC read or target request.
//
// Written after the code (the fix landed first; this test pins it). Why it fails without the check: the run
// starts with three getLatestLedger reads on deps.rpc, then GET /supported through deps.fetch, and the
// default buildExactPayment estimates ledger time from Horizon through the global `fetch`. Each of the three
// counters below would then be non-zero.
//
// Offline only: the global fetch is stubbed to throw and record, RPC and Horizon URLs point at a closed
// loopback port, and the target is an in-process honest fake reached only through deps.fetch.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ConformanceOptions, runConformance } from "../src/suite.ts";
import { FakeChain, freshParties, honestFacilitator, loopbackFetch, NETWORK } from "./fakes/offline.ts";

const CLOSED_LOOPBACK_RPC = "http://127.0.0.1:9/rpc";
const CLOSED_LOOPBACK_HORIZON = "http://127.0.0.1:9/horizon";
const TARGET = "http://127.0.0.1:4402";

let globalFetch: ReturnType<typeof vi.fn>;
let globalFetchUrls: string[];
beforeEach(() => {
  globalFetchUrls = [];
  globalFetch = vi.fn(async (input: string | URL | Request) => {
    globalFetchUrls.push(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    throw new TypeError("global fetch called: deps were given, so no request may use the global fetch");
  });
  vi.stubGlobal("fetch", globalFetch);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("runConformance with deps but no deps.build (B1-1, F1)", () => {
  it("rejects before any RPC read, target request or global fetch", async () => {
    const parties = freshParties();
    const chain = new FakeChain();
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
    };
    const deps = { fetch: net.fetch, rpc: chain.rpc() };

    // The cause is identified only by naming the missing dependency, not by the full message.
    await expect(runConformance(opts, deps)).rejects.toThrow(/build/);

    expect(globalFetch, "global fetch must never be called when deps are given").not.toHaveBeenCalled();
    expect(globalFetchUrls).toEqual([]);
    expect(net.requests, "requests deps.fetch saw").toEqual([]);
    expect(net.offLoopback).toEqual([]);
    expect(chain.calls, "calls deps.rpc saw").toEqual([]);
  });
});
