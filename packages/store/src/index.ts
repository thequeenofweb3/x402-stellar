// SPDX-License-Identifier: Apache-2.0
import { MIGRATIONS } from "./schema.ts";

export { MIGRATIONS } from "./schema.ts";

export interface QueryResult<T> {
  rows: T[];
}

/** Minimal Postgres interface satisfied by both node-postgres and PGlite. */
export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
  /** Runs several statements separated by semicolons, without parameters. */
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
  readonly kind: "postgres" | "pglite";
}

export interface OpenDbOptions {
  /** `postgres://...` URL of a real server. Takes precedence over `dataDir`. */
  databaseUrl?: string;
  /** Directory for the embedded PGlite database. Omit for an in-memory database. */
  dataDir?: string;
}

/**
 * Opens the database and applies pending migrations. With `DATABASE_URL` this
 * is a real Postgres server; otherwise it is PGlite, which is Postgres
 * compiled to WASM and runs in-process, so the SQL is the same either way.
 */
export async function openDb(opts: OpenDbOptions = {}): Promise<Db> {
  const db = opts.databaseUrl ? await openPostgres(opts.databaseUrl) : await openPglite(opts.dataDir);
  await migrate(db);
  return db;
}

async function openPostgres(url: string): Promise<Db> {
  const pg = await import("pg");
  const pool = new pg.default.Pool({ connectionString: url, max: 5 });
  return {
    kind: "postgres",
    async query<T>(sql: string, params: unknown[] = []) {
      const res = await pool.query(sql, params);
      return { rows: res.rows as T[] };
    },
    async exec(sql: string) {
      await pool.query(sql);
    },
    async close() {
      await pool.end();
    },
  };
}

async function openPglite(dataDir?: string): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const pglite = dataDir ? new PGlite(dataDir) : new PGlite();
  await pglite.waitReady;
  return {
    kind: "pglite",
    async query<T>(sql: string, params: unknown[] = []) {
      const res = await pglite.query<T>(sql, params);
      return { rows: res.rows };
    },
    async exec(sql: string) {
      await pglite.exec(sql);
    },
    async close() {
      await pglite.close();
    },
  };
}

export async function migrate(db: Db): Promise<void> {
  await db.exec(
    `CREATE TABLE IF NOT EXISTS schema_migration (
       id integer PRIMARY KEY, name text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`,
  );
  const applied = new Set(
    (await db.query<{ id: number }>("SELECT id FROM schema_migration")).rows.map((r) => r.id),
  );
  for (const m of MIGRATIONS) {
    if (applied.has(m.id)) continue;
    await db.exec(`BEGIN; ${m.sql}; INSERT INTO schema_migration (id, name) VALUES (${m.id}, '${m.name}'); COMMIT;`);
  }
}

// --------------------------------------------------------------- row shapes

export type MembershipStatus = "founding" | "vetted" | "probationary" | "removed";
export type ReputationWindow = "24h" | "7d" | "30d";

export interface NodeRow {
  id: string;
  operator_name: string;
  endpoint_url: string;
  pubkey: string | null;
  onboarded_at: Date;
  membership_status: MembershipStatus;
  conformance_version_passed: string | null;
  conformance_passed_at: Date | null;
  uptime_commitment_pct: string | null;
  contact: string | null;
  status_reason: string | null;
}

export interface HealthProbeRow {
  node_id: string;
  probed_at: Date;
  reachable: boolean;
  latency_ms: number | null;
  last_settlement_ts: Date | null;
  failure_type: string | null;
  reported_status: string | null;
}

export interface ReputationSnapshotRow {
  node_id: string;
  window: ReputationWindow;
  uptime_pct: string | null;
  settlement_correctness_pct: string | null;
  median_latency_ms: number | null;
  score: string | null;
  sample_count: number;
  computed_at: Date;
}

export interface RequestLogRow {
  id: string;
  node_id: string;
  resource_server_domain: string | null;
  verified: boolean;
  settled: boolean;
  soroban_tx_hash: string | null;
  latency_ms: number | null;
  failed_over_from_node_id: string | null;
  failure_reason: string | null;
  created_at: Date;
}

export async function insertRequestLog(db: Db, row: Omit<RequestLogRow, "created_at"> & { created_at?: Date }): Promise<void> {
  await db.query(
    `INSERT INTO request_log
       (id, node_id, resource_server_domain, verified, settled, soroban_tx_hash, latency_ms,
        failed_over_from_node_id, failure_reason, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, COALESCE($10, now()))
     ON CONFLICT (id) DO NOTHING`,
    [
      row.id,
      row.node_id,
      row.resource_server_domain,
      row.verified,
      row.settled,
      row.soroban_tx_hash,
      row.latency_ms,
      row.failed_over_from_node_id,
      row.failure_reason,
      row.created_at ?? null,
    ],
  );
}
