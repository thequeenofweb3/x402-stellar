#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createMeshMcpServer } from "./server.ts";

/**
 * stdio MCP server. Configuration is by environment:
 *   RELAY_MESH_NODES         comma-separated facilitator URLs (required unless RELAY_MESH_URL)
 *   RELAY_MESH_URL           mesh service URL for discovery and reputation
 *   RELAY_MESH_PAYER_SECRET  Stellar secret key of the paying wallet
 *   RELAY_MESH_MAX_AMOUNT    per-payment ceiling in atomic units (default 1000000)
 *   RPC_URL                  Soroban RPC URL
 */
async function main(): Promise<void> {
  const nodes = (process.env.RELAY_MESH_NODES ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (nodes.length === 0 && !process.env.RELAY_MESH_URL) {
    throw new Error("set RELAY_MESH_NODES or RELAY_MESH_URL");
  }
  const server = createMeshMcpServer({
    nodes,
    meshUrl: process.env.RELAY_MESH_URL || undefined,
    payerSecret: process.env.RELAY_MESH_PAYER_SECRET || undefined,
    maxAmount: BigInt(process.env.RELAY_MESH_MAX_AMOUNT ?? "1000000"),
    rpcUrl: process.env.RPC_URL || undefined,
  });
  await server.connect(new StdioServerTransport());
  // stdout is the protocol channel; log to stderr only.
  console.error(`relay-mesh MCP server ready (${nodes.length} configured nodes)`);
}

main().catch((err) => {
  console.error(`relay-mesh mcp: ${(err as Error).message}`);
  process.exit(1);
});
