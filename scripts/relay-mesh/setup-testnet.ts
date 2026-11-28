// SPDX-License-Identifier: Apache-2.0
/**
 * Creates the throwaway testnet identities this repository uses and funds
 * them with friendbot. Keys are written to .cache/relay-mesh/testnet.json, which is
 * gitignored. Nothing is written to the Stellar CLI's global configuration.
 *
 * Safe to run again: existing keys are kept and only topped up if unfunded.
 */
import { existsSync, readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { AccountNotFoundError } from "@relay-mesh/stellar";
import { friendbot, FUNDED_KEYS, KEY_NAMES, type Keys, KEYS_FILE, retry, saveJson, server, xlmBalance } from "./lib.ts";

async function main(): Promise<void> {
  const existing: Partial<Keys> = existsSync(KEYS_FILE) ? (JSON.parse(readFileSync(KEYS_FILE, "utf8")) as Partial<Keys>) : {};
  const keys = {} as Keys;
  for (const name of KEY_NAMES) {
    const have = existing[name];
    if (have) keys[name] = have;
    else {
      const kp = Keypair.random();
      keys[name] = { secret: kp.secret(), public: kp.publicKey() };
    }
  }
  saveJson(KEYS_FILE, keys);
  console.log(`keys: ${KEYS_FILE}`);

  for (const name of FUNDED_KEYS) {
    const address = keys[name].public;
    // Only "account not found" means unfunded; a network error is retried.
    const funded = await retry(`lookup ${name}`, async () => {
      try {
        await server.getAccount(address);
        return true;
      } catch (err) {
        if (err instanceof AccountNotFoundError) return false;
        throw err;
      }
    });
    if (!funded) await friendbot(address);
    const balance = await xlmBalance(address);
    console.log(`  ${name.padEnd(17)} ${address}  ${(Number(balance) / 1e7).toFixed(2)} XLM${funded ? "" : "  (funded now)"}`);
  }
  console.log("testnet identities ready");
}

main().catch((err) => {
  console.error(`setup-testnet: ${(err as Error).message}`);
  process.exit(1);
});
