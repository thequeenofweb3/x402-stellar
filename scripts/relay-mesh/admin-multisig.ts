// SPDX-License-Identifier: Apache-2.0
/**
 * Command line for multisig admin actions on the registry (see multisig.ts).
 *
 *   pnpm admin:multisig propose --method slash --arg addr:G... --arg u32:2 \
 *        --arg str:mesh:liveness:... --arg i128:300000000 --out slash.json
 *   pnpm admin:multisig inspect --proposal slash.json
 *   pnpm admin:multisig sign    --proposal slash.json --key admin          # signer 1, on their machine
 *   pnpm admin:multisig sign    --proposal slash.json --secret-env SIGNER  # signer 2, on theirs
 *   pnpm admin:multisig check   --proposal slash.json
 *   pnpm admin:multisig submit  --proposal slash.json --fee-payer deployer
 *
 * `--key <name>` reads a key from .cache/relay-mesh/testnet.json; `--secret-env` reads
 * a secret from the named environment variable, so it never appears in argv.
 */
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { Keypair } from "@stellar/stellar-sdk";
import { type KeyName, loadContracts, loadKeys, saveJson } from "./lib.ts";
import { accountSigners, check, describeProposal, parseArg, type Proposal, propose, sign, submit } from "./multisig.ts";

function keyFrom(name: string | undefined, env: string | undefined, what: string): Keypair {
  if (env) {
    const secret = process.env[env];
    if (!secret) throw new Error(`environment variable ${env} is not set`);
    return Keypair.fromSecret(secret);
  }
  if (name) {
    const found = loadKeys()[name as KeyName];
    if (!found) throw new Error(`no key named "${name}" in .cache/relay-mesh/testnet.json`);
    return Keypair.fromSecret(found.secret);
  }
  throw new Error(`${what}: pass --key <name> or --secret-env <VAR>`);
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const { values } = parseArgs({
    args: rest,
    options: {
      contract: { type: "string" },
      account: { type: "string" },
      method: { type: "string" },
      arg: { type: "string", multiple: true },
      "valid-ledgers": { type: "string" },
      out: { type: "string" },
      proposal: { type: "string" },
      key: { type: "string" },
      "secret-env": { type: "string" },
      "fee-payer": { type: "string" },
      "fee-payer-secret-env": { type: "string" },
    },
  });
  const load = (): Proposal => {
    if (!values.proposal) throw new Error("--proposal <file> is required");
    return JSON.parse(readFileSync(values.proposal, "utf8")) as Proposal;
  };

  if (command === "propose") {
    const contract = values.contract ?? loadContracts().registry;
    const account = values.account ?? loadKeys().admin.public;
    if (!contract || !values.method || !values.out) throw new Error("propose needs --method and --out (and --contract unless the registry is deployed)");
    const p = await propose({
      contract,
      method: values.method,
      args: (values.arg ?? []).map(parseArg),
      account,
      validLedgers: values["valid-ledgers"] ? Number(values["valid-ledgers"]) : undefined,
    });
    saveJson(values.out, p);
    console.log(`proposal written to ${values.out}\n  ${describeProposal(p).call}\n  sign hash ${p.payloadHash}, valid until ledger ${p.expirationLedger}`);
  } else if (command === "inspect" || command === "check") {
    const p = load();
    const { call, payloadHash } = describeProposal(p);
    const acct = await accountSigners(p.account);
    console.log(`call        ${call}`);
    console.log(`account     ${p.account} (needs weight ${acct.thresholds.medium})`);
    console.log(`sign hash   ${payloadHash}`);
    console.log(`expires     ledger ${p.expirationLedger}`);
    let weight = 0;
    for (const s of acct.signers) {
      const signed = p.signatures.some((x) => x.publicKey === s.key);
      if (signed) weight += s.weight;
      console.log(`  ${signed ? "signed " : "pending"}  ${s.key}  weight ${s.weight}`);
    }
    console.log(`collected   weight ${weight} of ${acct.thresholds.medium}`);
    if (command === "check") {
      const c = await check(p);
      console.log(c.ok ? "network     would accept it" : `network     would refuse it: ${c.reason}`);
      if (!c.ok) process.exitCode = 1;
    }
  } else if (command === "sign") {
    const p = sign(load(), keyFrom(values.key, values["secret-env"], "signer"));
    saveJson(values.proposal!, p);
    console.log(`signed; ${p.signatures.length} signature${p.signatures.length === 1 ? "" : "s"} collected`);
  } else if (command === "submit") {
    const r = await submit(load(), keyFrom(values["fee-payer"], values["fee-payer-secret-env"], "fee payer"));
    console.log(`${r.status}  tx ${r.hash}${r.value !== undefined ? `  returned ${String(r.value)}` : ""}`);
    if (r.status !== "SUCCESS") process.exitCode = 1;
  } else {
    throw new Error("usage: pnpm admin:multisig <propose|inspect|sign|check|submit> [options]  (see scripts/relay-mesh/admin-multisig.ts)");
  }
}

main().catch((err) => {
  console.error(`admin-multisig: ${(err as Error).message}`);
  process.exit(1);
});
