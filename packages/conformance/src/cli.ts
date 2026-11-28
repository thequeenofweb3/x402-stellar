#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { Keypair } from "@stellar/stellar-sdk";
import { STELLAR_TESTNET } from "@relay-mesh/protocol";
import { nativeAssetContract } from "@relay-mesh/stellar";
import { type CaseResult, listCases, type Profile, runConformance, SPEC_VERSION } from "./suite.ts";

const HELP = `relay-mesh conformance ${SPEC_VERSION}

Runs the public conformance suite against an x402-on-Stellar facilitator.

Usage:
  pnpm conformance --target <url> [options]

Options:
  --target <url>      Facilitator base URL (required unless --list)
  --profile <name>    mesh (default): standard x402 API plus /x402/v1
                      x402: standard API only (/verify, /settle, /supported)
  --no-settle         Skip cases that settle on-chain (the run then cannot pass)
  --api-key <key>     Sent as "Authorization: Bearer <key>"
  --network <caip2>   Default stellar:testnet
  --asset <C...>      Token contract. Default: native XLM asset contract
  --amount <units>    Atomic units per test payment. Default 1000
  --pay-to <G...>     Recipient of test payments
  --rpc-url <url>     Soroban RPC URL
  --json              Print the full report as JSON
  --list              Print the case list and exit

Payer and recipient come from CONFORMANCE_PAYER_SECRET / CONFORMANCE_PAY_TO, or
from .cache/relay-mesh/testnet.json written by "pnpm setup:testnet".
`;

function localKeys(): { payer?: string; payTo?: string } {
  const file = resolve(process.cwd(), ".cache/relay-mesh/testnet.json");
  if (!existsSync(file)) return {};
  const keys = JSON.parse(readFileSync(file, "utf8")) as Record<string, { secret: string; public: string }>;
  return { payer: keys.conformancePayer?.secret, payTo: keys.conformanceSink?.public };
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      target: { type: "string" },
      profile: { type: "string", default: "mesh" },
      "no-settle": { type: "boolean", default: false },
      "api-key": { type: "string" },
      network: { type: "string", default: STELLAR_TESTNET },
      asset: { type: "string" },
      amount: { type: "string", default: "1000" },
      "pay-to": { type: "string" },
      "rpc-url": { type: "string" },
      json: { type: "boolean", default: false },
      list: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) {
    console.log(HELP);
    return;
  }
  const profile = values.profile as Profile;
  if (profile !== "mesh" && profile !== "x402") throw new Error(`unknown profile "${values.profile}"`);
  if (values.list) {
    for (const c of listCases(profile)) console.log(`${c.id.padEnd(40)} ${c.title}`);
    return;
  }
  if (!values.target) throw new Error("--target is required (see --help)");

  const local = localKeys();
  const payerSecret = process.env.CONFORMANCE_PAYER_SECRET ?? local.payer;
  const payTo = values["pay-to"] ?? process.env.CONFORMANCE_PAY_TO ?? local.payTo;
  if (!payerSecret || !payTo) {
    throw new Error("no payer or recipient: set CONFORMANCE_PAYER_SECRET and CONFORMANCE_PAY_TO, or run pnpm setup:testnet");
  }
  const network = values.network as string;

  if (!values.json) console.log(`conformance ${SPEC_VERSION}  profile=${profile}  target=${values.target}\n`);
  const print = (r: CaseResult) => {
    if (values.json) return;
    const tag = r.status === "pass" ? "PASS" : r.status === "fail" ? "FAIL" : "SKIP";
    console.log(`  ${tag}  ${r.id.padEnd(40)} ${String(r.durationMs).padStart(6)} ms${r.detail ? `\n        ${r.detail}` : ""}${r.note ? `\n        note: ${r.note}` : ""}`);
  };

  const report = await runConformance({
    target: values.target,
    profile,
    payer: Keypair.fromSecret(payerSecret),
    payTo,
    asset: values.asset ?? nativeAssetContract(network),
    amount: values.amount as string,
    network,
    rpcUrl: values["rpc-url"],
    headers: values["api-key"] ? { Authorization: `Bearer ${values["api-key"]}` } : undefined,
    settle: !values["no-settle"],
    onCase: print,
  });

  if (values.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(
      `\n${report.passed ? "PASSED" : "NOT PASSED"}  ${report.counts.pass} passed, ${report.counts.fail} failed, ${report.counts.skip} skipped`,
    );
    if (report.transactions.length > 0) console.log(`on-chain settlements: ${report.transactions.join(", ")}`);
    console.log(`rpc round trip ${report.conditions.rpcRoundTripMs} ms, payment lifetime ${report.conditions.maxTimeoutSeconds} s`);
  }
  process.exit(report.passed ? 0 : 1);
}

main().catch((err) => {
  console.error(`conformance: ${(err as Error).message}`);
  process.exit(2);
});
