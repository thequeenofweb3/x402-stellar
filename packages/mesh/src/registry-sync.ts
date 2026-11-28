// SPDX-License-Identifier: Apache-2.0
import { Account, Address, BASE_FEE, nativeToScVal, Operation, rpc, scValToNative, TransactionBuilder, type xdr } from "@stellar/stellar-sdk";
import { trimTrailingSlash } from "@relay-mesh/protocol";
import { type NetworkConfig, NULL_ACCOUNT } from "@relay-mesh/stellar";
import type { Db } from "@relay-mesh/store";

const SLASH_REASONS = ["incorrect_verification", "censorship_proven", "liveness_breach"] as const;
const SLASH_STATUS = ["pending", "disputed", "finalized", "reversed"] as const;
const NODE_STATUS = ["active", "jailed", "exited"] as const;
const LEDGER_SECONDS = 5;

interface ChainNode {
  operator: string;
  endpoint_url: string;
  staked: bigint;
  unbonding: bigint;
  unbonding_unlock_ledger: number;
  bonded_at_ledger: number;
  status: number;
}

interface ChainSlash {
  id: number;
  node: string;
  reason: number;
  evidence_ref: string;
  amount: bigint;
  slashed_at_ledger: number;
  disputed: boolean;
  status: number;
}

/** Read-only contract call through simulation; no account or fee needed. */
export async function readContract(
  server: rpc.Server,
  network: NetworkConfig,
  contract: string,
  method: string,
  args: xdr.ScVal[] = [],
): Promise<unknown> {
  const tx = new TransactionBuilder(new Account(NULL_ACCOUNT, "0"), { fee: BASE_FEE, networkPassphrase: network.passphrase })
    .addOperation(Operation.invokeContractFunction({ contract, function: method, args }))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) {
    throw new Error(`${method} simulation failed${rpc.Api.isSimulationError(sim) ? `: ${sim.error.split("\n")[0]}` : ""}`);
  }
  return scValToNative(sim.result.retval);
}

/**
 * Mirrors the staking registry contract into `stake_position` and
 * `slash_event`, so the board and the gateway's stake weighting read from the
 * same database as everything else. The contract stays the source of truth.
 */
export async function syncRegistry(
  db: Db,
  server: rpc.Server,
  network: NetworkConfig,
  contract: string,
): Promise<{ nodes: number; slashes: number }> {
  const latest = (await server.getLatestLedger()).sequence;
  const at = (ledger: number) => (ledger > 0 ? new Date(Date.now() - (latest - ledger) * LEDGER_SECONDS * 1_000) : null);

  const config = (await readContract(server, network, contract, "config")) as { token: string };
  const chainNodes = (await readContract(server, network, contract, "list_nodes", [
    nativeToScVal(0, { type: "u32" }),
    nativeToScVal(200, { type: "u32" }),
  ])) as ChainNode[];

  const known = (await db.query<{ id: string; endpoint_url: string }>(`SELECT id, endpoint_url FROM node`)).rows;
  const byUrl = new Map(known.map((n) => [trimTrailingSlash(n.endpoint_url), n.id]));
  const nodeIdFor = new Map<string, string>();

  for (const n of chainNodes) {
    // A staked operator maps onto a listed node through its advertised endpoint.
    const nodeId = byUrl.get(trimTrailingSlash(n.endpoint_url)) ?? n.operator;
    nodeIdFor.set(n.operator, nodeId);
    await db.query(
      `INSERT INTO stake_position
         (node_id, operator, staked_amount, unbonding_amount, asset, bonded_at, bonded_at_ledger,
          unbonding_at, unbonding_unlock_ledger, status, synced_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now())
       ON CONFLICT (node_id) DO UPDATE SET
         operator = EXCLUDED.operator, staked_amount = EXCLUDED.staked_amount,
         unbonding_amount = EXCLUDED.unbonding_amount, asset = EXCLUDED.asset,
         bonded_at = EXCLUDED.bonded_at, bonded_at_ledger = EXCLUDED.bonded_at_ledger,
         unbonding_at = EXCLUDED.unbonding_at, unbonding_unlock_ledger = EXCLUDED.unbonding_unlock_ledger,
         status = EXCLUDED.status, synced_at = now()`,
      [
        nodeId,
        n.operator,
        n.staked.toString(),
        n.unbonding.toString(),
        config.token,
        at(n.bonded_at_ledger),
        n.bonded_at_ledger,
        n.unbonding > 0n ? at(n.unbonding_unlock_ledger) : null,
        n.unbonding > 0n ? n.unbonding_unlock_ledger : null,
        NODE_STATUS[n.status] ?? "active",
      ],
    );
  }

  const slashCount = Number(await readContract(server, network, contract, "slash_count"));
  for (let id = 1; id <= slashCount; id++) {
    const s = (await readContract(server, network, contract, "get_slash", [nativeToScVal(id, { type: "u32" })])) as ChainSlash | null;
    if (!s) continue;
    await db.query(
      `INSERT INTO slash_event
         (onchain_id, node_id, reason, evidence_ref, amount_slashed, slashed_at, slashed_at_ledger, disputed, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (onchain_id) DO UPDATE SET disputed = EXCLUDED.disputed, status = EXCLUDED.status`,
      [
        s.id,
        nodeIdFor.get(s.node) ?? s.node,
        SLASH_REASONS[s.reason] ?? "liveness_breach",
        s.evidence_ref,
        s.amount.toString(),
        at(s.slashed_at_ledger) ?? new Date(),
        s.slashed_at_ledger,
        s.disputed,
        SLASH_STATUS[s.status] ?? "pending",
      ],
    );
  }
  return { nodes: chainNodes.length, slashes: slashCount };
}

export const addressArg = (a: string) => Address.fromString(a).toScVal();
