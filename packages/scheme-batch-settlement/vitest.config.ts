// SPDX-License-Identifier: Apache-2.0
import { defineConfig } from 'vitest/config';

// One test runner for the workspace (XST-005). These tests ran under node:test,
// which has no per-test timeout; the limit matches the root relay-mesh config.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 60_000,
  },
});
