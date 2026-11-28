// SPDX-License-Identifier: Apache-2.0
import { type Keypair } from "@stellar/stellar-sdk";
import {
  meshHealthResponseSchema,
  type PaymentPayload,
  type PaymentRequirements,
  supportedResponseSchema,
  trimTrailingSlash,
  verifyResponseSchema,
} from "@relay-mesh/protocol";
import { buildExactPayment, type NetworkConfig } from "@relay-mesh/stellar";
import type { Db, NodeRow } from "@relay-mesh/store";

export interface ProbeResult {
  reachable: boolean;
  latency_ms: number | null;
  last_settlement_ts: string | null;
  failure_type: string | null;
  reported_status: string | null;
}

function classify(err: unknown): string {
  const e = err as { name?: string; cause?: { code?: string } };
  if (e.name === "TimeoutError" || e.name === "AbortError") return "timeout";
  const code = e.cause?.code;
  if (code === "ECONNREFUSED") return "connection_refused";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "dns";
  if (code === "ECONNRESET" || code === "UND_ERR_SOCKET") return "connection_reset";
  return "network_error";
}

/**
 * One health probe. Relay Mesh nodes answer `/x402/v1/health`. A facilitator
 * that only implements the standard x402 API (for example OpenZeppelin's
 * relayer plugin) is probed through `/supported` instead: it can be listed and
 * routed to, it just cannot report a last settlement time.
 */
export async function probeNode(endpointUrl: string, timeoutMs: number, fetchImpl: typeof fetch = fetch): Promise<ProbeResult> {
  const base = trimTrailingSlash(endpointUrl);
  const started = Date.now();
  const fail = (failure_type: string, reported_status: string | null = null): ProbeResult => ({
    reachable: false,
    latency_ms: null,
    last_settlement_ts: null,
    failure_type,
    reported_status,
  });
  try {
    const res = await fetchImpl(`${base}/x402/v1/health`, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: "application/json" },
    });
    const latency = Date.now() - started;
    if (res.status === 404 || res.status === 405) {
      const sup = await fetchImpl(`${base}/supported`, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { accept: "application/json" },
      });
      if (!sup.ok) return fail(`http_${sup.status}`);
      if (!supportedResponseSchema.safeParse(await sup.json().catch(() => null)).success) return fail("invalid_response");
      return { reachable: true, latency_ms: Date.now() - started, last_settlement_ts: null, failure_type: null, reported_status: null };
    }
    const parsed = meshHealthResponseSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) return fail(res.ok ? "invalid_response" : `http_${res.status}`);
    if (parsed.data.status === "down") return { ...fail("reported_down", "down"), last_settlement_ts: parsed.data.last_settlement_ts };
    return {
      reachable: true,
      latency_ms: latency,
      last_settlement_ts: parsed.data.last_settlement_ts,
      failure_type: null,
      reported_status: parsed.data.status,
    };
  } catch (err) {
    return fail(classify(err));
  }
}

export async function recordProbe(db: Db, nodeId: string, r: ProbeResult, at = new Date()): Promise<void> {
  await db.query(
    `INSERT INTO node_health_probe (node_id, probed_at, reachable, latency_ms, last_settlement_ts, failure_type, reported_status)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [nodeId, at, r.reachable, r.latency_ms, r.last_settlement_ts, r.failure_type, r.reported_status],
  );
}

export interface Canary {
  payload: PaymentPayload;
  requirements: PaymentRequirements;
  /** When building began; the authorization's lifetime is counted from about here. */
  startedAt: number;
}

const CANARY_LIFETIME_SECONDS = 120;

/**
 * Builds one signed payment used to check verification correctness. `/verify`
 * is read-only, so the same canary is shown to every node and costs nothing:
 * it is never settled and simply expires.
 */
export async function buildCanary(payer: Keypair, payTo: string, asset: string, network: NetworkConfig): Promise<Canary> {
  const requirements: PaymentRequirements = {
    scheme: "exact",
    network: network.network,
    amount: "1",
    asset,
    payTo,
    maxTimeoutSeconds: CANARY_LIFETIME_SECONDS,
    extra: { areFeesSponsored: true },
  };
  const startedAt = Date.now();
  const built = await buildExactPayment({ requirements, payer, network });
  return { payload: built.paymentPayload, requirements, startedAt };
}

export interface CanaryCheck {
  kind: "verify_accepts_valid" | "verify_rejects_overcharge";
  correct: boolean;
  detail: string | null;
}

/**
 * Two questions with known answers: a valid payment must verify, and the same
 * payment presented against a higher price must not. A node that gets either
 * wrong is verifying incorrectly.
 */
export async function runCanary(endpointUrl: string, canary: Canary, timeoutMs: number, fetchImpl: typeof fetch = fetch): Promise<CanaryCheck[]> {
  const base = trimTrailingSlash(endpointUrl);
  const ask = async (requirements: PaymentRequirements): Promise<boolean | string> => {
    try {
      const res = await fetchImpl(`${base}/verify`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          x402Version: canary.payload.x402Version,
          paymentPayload: { ...canary.payload, accepted: requirements },
          paymentRequirements: requirements,
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const parsed = verifyResponseSchema.safeParse(await res.json().catch(() => null));
      return parsed.success ? parsed.data.isValid : `unparseable response (HTTP ${res.status})`;
    } catch (err) {
      return classify(err);
    }
  };
  const out: CanaryCheck[] = [];
  const valid = await ask(canary.requirements);
  // A canary that took most of its lifetime to build and deliver (slow RPC)
  // may have expired on the way. A rejection then proves nothing about the node.
  const aged = Date.now() - canary.startedAt > CANARY_LIFETIME_SECONDS * 600;
  // An unreachable node is an uptime matter, not a correctness one.
  if (typeof valid === "boolean" && (valid || !aged)) {
    out.push({ kind: "verify_accepts_valid", correct: valid, detail: valid ? null : "rejected a valid payment" });
  }
  const overcharge = await ask({ ...canary.requirements, amount: "2" });
  if (typeof overcharge === "boolean") {
    out.push({
      kind: "verify_rejects_overcharge",
      correct: !overcharge,
      detail: overcharge ? "accepted a payment for less than the price" : null,
    });
  }
  return out;
}

export async function recordCanary(db: Db, nodeId: string, checks: CanaryCheck[], at = new Date()): Promise<void> {
  for (const c of checks) {
    await db.query(`INSERT INTO node_canary_check (node_id, checked_at, kind, correct, detail) VALUES ($1,$2,$3,$4,$5)`, [
      nodeId,
      at,
      c.kind,
      c.correct,
      c.detail,
    ]);
  }
}

export async function activeNodes(db: Db): Promise<NodeRow[]> {
  return (await db.query<NodeRow>(`SELECT * FROM node WHERE membership_status <> 'removed' ORDER BY onboarded_at, id`)).rows;
}
