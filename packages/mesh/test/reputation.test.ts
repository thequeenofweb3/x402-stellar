// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from "vitest";
import { checkEndpointUrl, slugify } from "../src/membership.ts";
import { computeReputation, median } from "../src/reputation.ts";

const probes = (up: number, down: number, latency = 100) => [
  ...Array.from({ length: up }, () => ({ healthy: true, latency_ms: latency })),
  ...Array.from({ length: down }, () => ({ healthy: false, latency_ms: null })),
];

describe("computeReputation", () => {
  it("has no score without probes", () => {
    expect(computeReputation({ probes: [], canaries: [], selfReportedFailures: 0 }).score).toBeNull();
  });

  it("gives a fast, always-up, always-correct node full marks", () => {
    const r = computeReputation({ probes: probes(100, 0), canaries: [{ correct: true }, { correct: true }], selfReportedFailures: 0 });
    expect(r).toMatchObject({ uptime_pct: 100, settlement_correctness_pct: 100, median_latency_ms: 100, score: 100, sample_count: 100 });
  });

  it("does not punish a node for having no correctness data yet", () => {
    expect(computeReputation({ probes: probes(10, 0), canaries: [], selfReportedFailures: 0 }).score).toBe(100);
  });

  it("drops with downtime", () => {
    const r = computeReputation({ probes: probes(90, 10), canaries: [{ correct: true }], selfReportedFailures: 0 });
    expect(r.uptime_pct).toBe(90);
    expect(r.score).toBe(95);
  });

  it("drops with wrong answers, and with self-reported failures", () => {
    const wrong = computeReputation({ probes: probes(10, 0), canaries: [{ correct: true }, { correct: false }], selfReportedFailures: 0 });
    expect(wrong.settlement_correctness_pct).toBe(50);
    expect(wrong.score).toBe(85);
    const reported = computeReputation({ probes: probes(10, 0), canaries: [{ correct: true }], selfReportedFailures: 1 });
    expect(reported.settlement_correctness_pct).toBe(50);
  });

  it("scores latency between 250 ms and 3 s linearly", () => {
    const slow = computeReputation({ probes: probes(10, 0, 3_000), canaries: [{ correct: true }], selfReportedFailures: 0 });
    expect(slow.score).toBe(80);
    const mid = computeReputation({ probes: probes(10, 0, 1_625), canaries: [{ correct: true }], selfReportedFailures: 0 });
    expect(mid.score).toBe(90);
  });

  it("computes medians", () => {
    expect(median([])).toBeNull();
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 2])).toBe(3);
  });
});

describe("checkEndpointUrl", () => {
  it("accepts public https endpoints and normalizes them", () => {
    expect(checkEndpointUrl("https://facilitator.example.org/", false)).toEqual({ ok: true, url: "https://facilitator.example.org" });
    expect(checkEndpointUrl("https://relayer.example.org/api/v1/plugins/x402/call/", false)).toEqual({
      ok: true,
      url: "https://relayer.example.org/api/v1/plugins/x402/call",
    });
  });

  it("refuses private, loopback and non-http targets unless explicitly allowed", () => {
    for (const bad of [
      "http://facilitator.example.org",
      "https://localhost:4101",
      "https://127.0.0.1",
      "https://10.1.2.3",
      "https://192.168.1.10",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]:8080",
      "https://node.internal",
      "ftp://example.org",
      "https://user:pw@example.org",
      "not a url",
    ]) {
      expect(checkEndpointUrl(bad, false).ok, bad).toBe(false);
    }
    expect(checkEndpointUrl("http://127.0.0.1:4101", true)).toEqual({ ok: true, url: "http://127.0.0.1:4101" });
  });

  it("slugifies operator names", () => {
    expect(slugify("Operator B, Inc.")).toBe("operator-b-inc");
    expect(slugify("***")).toBe("node");
  });
});
