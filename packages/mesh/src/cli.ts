#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
import { relative } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { openDb } from "@relay-mesh/store";
import { createMeshApp } from "./api.ts";
import { loadMeshConfig, MESH_VERSION } from "./config.ts";
import { MeshService } from "./service.ts";

async function main(): Promise<void> {
  const config = loadMeshConfig();
  const db = await openDb({ databaseUrl: config.databaseUrl, dataDir: config.dataDir });
  const service = new MeshService(db, config);
  // serveStatic resolves its root relative to the working directory.
  const publicDir = relative(process.cwd(), fileURLToPath(new URL("../public", import.meta.url))) || ".";
  const app = createMeshApp(service, publicDir);

  const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
    console.log(
      `[mesh] relay-mesh service ${MESH_VERSION} on http://${info.address}:${info.port} db=${db.kind} ` +
        `nodes=${config.seedNodes.length} probe=${config.probeIntervalMs}ms` +
        (config.registryContract ? ` registry=${config.registryContract}` : ""),
    );
  });
  // Start probing after the port is open so the API answers while the first cycle runs.
  await service.start();

  const shutdown = async () => {
    service.stop();
    server.close();
    await db.close().catch(() => undefined);
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((err) => {
  console.error(`mesh service failed to start: ${(err as Error).message}`);
  process.exit(1);
});
