// SPDX-License-Identifier: Apache-2.0
/**
 * Relay Mesh schema (PRD section 7). Plain Postgres DDL: it runs unchanged on
 * a real server and on embedded PGlite.
 *
 * Additions to the PRD's table list, each needed by a built feature:
 *   - node.uptime_commitment_pct, node.contact, node.status_reason: the
 *     Phase 2 membership process records what an operator committed to.
 *   - node_canary_check: raw correctness observations behind
 *     node_reputation_snapshot.settlement_correctness_pct.
 *   - membership_event: audit trail of membership status changes.
 *   - slash_event.onchain_id / status, stake_position.status: mirror of the
 *     registry contract so the row can be matched to chain state.
 */
export const MIGRATIONS: ReadonlyArray<{ id: number; name: string; sql: string }> = [
  {
    id: 1,
    name: "initial",
    sql: `
CREATE TABLE node (
  id                          text PRIMARY KEY,
  operator_name               text NOT NULL,
  endpoint_url                text NOT NULL UNIQUE,
  pubkey                      text,
  onboarded_at                timestamptz NOT NULL DEFAULT now(),
  membership_status           text NOT NULL
    CHECK (membership_status IN ('founding', 'vetted', 'probationary', 'removed')),
  conformance_version_passed  text,
  conformance_passed_at       timestamptz,
  uptime_commitment_pct       numeric(5,2),
  contact                     text,
  status_reason               text
);

CREATE TABLE node_health_probe (
  id                 bigserial PRIMARY KEY,
  node_id            text NOT NULL REFERENCES node(id) ON DELETE CASCADE,
  probed_at          timestamptz NOT NULL DEFAULT now(),
  reachable          boolean NOT NULL,
  latency_ms         integer,
  last_settlement_ts timestamptz,
  failure_type       text,
  reported_status    text
);
CREATE INDEX node_health_probe_node_time ON node_health_probe (node_id, probed_at DESC);

CREATE TABLE node_canary_check (
  id          bigserial PRIMARY KEY,
  node_id     text NOT NULL REFERENCES node(id) ON DELETE CASCADE,
  checked_at  timestamptz NOT NULL DEFAULT now(),
  kind        text NOT NULL,
  correct     boolean NOT NULL,
  detail      text
);
CREATE INDEX node_canary_check_node_time ON node_canary_check (node_id, checked_at DESC);

CREATE TABLE node_reputation_snapshot (
  id                          bigserial PRIMARY KEY,
  node_id                     text NOT NULL REFERENCES node(id) ON DELETE CASCADE,
  "window"                    text NOT NULL CHECK ("window" IN ('24h', '7d', '30d')),
  uptime_pct                  numeric(6,3),
  settlement_correctness_pct  numeric(6,3),
  median_latency_ms           integer,
  score                       numeric(6,3),
  sample_count                integer NOT NULL DEFAULT 0,
  computed_at                 timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX node_reputation_snapshot_latest
  ON node_reputation_snapshot (node_id, "window", computed_at DESC);

CREATE TABLE request_log (
  id                        text PRIMARY KEY,
  node_id                   text NOT NULL,
  resource_server_domain    text,
  verified                  boolean NOT NULL,
  settled                   boolean NOT NULL,
  soroban_tx_hash           text,
  latency_ms                integer,
  failed_over_from_node_id  text,
  failure_reason            text,
  created_at                timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX request_log_node_time ON request_log (node_id, created_at DESC);

CREATE TABLE conformance_run (
  id             bigserial PRIMARY KEY,
  node_id        text REFERENCES node(id) ON DELETE CASCADE,
  endpoint_url   text NOT NULL,
  spec_version   text NOT NULL,
  passed         boolean NOT NULL,
  failing_cases  jsonb NOT NULL DEFAULT '[]'::jsonb,
  run_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE membership_event (
  id           bigserial PRIMARY KEY,
  node_id      text NOT NULL REFERENCES node(id) ON DELETE CASCADE,
  from_status  text,
  to_status    text NOT NULL,
  reason       text NOT NULL,
  actor        text NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE stake_position (
  node_id        text PRIMARY KEY,
  operator       text NOT NULL,
  staked_amount  numeric(39,0) NOT NULL,
  unbonding_amount numeric(39,0) NOT NULL DEFAULT 0,
  asset          text NOT NULL,
  bonded_at      timestamptz,
  bonded_at_ledger integer,
  unbonding_at   timestamptz,
  unbonding_unlock_ledger integer,
  status         text NOT NULL DEFAULT 'active',
  synced_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE slash_event (
  id              bigserial PRIMARY KEY,
  onchain_id      integer UNIQUE,
  node_id         text NOT NULL,
  reason          text NOT NULL
    CHECK (reason IN ('incorrect_verification', 'censorship_proven', 'liveness_breach')),
  evidence_ref    text NOT NULL,
  amount_slashed  numeric(39,0) NOT NULL,
  slashed_at      timestamptz NOT NULL DEFAULT now(),
  slashed_at_ledger integer,
  disputed        boolean NOT NULL DEFAULT false,
  status          text NOT NULL DEFAULT 'pending'
);
`,
  },
];
