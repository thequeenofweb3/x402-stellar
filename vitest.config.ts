// SPDX-License-Identifier: Apache-2.0
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Scoped to the relay-mesh packages (MIGRATION.md); batch-settlement uses node:test.
    include: ["packages/{protocol,stellar,facilitator,gateway,conformance,mesh,store,mcp,demo}/test/**/*.test.ts"],
    testTimeout: 60_000,
    hookTimeout: 300_000,
    pool: "forks",
    poolOptions: { forks: { maxForks: 2 } },
  },
});
