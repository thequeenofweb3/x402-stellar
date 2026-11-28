// SPDX-License-Identifier: Apache-2.0
import { Keypair } from "@stellar/stellar-sdk";
import { STELLAR_TESTNET } from "@relay-mesh/protocol";

export const NODE_VERSION = "0.1.0";

export interface NodeConfig {
  nodeId: string;
  operatorName: string;
  host: string;
  port: number;
  /** CAIP-2 network this node serves. */
  network: string;
  rpcUrl?: string;
  horizonUrl?: string;
  /** Keys that source and pay for settlement transactions. Each needs XLM for fees only. */
  signers: Keypair[];
  /** Ed25519 key identifying the node to the mesh service (telemetry signatures). */
  identity: Keypair;
  allowedAssets?: string[];
  maxTransactionFeeStroops: number;
  inclusionFeeStroops: number;
  expirationLedgerTolerance: number;
  /** When non-empty, /verify and /settle require `Authorization: Bearer <key>`. */
  apiKeys: string[];
  batching: {
    /** Batch router contract. Batching is off when unset. */
    routerContract?: string;
    windowMs: number;
    maxBatchSize: number;
  };
  databaseUrl?: string;
  /** Directory for the embedded database; in-memory when unset. */
  dataDir?: string;
  /** Mesh service base URL to push request telemetry to. Opt-in. */
  meshUrl?: string;
  /** Signer balance (in stroops) below which the node reports `degraded`. */
  lowBalanceStroops: bigint;
  /**
   * Test-only fault injection, used by the outage drills:
   *   drop_settle_response  settle on-chain, then close the socket without answering.
   */
  fault?: string;
}

function int(name: string, value: string | undefined, fallback: number): number {
  if (value === undefined || value === "") return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n)) throw new Error(`${name} must be an integer, got "${value}"`);
  return n;
}

const list = (value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

export function loadConfig(env: NodeJS.ProcessEnv = process.env): NodeConfig {
  const secrets = list(env.FACILITATOR_SECRETS ?? env.FACILITATOR_SECRET);
  if (secrets.length === 0) {
    throw new Error("FACILITATOR_SECRETS is required (comma-separated Stellar secret keys, S...)");
  }
  const signers = secrets.map((s) => Keypair.fromSecret(s));
  const network = env.NETWORK ?? STELLAR_TESTNET;
  if (network !== STELLAR_TESTNET && env.ALLOW_MAINNET !== "true") {
    throw new Error(`refusing to start on ${network}: set ALLOW_MAINNET=true to run on mainnet`);
  }
  const inclusionFeeStroops = int("INCLUSION_FEE_STROOPS", env.INCLUSION_FEE_STROOPS, 100);
  if (inclusionFeeStroops < 100) throw new Error("INCLUSION_FEE_STROOPS must be at least 100 (spec minimum)");
  const allowedAssets = list(env.ALLOWED_ASSETS);
  return {
    nodeId: env.NODE_ID ?? "node-local",
    operatorName: env.OPERATOR_NAME ?? "unnamed operator",
    host: env.HOST ?? "127.0.0.1",
    port: int("PORT", env.PORT, 4101),
    network,
    rpcUrl: env.RPC_URL || undefined,
    horizonUrl: env.HORIZON_URL || undefined,
    signers,
    identity: env.NODE_IDENTITY_SECRET ? Keypair.fromSecret(env.NODE_IDENTITY_SECRET) : signers[0]!,
    allowedAssets: allowedAssets.length > 0 ? allowedAssets : undefined,
    maxTransactionFeeStroops: int("MAX_TX_FEE_STROOPS", env.MAX_TX_FEE_STROOPS, 50_000),
    inclusionFeeStroops,
    expirationLedgerTolerance: int("EXPIRATION_LEDGER_TOLERANCE", env.EXPIRATION_LEDGER_TOLERANCE, 2),
    apiKeys: list(env.API_KEYS),
    batching: {
      routerContract: env.BATCH_ROUTER_CONTRACT || undefined,
      windowMs: int("BATCH_WINDOW_MS", env.BATCH_WINDOW_MS, 250),
      maxBatchSize: int("BATCH_MAX_SIZE", env.BATCH_MAX_SIZE, 8),
    },
    databaseUrl: env.DATABASE_URL || undefined,
    dataDir: env.DATA_DIR || undefined,
    meshUrl: env.MESH_URL || undefined,
    lowBalanceStroops: BigInt(env.LOW_BALANCE_STROOPS ?? "10000000"),
    fault: env.RELAYMESH_FAULT || undefined,
  };
}
