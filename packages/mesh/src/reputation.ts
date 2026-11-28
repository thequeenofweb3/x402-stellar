// SPDX-License-Identifier: Apache-2.0
import type { Db, ReputationWindow } from "@relay-mesh/store";

export const WINDOWS: Record<ReputationWindow, number> = {
  "24h": 24 * 3_600_000,
  "7d": 7 * 24 * 3_600_000,
  "30d": 30 * 24 * 3_600_000,
};

export interface ReputationInput {
  /** Health probes inside the window. `healthy` is reachable and not self-reported down. */
  probes: Array<{ healthy: boolean; latency_ms: number | null }>;
  /** Independent canary observations. */
  canaries: Array<{ correct: boolean }>;
  /** Node-side settlement failures the node itself reported through telemetry. */
  selfReportedFailures: number;
}

export interface Reputation {
  uptime_pct: number | null;
  settlement_correctness_pct: number | null;
  median_latency_ms: number | null;
  /** 0-100, or null when there are no probes in the window. */
  score: number | null;
  sample_count: number;
}

const LATENCY_FULL_MARKS_MS = 250;
const LATENCY_ZERO_MARKS_MS = 3_000;

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

function latencyFactor(ms: number | null): number {
  if (ms === null) return 0;
  if (ms <= LATENCY_FULL_MARKS_MS) return 1;
  if (ms >= LATENCY_ZERO_MARKS_MS) return 0;
  return 1 - (ms - LATENCY_FULL_MARKS_MS) / (LATENCY_ZERO_MARKS_MS - LATENCY_FULL_MARKS_MS);
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Reputation over one window.
 *
 *   uptime       share of health probes that found the node up
 *   correctness  share of correctness observations the node got right.
 *                Canary checks are run by the mesh and count both ways.
 *                Telemetry is self-reported, so it can only count against a
 *                node: a node cannot raise its score by reporting successes.
 *   latency      median health-probe latency of successful probes
 *
 *   score = 100 * (0.5 uptime + 0.3 correctness + 0.2 latency factor)
 *
 * With no correctness observations yet the 0.3 is split between the other two
 * terms in proportion, so a new node is neither rewarded nor punished for it.
 */
export function computeReputation(input: ReputationInput): Reputation {
  const total = input.probes.length;
  if (total === 0) {
    return { uptime_pct: null, settlement_correctness_pct: null, median_latency_ms: null, score: null, sample_count: 0 };
  }
  const up = input.probes.filter((p) => p.healthy);
  const uptime = up.length / total;
  const medianLatency = median(up.map((p) => p.latency_ms).filter((l): l is number => l !== null));

  const right = input.canaries.filter((c) => c.correct).length;
  const wrong = input.canaries.length - right + input.selfReportedFailures;
  const correctness = right + wrong > 0 ? right / (right + wrong) : null;

  const lf = latencyFactor(medianLatency);
  const score =
    correctness === null
      ? 100 * ((0.5 / 0.7) * uptime + (0.2 / 0.7) * lf)
      : 100 * (0.5 * uptime + 0.3 * correctness + 0.2 * lf);

  return {
    uptime_pct: round(uptime * 100),
    settlement_correctness_pct: correctness === null ? null : round(correctness * 100),
    median_latency_ms: medianLatency,
    score: round(score),
    sample_count: total,
  };
}

/** Settlement failures that are the node's doing rather than the payer's. */
const NODE_SIDE_REASONS = [
  "settle_exact_stellar_transaction_submission_failed",
  "settle_exact_stellar_transaction_signing_failed",
  "settle_exact_stellar_signer_selection_failed",
  "unexpected_settle_error",
  "unexpected_verify_error",
];

export async function reputationFor(db: Db, nodeId: string, window: ReputationWindow, now = new Date()): Promise<Reputation> {
  const since = new Date(now.getTime() - WINDOWS[window]);
  const probes = await db.query<{ reachable: boolean; reported_status: string | null; latency_ms: number | null }>(
    `SELECT reachable, reported_status, latency_ms FROM node_health_probe WHERE node_id = $1 AND probed_at >= $2`,
    [nodeId, since],
  );
  const canaries = await db.query<{ correct: boolean }>(
    `SELECT correct FROM node_canary_check WHERE node_id = $1 AND checked_at >= $2`,
    [nodeId, since],
  );
  const failures = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM request_log
      WHERE node_id = $1 AND created_at >= $2 AND failure_reason = ANY($3::text[])`,
    [nodeId, since, NODE_SIDE_REASONS],
  );
  return computeReputation({
    probes: probes.rows.map((p) => ({ healthy: p.reachable && p.reported_status !== "down", latency_ms: p.latency_ms })),
    canaries: canaries.rows,
    selfReportedFailures: failures.rows[0]?.n ?? 0,
  });
}

/** Writes one snapshot per node and window, and drops snapshots older than 35 days. */
export async function writeSnapshots(db: Db, nodeIds: string[], now = new Date()): Promise<void> {
  for (const nodeId of nodeIds) {
    for (const window of Object.keys(WINDOWS) as ReputationWindow[]) {
      const r = await reputationFor(db, nodeId, window, now);
      await db.query(
        `INSERT INTO node_reputation_snapshot
           (node_id, "window", uptime_pct, settlement_correctness_pct, median_latency_ms, score, sample_count, computed_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [nodeId, window, r.uptime_pct, r.settlement_correctness_pct, r.median_latency_ms, r.score, r.sample_count, now],
      );
    }
  }
  await db.query(`DELETE FROM node_reputation_snapshot WHERE computed_at < $1`, [new Date(now.getTime() - 35 * 24 * 3_600_000)]);
}
