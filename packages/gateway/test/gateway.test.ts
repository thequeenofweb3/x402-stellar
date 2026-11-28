// SPDX-License-Identifier: Apache-2.0
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import type { PaymentPayload, PaymentRequirements } from "@relay-mesh/protocol";
import { type DisagreementEvent, RelayGateway as Gateway, type RelayGatewayOptions, stakeFactor } from "../src/index.ts";

/** Generous liveness budget by default, so a loaded CI machine does not look like a dead node. */
class RelayGateway extends Gateway {
  constructor(options: RelayGatewayOptions) {
    super({ healthTimeoutMs: 10_000, ...options });
  }
}

const requirements: PaymentRequirements = {
  scheme: "exact",
  network: "stellar:testnet",
  amount: "1000",
  asset: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  payTo: "GBHEGW3KWOY2OFH767EDALFGCUTBOEVBDQMCKU4APMDLQNBW5QV3W3KO",
  maxTimeoutSeconds: 60,
};
const payload: PaymentPayload = { x402Version: 2, accepted: requirements, payload: { transaction: "AAAA" } };
const proof = { paymentPayload: payload, paymentRequirements: requirements };
const TX = "a".repeat(64);
const SUPPORTED = { kinds: [{ x402Version: 2, scheme: "exact", network: "stellar:testnet" }], extensions: [], signers: { "stellar:testnet": ["GA"] } };

type Handler = (req: IncomingMessage, res: ServerResponse, body: string) => void;

interface Fake {
  url: string;
  hits: { verify: number; settle: number; supported: number };
  headers: Array<Record<string, string | string[] | undefined>>;
  close(): Promise<void>;
}

const open: Array<{ close(): Promise<void> }> = [];

async function fake(behavior: { verify?: Handler; settle?: Handler; supported?: Handler } = {}): Promise<Fake> {
  const hits = { verify: 0, settle: 0, supported: 0 };
  const headers: Fake["headers"] = [];
  const json = (res: ServerResponse, body: unknown, status = 200) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const server: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.url === "/supported") {
        hits.supported += 1;
        return behavior.supported ? behavior.supported(req, res, body) : json(res, SUPPORTED);
      }
      if (req.url === "/verify") {
        hits.verify += 1;
        headers.push(req.headers);
        return behavior.verify ? behavior.verify(req, res, body) : json(res, { isValid: true, payer: "GPAYER" });
      }
      if (req.url === "/settle") {
        hits.settle += 1;
        headers.push(req.headers);
        return behavior.settle ? behavior.settle(req, res, body) : json(res, { success: true, transaction: TX, network: "stellar:testnet", payer: "GPAYER" });
      }
      json(res, { error: "not found" }, 404);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const f: Fake = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    hits,
    headers,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
  open.push(f);
  return f;
}

const reply = (body: unknown, status = 200): Handler => (_req, res) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const hang: Handler = () => undefined;
const dropConnection: Handler = (req) => req.socket.destroy();

/** A URL nothing listens on. */
async function deadUrl(): Promise<string> {
  const f = await fake();
  await f.close();
  return f.url;
}

afterEach(async () => {
  await Promise.all(open.splice(0).map((s) => s.close()));
});

describe("RelayGateway failover", () => {
  it("probes the fallback while the primary's probe is still timing out", async () => {
    let fallbackProbedAt = 0;
    let primaryRuledOutAt = 0;
    const a = await fake({ supported: hang });
    const b = await fake({
      supported: (req, res) => {
        fallbackProbedAt ||= performance.now();
        reply(SUPPORTED)(req, res, "");
      },
    });
    const gw = new RelayGateway({
      nodes: [a.url, b.url],
      healthTimeoutMs: 400,
      onAttempt: (attempt) => {
        if (attempt.node === a.url && !attempt.ok) primaryRuledOutAt ||= performance.now();
      },
    });
    const res = await gw.pay(proof);
    expect(res.route.node).toBe(b.url);
    // One after the other, the fallback would only be probed once the primary had timed out.
    expect(fallbackProbedAt).toBeGreaterThan(0);
    expect(fallbackProbedAt).toBeLessThan(primaryRuledOutAt);
  });

  it("reports the time breakdown a node attaches to its answer", async () => {
    const timings = { simulateMs: 12, totalMs: 15 };
    const a = await fake({ verify: reply({ isValid: true, payer: "GPAYER", extensions: { "relay-mesh": { node: "a", timings } } }) });
    const gw = new RelayGateway({ nodes: [a.url] });
    await gw.verify(payload, requirements);
    expect(gw.lastRoute?.attempts.find((x) => x.operation === "verify")?.nodeTimings).toEqual(timings);
  });

  it("uses the primary when it is healthy", async () => {
    const a = await fake();
    const b = await fake();
    const gw = new RelayGateway({ nodes: [a.url, b.url] });
    const res = await gw.pay(proof);
    expect(res.success).toBe(true);
    expect(res.route.node).toBe(a.url);
    expect(res.route.failedOver).toBe(false);
    expect(b.hits.settle).toBe(0);
  });

  it("fails over when the primary refuses connections", async () => {
    const dead = await deadUrl();
    const b = await fake();
    const gw = new RelayGateway({ nodes: [dead, b.url] });
    const res = await gw.pay(proof);
    expect(res.success).toBe(true);
    expect(res.transaction).toBe(TX);
    expect(res.route.node).toBe(b.url);
    expect(res.route.failedOver).toBe(true);
    expect(res.route.failoverMs).toBeGreaterThanOrEqual(0);
    // A refusal is immediate: well inside the 10 s probe budget, even on a machine busy enough to take seconds over a local request.
    expect(res.route.failoverMs).toBeLessThan(9_000);
    expect(res.route.reconciled).toBe(false);
    // The fallback is told which node the request failed over from.
    expect(b.headers.at(-1)?.["x-relay-failed-over-from"]).toBe(dead);
  });

  it("fails over within the health timeout when the primary hangs", async () => {
    const a = await fake({ supported: hang, settle: hang });
    const b = await fake();
    const gw = new RelayGateway({ nodes: [a.url, b.url], healthTimeoutMs: 200 });
    const started = Date.now();
    const res = await gw.pay(proof);
    expect(res.success).toBe(true);
    expect(res.route.node).toBe(b.url);
    // Far below the 75 s settle timeout a hung node would otherwise cost.
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(a.hits.settle).toBe(0);
  });

  it("still asks a node whose liveness probe is too slow when nothing else is left", async () => {
    const slowProbe: Handler = (_req, res) => setTimeout(() => reply({ kinds: [], extensions: [], signers: {} })(_req, res, ""), 400);
    const only = await fake({ supported: slowProbe });
    const res = await new RelayGateway({ nodes: [await deadUrl(), only.url], healthTimeoutMs: 100 }).pay(proof);
    expect(res.success).toBe(true);
    expect(res.route.node).toBe(only.url);
  });

  it("puts a failed node last for the cooldown, then tries it first again", async () => {
    const a = await fake({ settle: reply({ error: "boom" }, 500) });
    const b = await fake();
    const gw = new RelayGateway({ nodes: [a.url, b.url], cooldownMs: 3_000 });
    await gw.pay(proof);
    expect(gw.rankedNodes()[0]?.url).toBe(b.url);
    // While A is being steered around, B is told which node it is covering for.
    await gw.pay(proof);
    expect(b.headers.at(-1)?.["x-relay-failed-over-from"]).toBe(a.url);
    await new Promise((r) => setTimeout(r, 3_200));
    expect(gw.rankedNodes()[0]?.url).toBe(a.url);
  });

  it("retries on a node-side settlement failure", async () => {
    const a = await fake({
      settle: reply({ success: false, errorReason: "settle_exact_stellar_transaction_submission_failed", transaction: "", network: "stellar:testnet" }),
    });
    const b = await fake();
    const res = await new RelayGateway({ nodes: [a.url, b.url] }).pay(proof);
    expect(res.success).toBe(true);
    expect(res.route.node).toBe(b.url);
  });

  it("reports failure without throwing when every node is down", async () => {
    const gw = new RelayGateway({ nodes: [await deadUrl(), await deadUrl()] });
    const res = await gw.pay(proof);
    expect(res.success).toBe(false);
    expect(res.errorReason).toBe("no_facilitator_available");
    expect(res.transaction).toBe("");
    expect(res.route.node).toBeNull();
    const verify = await gw.verify(payload, requirements);
    expect(verify.isValid).toBe(false);
  });
});

describe("RelayGateway settlement safety", () => {
  const consumed = (prior?: { transaction: string; ledger: number }) =>
    reply({
      success: false,
      errorReason: "invalid_exact_stellar_payload_simulation_failed",
      transaction: "",
      network: "stellar:testnet",
      payer: "GPAYER",
      extensions: { "relay-mesh": { authorizationConsumed: true, ...(prior ? { priorSettlement: prior } : {}) } },
    });

  it("reconciles when the primary settled but its response was lost", async () => {
    const a = await fake({ settle: dropConnection });
    const b = await fake({ settle: consumed({ transaction: TX, ledger: 123 }) });
    const res = await new RelayGateway({ nodes: [a.url, b.url] }).pay(proof);
    expect(res.success).toBe(true);
    expect(res.transaction).toBe(TX);
    expect(res.route.reconciled).toBe(true);
    expect(a.hits.settle).toBe(1);
  });

  it("does not turn a replayed proof into a success", async () => {
    // No earlier attempt of ours went silent, so a consumed authorization is a replay.
    const a = await fake({ settle: consumed({ transaction: TX, ledger: 123 }) });
    const b = await fake();
    const res = await new RelayGateway({ nodes: [a.url, b.url] }).pay(proof);
    expect(res.success).toBe(false);
    expect(res.route.reconciled).toBe(false);
    expect(b.hits.settle).toBe(0);
  });

  it("stays conservative when the settlement cannot be located", async () => {
    const a = await fake({ settle: dropConnection });
    const b = await fake({ settle: consumed() });
    const res = await new RelayGateway({ nodes: [a.url, b.url] }).pay(proof);
    expect(res.success).toBe(false);
  });

  it("asks a second node before believing a rejection, and reports the disagreement", async () => {
    const a = await fake({ verify: reply({ isValid: false, invalidReason: "invalid_exact_stellar_payload_wrong_amount" }) });
    const b = await fake();
    const seen: DisagreementEvent[] = [];
    const gw = new RelayGateway({ nodes: [a.url, b.url], onDisagreement: (e) => seen.push(e) });
    const res = await gw.verify(payload, requirements);
    expect(res.isValid).toBe(true);
    expect(seen).toEqual([
      { operation: "verify", rejectedBy: a.url, rejectionReason: "invalid_exact_stellar_payload_wrong_amount", acceptedBy: b.url },
    ]);
  });

  it("returns the rejection when the second opinion agrees", async () => {
    const rejection = reply({ isValid: false, invalidReason: "invalid_exact_stellar_payload_wrong_amount" });
    const a = await fake({ verify: rejection });
    const b = await fake({ verify: rejection });
    const c = await fake();
    const res = await new RelayGateway({ nodes: [a.url, b.url, c.url] }).verify(payload, requirements);
    expect(res.isValid).toBe(false);
    expect(c.hits.verify).toBe(0);
  });
});

describe("RelayGateway discovery", () => {
  const meshNodes = (nodes: unknown[]): Handler => reply({ nodes });

  async function mesh(handler: Handler): Promise<{ url: string; close(): Promise<void> }> {
    const server = createServer((req, res) => handler(req, res, ""));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const m = {
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      close: () =>
        new Promise<void>((r) => {
          server.closeAllConnections();
          server.close(() => r());
        }),
    };
    open.push(m);
    return m;
  }

  it("orders by reputation from the mesh and skips removed nodes", async () => {
    const [a, b, c] = [await fake(), await fake(), await fake()];
    const m = await mesh(
      meshNodes([
        { id: "a", endpoint_url: a.url, membership_status: "founding", health: { status: "ok" }, reputation: { score: 60 } },
        { id: "b", endpoint_url: b.url, membership_status: "vetted", health: { status: "ok" }, reputation: { score: 95 } },
        { id: "c", endpoint_url: c.url, membership_status: "removed", health: { status: "ok" }, reputation: { score: 99 } },
      ]),
    );
    const gw = new RelayGateway({ nodes: [a.url], meshUrl: m.url });
    expect(await gw.refresh()).toBe("mesh");
    expect(gw.rankedNodes().map((n) => n.id)).toEqual(["b", "a"]);
    const res = await gw.pay(proof);
    expect(res.route.node).toBe("b");
    expect(res.route.nodeSource).toBe("mesh");
  });

  it("routes a node the mesh reports down after the healthy ones", async () => {
    const [a, b] = [await fake(), await fake()];
    const m = await mesh(
      meshNodes([
        { id: "a", endpoint_url: a.url, health: { status: "down" }, reputation: { score: 99 } },
        { id: "b", endpoint_url: b.url, health: { status: "ok" }, reputation: { score: 50 } },
      ]),
    );
    const gw = new RelayGateway({ nodes: [], meshUrl: m.url });
    await gw.refresh();
    expect(gw.rankedNodes().map((n) => n.id)).toEqual(["b", "a"]);
  });

  it("falls back to the hardcoded list when the mesh is unreachable", async () => {
    const a = await fake();
    const gw = new RelayGateway({ nodes: [a.url], meshUrl: await deadUrl() });
    const res = await gw.pay(proof);
    expect(res.success).toBe(true);
    expect(res.route.nodeSource).toBe("last-known-good");
  });

  it("keeps the last discovered list when the mesh goes away later", async () => {
    const [a, b] = [await fake(), await fake()];
    const m = await mesh(meshNodes([{ id: "b", endpoint_url: b.url, health: { status: "ok" }, reputation: { score: 90 } }]));
    const gw = new RelayGateway({ nodes: [a.url], meshUrl: m.url, discoveryTtlMs: 1 });
    await gw.refresh();
    await m.close();
    await new Promise((r) => setTimeout(r, 5));
    expect(await gw.refresh()).toBe("last-known-good");
    expect(gw.rankedNodes().map((n) => n.url).sort()).toEqual([a.url, b.url].sort());
  });

  it("merges /supported across nodes", async () => {
    const a = await fake();
    const b = await fake({ supported: reply({ kinds: [{ x402Version: 2, scheme: "exact", network: "stellar:testnet" }], extensions: [], signers: { "stellar:testnet": ["GB"] } }) });
    const s = await new RelayGateway({ nodes: [a.url, b.url] }).getSupported();
    expect(s.kinds).toHaveLength(1);
    expect(s.signers["stellar:testnet"]?.sort()).toEqual(["GA", "GB"]);
  });
});

describe("stakeFactor", () => {
  it("is sub-linear and capped", () => {
    expect(stakeFactor(null)).toBe(1);
    expect(stakeFactor("0")).toBe(1);
    const small = stakeFactor("1000000000"); // 100 units
    const large = stakeFactor("100000000000"); // 10,000 units
    expect(small).toBeGreaterThan(1);
    expect(large).toBeGreaterThan(small);
    expect(large / small).toBeLessThan(2);
    expect(stakeFactor("1000000000000000000000")).toBe(1.5);
  });
});
