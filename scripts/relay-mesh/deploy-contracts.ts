// SPDX-License-Identifier: Apache-2.0
/**
 * Builds and deploys the two Soroban contracts to testnet:
 *
 *   batch-router  used by nodes with batching enabled
 *   registry        the Phase 3 staking and slashing registry
 *   simple-account  a one-key contract account, used to test contract-address payers
 *
 * The deployer is a throwaway key with no role in any contract. The registry's
 * admin is a separate account, operated as a multisig (see scripts/relay-mesh/multisig.ts).
 *
 * The registry is deployed with short windows (seconds, not days) so its whole
 * lifecycle can be exercised in one sitting by `pnpm registry:demo`. A real
 * deployment would use days.
 *
 * Contract ids are written to config/testnet/relay-mesh.json, a tracked file:
 * `--force` replaces the ids that docs and recorded evidence refer to (XST-002 review F4).
 *
 * Deployment uses the Stellar CLI with the deployer's secret passed through
 * the environment; no CLI identity is created or modified.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";
import { nativeAssetContract } from "@relay-mesh/stellar";
import { STELLAR_TESTNET } from "@relay-mesh/protocol";
import { CONTRACTS_FILE, loadContracts, loadKeys, NETWORK, ROOT, saveJson, TESTNET_REGISTRY } from "./lib.ts";

/** About 29 days at five seconds a ledger. */
const EXTEND_LEDGERS = 500_000;
const WASM_DIR = resolve(ROOT, "contracts/target/wasm32v1-none/release");

function stellar(args: string[], secret: string): string {
  return execFileSync("stellar", args, {
    cwd: resolve(ROOT, "contracts"),
    env: {
      ...process.env,
      CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS ?? "2",
      STELLAR_ACCOUNT: secret,
      STELLAR_RPC_URL: NETWORK.rpcUrl,
      STELLAR_NETWORK_PASSPHRASE: NETWORK.passphrase,
    },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    timeout: 20 * 60_000,
  }).trim();
}

async function main(): Promise<void> {
  const keys = loadKeys();
  const force = process.argv.includes("--force");
  const contracts = loadContracts();

  console.log("building contracts...");
  stellar(["contract", "build"], keys.deployer.secret);
  for (const wasm of ["relay_mesh_batch_router.wasm", "relay_mesh_registry.wasm", "relay_mesh_simple_account.wasm"]) {
    if (!existsSync(resolve(WASM_DIR, wasm))) throw new Error(`missing build output ${wasm}`);
  }

  if (!contracts.batchRouter || force) {
    console.log("deploying batch router...");
    contracts.batchRouter = stellar(
      ["contract", "deploy", "--wasm", resolve(WASM_DIR, "relay_mesh_batch_router.wasm")],
      keys.deployer.secret,
    ).split("\n").pop()!;
  }
  console.log(`batch router: ${contracts.batchRouter}`);

  if (!contracts.registry || force) {
    console.log("deploying registry...");
    const config = {
      admin: keys.admin.public,
      token: nativeAssetContract(STELLAR_TESTNET),
      treasury: keys.treasury.public,
      min_stake: TESTNET_REGISTRY.minStake.toString(),
      unbonding_ledgers: TESTNET_REGISTRY.unbondingLedgers,
      dispute_ledgers: TESTNET_REGISTRY.disputeLedgers,
      challenge_bond: TESTNET_REGISTRY.challengeBond.toString(),
      challenge_response_ledgers: TESTNET_REGISTRY.challengeResponseLedgers,
      censorship_slash_amount: TESTNET_REGISTRY.censorshipSlashAmount.toString(),
    };
    contracts.registry = stellar(
      ["contract", "deploy", "--wasm", resolve(WASM_DIR, "relay_mesh_registry.wasm"), "--", "--config", JSON.stringify(config)],
      keys.deployer.secret,
    ).split("\n").pop()!;
  }
  console.log(`registry:     ${contracts.registry}`);

  if (!contracts.simpleAccount || force) {
    console.log("deploying the test contract account...");
    const owner = Buffer.from(Keypair.fromPublicKey(keys.contractPayerOwner.public).rawPublicKey()).toString("hex");
    contracts.simpleAccount = stellar(
      ["contract", "deploy", "--wasm", resolve(WASM_DIR, "relay_mesh_simple_account.wasm"), "--", "--owner", owner],
      keys.deployer.secret,
    ).split("\n").pop()!;
  }
  console.log(`contract account: ${contracts.simpleAccount}`);

  // Contract state on Stellar expires unless its rent is paid ahead. An idle
  // testnet contract is archived within weeks, and calling an archived
  // contract restores it automatically at a cost far above any fee ceiling a
  // facilitator sets. Restore anything archived and extend everything.
  const wasm = { batchRouter: "relay_mesh_batch_router.wasm", registry: "relay_mesh_registry.wasm", simpleAccount: "relay_mesh_simple_account.wasm" } as const;
  for (const [name, file] of Object.entries(wasm) as Array<[keyof typeof wasm, string]>) {
    const id = contracts[name];
    if (!id) continue;
    for (const target of [["--id", id], ["--wasm", resolve(WASM_DIR, file)]]) {
      try {
        stellar(["contract", "restore", ...target], keys.deployer.secret);
      } catch {
        // Not archived: nothing to restore.
      }
      stellar(["contract", "extend", ...target, "--ledgers-to-extend", String(EXTEND_LEDGERS)], keys.deployer.secret);
    }
    console.log(`${name}: instance and code live for another ${EXTEND_LEDGERS} ledgers`);
  }

  contracts.network = STELLAR_TESTNET;
  contracts.deployedAt ??= new Date().toISOString();
  saveJson(CONTRACTS_FILE, contracts);
  console.log(`written to ${CONTRACTS_FILE}`);
}

main().catch((err) => {
  console.error(`deploy-contracts: ${(err as Error).message}`);
  process.exit(1);
});
