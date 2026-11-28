// SPDX-License-Identifier: Apache-2.0
import { isIP } from "node:net";
import type { Db, MembershipStatus, NodeRow } from "@relay-mesh/store";
import type { MeshConfig } from "./config.ts";
import { reputationFor } from "./reputation.ts";

/**
 * Phase 2 membership process.
 *
 *   application ──conformance pass──▶ probationary ──observation──▶ vetted
 *                                          ▲                          │
 *                                          └──── uptime shortfall ────┘
 *   any ──admin decision──▶ removed          founding: set by the seed list
 *
 * Membership gates listing, discovery and reputation. It does not gate the
 * ability to run conformant software: the conformance suite is public and the
 * self-test endpoint needs no approval.
 */
export async function setMembership(
  db: Db,
  nodeId: string,
  to: MembershipStatus,
  reason: string,
  actor: string,
): Promise<NodeRow | undefined> {
  const current = (await db.query<NodeRow>(`SELECT * FROM node WHERE id = $1`, [nodeId])).rows[0];
  if (!current) return undefined;
  if (current.membership_status === to) return current;
  await db.query(`UPDATE node SET membership_status = $2, status_reason = $3 WHERE id = $1`, [nodeId, to, reason]);
  await db.query(
    `INSERT INTO membership_event (node_id, from_status, to_status, reason, actor) VALUES ($1,$2,$3,$4,$5)`,
    [nodeId, current.membership_status, to, reason, actor],
  );
  return { ...current, membership_status: to, status_reason: reason };
}

export interface MembershipDecision {
  nodeId: string;
  from: MembershipStatus;
  to: MembershipStatus;
  reason: string;
}

/**
 * Applies the automatic transitions. Promotion needs a conformance pass, a
 * full observation period, and uptime since listing at or above what the
 * operator committed to. Demotion is triggered by a 24 hour uptime shortfall.
 */
export async function evaluateMembership(db: Db, cfg: MeshConfig, now = new Date()): Promise<MembershipDecision[]> {
  const decisions: MembershipDecision[] = [];
  const nodes = (
    await db.query<NodeRow>(`SELECT * FROM node WHERE membership_status IN ('probationary', 'vetted')`)
  ).rows;
  for (const node of nodes) {
    const commitment = Number(node.uptime_commitment_pct ?? cfg.membership.defaultUptimeCommitmentPct);
    if (node.membership_status === "probationary") {
      const observedMs = now.getTime() - new Date(node.onboarded_at).getTime();
      if (!node.conformance_version_passed || observedMs < cfg.membership.minObservationMs) continue;
      // Uptime since the node was listed, looking back at most 30 days.
      const since = new Date(Math.max(new Date(node.onboarded_at).getTime(), now.getTime() - 30 * 24 * 3_600_000));
      const stats = (
        await db.query<{ total: number; up: number }>(
          `SELECT count(*)::int AS total,
                  count(*) FILTER (WHERE reachable AND reported_status IS DISTINCT FROM 'down')::int AS up
             FROM node_health_probe WHERE node_id = $1 AND probed_at >= $2`,
          [node.id, since],
        )
      ).rows[0] ?? { total: 0, up: 0 };
      if (stats.total < cfg.membership.minProbes) continue;
      const uptime = (stats.up / stats.total) * 100;
      const rep = await reputationFor(db, node.id, "24h", now);
      const correct = rep.settlement_correctness_pct;
      if (uptime >= commitment && (correct === null || correct >= 99)) {
        const reason = `observed ${uptime.toFixed(2)}% uptime over ${stats.total} probes against a ${commitment}% commitment`;
        await setMembership(db, node.id, "vetted", reason, "mesh:auto");
        decisions.push({ nodeId: node.id, from: "probationary", to: "vetted", reason });
      }
    } else {
      const rep = await reputationFor(db, node.id, "24h", now);
      if (rep.uptime_pct === null || rep.sample_count < cfg.membership.minProbes) continue;
      if (rep.uptime_pct < commitment - cfg.membership.demotionMarginPct) {
        const reason = `24h uptime ${rep.uptime_pct.toFixed(2)}% is more than ${cfg.membership.demotionMarginPct} points under the ${commitment}% commitment`;
        await setMembership(db, node.id, "probationary", reason, "mesh:auto");
        decisions.push({ nodeId: node.id, from: "vetted", to: "probationary", reason });
      }
    }
  }
  return decisions;
}

/**
 * Operators submit URLs that this service will then call. Unless private
 * endpoints are explicitly allowed (local development), refuse anything that
 * is not plain http(s) to a public host name or address.
 */
export function checkEndpointUrl(raw: string, allowPrivate: boolean): { ok: true; url: string } | { ok: false; error: string } {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: "endpoint_url is not a URL" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, error: "endpoint_url must be http or https" };
  if (url.username || url.password) return { ok: false, error: "endpoint_url must not contain credentials" };
  const normalized = `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  if (allowPrivate) return { ok: true, url: normalized };
  if (url.protocol !== "https:") return { ok: false, error: "endpoint_url must use https" };
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return { ok: false, error: "endpoint_url must be publicly reachable" };
  }
  const version = isIP(host);
  if (version === 4) {
    const [a, b] = host.split(".").map(Number) as [number, number];
    const isPrivate =
      a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
    if (isPrivate) return { ok: false, error: "endpoint_url must be publicly reachable" };
  } else if (version === 6) {
    if (host === "::1" || host === "::" || host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80") || host.startsWith("::ffff:")) {
      return { ok: false, error: "endpoint_url must be publicly reachable" };
    }
  }
  return { ok: true, url: normalized };
}

export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "node"
  );
}
