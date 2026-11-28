#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { serve } from "@hono/node-server";
import { openDb } from "@relay-mesh/store";
import { loadConfig, NODE_VERSION } from "./config.ts";
import { FacilitatorNode } from "./node.ts";
import { createApp } from "./server.ts";
import { TelemetryPusher } from "./telemetry.ts";

async function main(): Promise<void> {
  const config = loadConfig();
  const db = await openDb({ databaseUrl: config.databaseUrl, dataDir: config.dataDir });
  const telemetry = config.meshUrl
    ? new TelemetryPusher(config.meshUrl, config.nodeId, config.identity)
    : undefined;
  const node = new FacilitatorNode(config, { db, onRequestLog: (e) => telemetry?.push(e) });
  await node.start();

  const server = serve({ fetch: createApp(node).fetch, hostname: config.host, port: config.port }, (info) => {
    console.log(
      `[${config.nodeId}] relay-mesh facilitator ${NODE_VERSION} on http://${info.address}:${info.port} ` +
        `network=${config.network} signers=${node.signerAddresses.join(",")} db=${db.kind}` +
        (config.batching.routerContract ? ` batching=${config.batching.routerContract}` : "") +
        (config.fault ? ` FAULT=${config.fault}` : ""),
    );
  });

  const shutdown = async () => {
    node.stop();
    server.close();
    await telemetry?.flush().catch(() => undefined);
    await db.close().catch(() => undefined);
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((err) => {
  console.error(`facilitator failed to start: ${(err as Error).message}`);
  process.exit(1);
});
