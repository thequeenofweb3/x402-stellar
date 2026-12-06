# XST-005: One toolchain
Tier: B        Milestone: M5        Date: 2026-12-05
Approved by the user: not required (Tier B); user asked on 2026-12-05 to continue past M4.

## Acceptance criteria
- [ ] relay-mesh uses `@stellar/stellar-sdk` 17.x; XDR call sites ported; the `@x402/stellar>@stellar/stellar-sdk` override removed if the current `@x402/stellar` allows it (otherwise stop and report why).
- [ ] One TypeScript version and one test runner across the workspace; no test removed or weakened. Test counts at least equal the baseline (relay-mesh 105, batch-settlement package 35, web 3).
- [ ] Interop tests re-run against the current published `@x402/core` and `@x402/stellar` (versions recorded; previously 2.28.0).
- [ ] `bash scripts/check.sh` exits 0, including 24 + 19 contract tests.
- [ ] Contract Wasm hashes unchanged (no contract change in this ticket).
- [ ] Wire formats and `fixtures/` unchanged.

## Files in scope
`package.json`, lockfile, `pnpm-workspace.yaml`, tsconfig and test configs, `packages/**`, `scripts/**`, `web/`, `site/` config, `MIGRATION.md`, `work/XST-005/`.

## Gates touched
G-VALUE (testnet only), G-SECRETS, G-CRYPTO (no hand-written cryptography).

## What these checks cannot catch
Behaviour of testnet scripts that are not run; runtime differences in SDK 17 on paths no test covers.

## Out of scope
CI and docs (M6); contract changes (M12); wire-type dedupe (M11).
