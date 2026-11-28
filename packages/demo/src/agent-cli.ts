#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { paidFetch } from "./agent.ts";

async function main(): Promise<void> {
  const url = process.argv[2] ?? process.env.RESOURCE_URL ?? "http://127.0.0.1:4110/weather";
  let secret = process.env.PAYER_SECRET;
  const file = resolve(process.cwd(), ".cache/relay-mesh/testnet.json");
  if (!secret && existsSync(file)) secret = (JSON.parse(readFileSync(file, "utf8")) as { payer?: { secret: string } }).payer?.secret;
  if (!secret) throw new Error("PAYER_SECRET is required (or run pnpm setup:testnet)");

  const result = await paidFetch({
    url,
    payerSecret: secret,
    signer: process.env.AGENT_SIGNER === "relay-mesh" ? "relay-mesh" : "official",
    maxAmount: BigInt(process.env.MAX_AMOUNT ?? "10000000"),
  });
  console.log(`HTTP ${result.status}  paid=${result.paid}  total=${result.timings.totalMs} ms`);
  if (result.settlement) console.log(`settlement: ${JSON.stringify(result.settlement)}`);
  if (result.route) console.log(`route: ${JSON.stringify(result.route)}`);
  console.log(result.body);
  process.exit(result.paid ? 0 : 1);
}

main().catch((err) => {
  console.error(`agent: ${(err as Error).message}`);
  process.exit(1);
});
