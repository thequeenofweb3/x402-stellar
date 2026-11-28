// SPDX-License-Identifier: Apache-2.0
import { existsSync, readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { STELLAR_TESTNET } from "@relay-mesh/protocol";
import { nativeAssetContract } from "@relay-mesh/stellar";
import type { MembershipStatus } from "@relay-mesh/store";

export const MESH_VERSION = "0.1.0";

export interface SeedNode {
  id: string;
  operator_name: string;
  endpoint_url: string;
  pubkey?: string;
  membership_status?: MembershipStatus;
}

export interface MeshConfig {
  host: string;
  port: number;
  databaseUrl?: string;
  dataDir?: string;
  network: string;
  rpcUrl?: string;
  /** Token used for canary and conformance payments. */
  asset: string;
  seedNodes: SeedNode[];
  probeIntervalMs: number;
  probeTimeoutMs: number;
  snapshotIntervalMs: number;
  /** Run the verify canary every N probe cycles; 0 disables it. */
  canaryEvery: number;
  /** How long a node gets to answer a canary verification. */
  canaryTimeoutMs: number;
  /** Funded account that signs canary and conformance payments. Optional. */
  payer?: Keypair;
  /** Recipient of conformance payments. */
  payTo?: string;
  adminToken?: string;
  /** Accept loopback and private-network endpoints in applications and self-tests. */
  allowPrivateEndpoints: boolean;
  /** Staking registry contract to mirror (Phase 3). Optional. */
  registryContract?: string;
  registrySyncIntervalMs: number;
  membership: {
    /** How long a probationary node is observed before it can be promoted. */
    minObservationMs: number;
    /** Minimum probes inside the observation window. */
    minProbes: number;
    defaultUptimeCommitmentPct: number;
    /** A vetted node this many points under its commitment over 24h is put back on probation. */
    demotionMarginPct: number;
  };
  /** Liveness SLA, as uptime percent over 7 days, used for slashing evidence. */
  livenessSlaPct: number;
}

function int(name: string, value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a non-negative integer`);
  return n;
}

function seeds(value: string | undefined): SeedNode[] {
  if (!value) return [];
  const raw = value.trim().startsWith("[") ? value : existsSync(value) ? readFileSync(value, "utf8") : "[]";
  const parsed = JSON.parse(raw) as SeedNode[];
  for (const n of parsed) {
    if (!n.id || !n.endpoint_url || !n.operator_name) throw new Error("each seed node needs id, operator_name and endpoint_url");
  }
  return parsed;
}

export function loadMeshConfig(env: NodeJS.ProcessEnv = process.env): MeshConfig {
  const network = env.NETWORK ?? STELLAR_TESTNET;
  return {
    host: env.HOST ?? "127.0.0.1",
    port: int("PORT", env.PORT, 4100),
    databaseUrl: env.DATABASE_URL || undefined,
    dataDir: env.DATA_DIR || undefined,
    network,
    rpcUrl: env.RPC_URL || undefined,
    asset: env.ASSET || nativeAssetContract(network),
    seedNodes: seeds(env.SEED_NODES),
    probeIntervalMs: int("PROBE_INTERVAL_MS", env.PROBE_INTERVAL_MS, 30_000),
    probeTimeoutMs: int("PROBE_TIMEOUT_MS", env.PROBE_TIMEOUT_MS, 3_000),
    snapshotIntervalMs: int("SNAPSHOT_INTERVAL_MS", env.SNAPSHOT_INTERVAL_MS, 60_000),
    canaryEvery: int("CANARY_EVERY", env.CANARY_EVERY, 10),
    canaryTimeoutMs: int("CANARY_TIMEOUT_MS", env.CANARY_TIMEOUT_MS, 30_000),
    payer: env.MESH_PAYER_SECRET ? Keypair.fromSecret(env.MESH_PAYER_SECRET) : undefined,
    payTo: env.MESH_PAY_TO || undefined,
    adminToken: env.ADMIN_TOKEN || undefined,
    allowPrivateEndpoints: env.ALLOW_PRIVATE_ENDPOINTS === "true",
    registryContract: env.REGISTRY_CONTRACT || undefined,
    registrySyncIntervalMs: int("REGISTRY_SYNC_INTERVAL_MS", env.REGISTRY_SYNC_INTERVAL_MS, 60_000),
    membership: {
      minObservationMs: int("MEMBERSHIP_MIN_OBSERVATION_MS", env.MEMBERSHIP_MIN_OBSERVATION_MS, 7 * 24 * 3_600_000),
      minProbes: int("MEMBERSHIP_MIN_PROBES", env.MEMBERSHIP_MIN_PROBES, 1_000),
      defaultUptimeCommitmentPct: 99,
      demotionMarginPct: 5,
    },
    livenessSlaPct: int("LIVENESS_SLA_PCT", env.LIVENESS_SLA_PCT, 95),
  };
}
