// SPDX-License-Identifier: Apache-2.0
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Db, insertRequestLog, migrate, MIGRATIONS, openDb } from "../src/index.ts";

let db: Db;
beforeAll(async () => {
  db = await openDb({ databaseUrl: process.env.TEST_DATABASE_URL });
  if (db.kind === "postgres") {
    // A server database outlives the run; start from an empty schema.
    await db.exec("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
    await db.close();
    db = await openDb({ databaseUrl: process.env.TEST_DATABASE_URL });
  }
});
afterAll(async () => {
  await db?.close();
});

describe("schema", () => {
  it("creates every PRD table on embedded Postgres", async () => {
    const tables = (
      await db.query<{ table_name: string }>(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`)
    ).rows.map((r) => r.table_name);
    for (const t of ["node", "node_health_probe", "node_reputation_snapshot", "request_log", "conformance_run", "stake_position", "slash_event"]) {
      expect(tables).toContain(t);
    }
  });

  it("is idempotent", async () => {
    await migrate(db);
    const applied = await db.query<{ id: number }>(`SELECT id FROM schema_migration`);
    expect(applied.rows).toHaveLength(MIGRATIONS.length);
  });

  it("enforces the membership and slash reason vocabularies", async () => {
    await db.query(`INSERT INTO node (id, operator_name, endpoint_url, membership_status) VALUES ('n1', 'Op', 'https://n1.example', 'founding')`);
    await expect(
      db.query(`INSERT INTO node (id, operator_name, endpoint_url, membership_status) VALUES ('n2', 'Op', 'https://n2.example', 'trusted')`),
    ).rejects.toThrow();
    await expect(
      db.query(`INSERT INTO slash_event (node_id, reason, evidence_ref, amount_slashed) VALUES ('n1', 'bad_vibes', 'x', 1)`),
    ).rejects.toThrow();
    await db.query(`INSERT INTO slash_event (node_id, reason, evidence_ref, amount_slashed) VALUES ('n1', 'liveness_breach', 'x', 1)`);
  });

  it("stores request log rows once", async () => {
    const row = {
      id: "r1",
      node_id: "n1",
      resource_server_domain: "api.example.com",
      verified: true,
      settled: true,
      soroban_tx_hash: "ab".repeat(32),
      latency_ms: 5123,
      failed_over_from_node_id: "n0",
      failure_reason: null,
    };
    await insertRequestLog(db, row);
    await insertRequestLog(db, row);
    const rows = await db.query<{ failed_over_from_node_id: string }>(`SELECT * FROM request_log WHERE id = 'r1'`);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]?.failed_over_from_node_id).toBe("n0");
  });
});
