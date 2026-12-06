// SPDX-License-Identifier: Apache-2.0
import { defineConfig } from 'vitest/config';

// One test runner for the workspace (XST-005). The tests read data and helpers
// only, so this config skips vite.config.ts and its React and Tailwind plugins.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 60_000,
  },
});
