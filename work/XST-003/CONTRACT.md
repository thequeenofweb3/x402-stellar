# XST-003: x402-batch-settlement moves in
Tier: B        Milestone: M3        Date: 2026-11-28
Approved by the user: not required (Tier B). `pnpm install` approved by the user on 2026-11-28.

## Goal
Move x402-batch-settlement into x402-stellar unchanged in behaviour: the package, the channel contract, fixtures, drafts, the web demo and the docs site. Its own checks must stay green and its dependency versions must hold. relay-mesh must be unaffected.

## Acceptance criteria
- [ ] All 149 source files accounted for: 145 copied, of which 120 are byte-identical and 25 differ only by the listed rewrites, label fixes and regenerated outputs. 4 were intentionally not copied (`.gitignore` and three lockfiles). The verifier corrected the wording; the per-path table is `logs/verify-mapping.tsv`. No `node_modules`, `dist`, `target`, `.astro` or `.cache` copied.
- [ ] Layout:
  - package in `packages/scheme-batch-settlement/`, scripts included (see deviation below);
  - contract workspace in `channel/`;
  - `fixtures/batch-settlement/`, `drafts/batch-settlement/`, `docs/batch-settlement/` (with screenshots);
  - `web/` and `site/` as workspace members.
- [ ] **Path rewrites**, and no other code change:
  - scripts (`spike`, `e2e`, `demo-session`, `demo-lib`): fixtures, Wasm and keys paths;
  - `test/vectors.test.ts` and `channel/.../test.rs`: vector path;
  - `web/scripts/build-data.ts`, `web/test/data.test.ts`, `site/scripts/sync.mjs`: new folders;
  - `lint.ts`: walks the part folders from the repo root;
  - `check.sh` and `build-wasm.sh`: new paths.
- [ ] **Dependencies.**
  - The `@stellar/stellar-sdk` override is narrowed to `@x402/stellar@2.28.0>@stellar/stellar-sdk: 16.4.1` (XST-002 review F6).
  - batch-settlement and web resolve SDK 17.4.0 (as before); `@x402/stellar` keeps 16.4.1.
  - relay-mesh's 9 importer resolutions are unchanged. Of its 240 locked packages, 239 are unchanged; the exception is `follow-redirects`, 1.16.1 → 1.16.2 (security fix, M1). The `axios` and vitest-family lockfile entries were re-keyed as a result.
- [ ] **Baseline equality** (the source's own `scripts/check.sh` at 16:43 on 2026-11-28):
  - channel `cargo fmt`/`clippy -D warnings`/`test`: 19 pass;
  - lint ok;
  - package typecheck and 35 tests;
  - web typecheck, 3 tests, build;
  - site build, 10 pages.
- [ ] Rebuilt channel Wasm hash equals the recorded testnet deployment: `a49bb4224ffc3467c3945b3277e451e5498d2020cc828b11e23733aa6ef38537`.
- [ ] relay-mesh still 105 tests, 24 contract tests; `bash scripts/check.sh` exits 0 with both parts.
- [ ] Source project untouched.

## Added after review (REVIEW-combined.md)
- **Root `pnpm.overrides`:** `follow-redirects: 1.16.2` (GHSA-mrwp-f3q8-3g9p). The root dependency `zod: 3.25.76` keeps relay-mesh's MCP client on zod 3.
- **`scripts/check.sh`:**
  - asserts the SDK split (16.4.1 for relay-mesh, 17.4.0 for batch-settlement and web);
  - syntax-checks `packages/*/scripts/*.sh`.
- **Old-path labels fixed** (display text, not behaviour):
  - UI provenance labels in `web/src/App.tsx` and `web/src/lib/data.ts`;
  - site `index.mdx` and the `guides/run-the-demo.mdx` paths and commands.

## Deviation from MIGRATION.md (recorded there)
- Scripts stay inside the package (`packages/scheme-batch-settlement/scripts/`), not in `scripts/batch-settlement/`.
  - They import `@stellar/stellar-sdk`. From a root folder, Node would resolve the root's relay-mesh SDK 16.4.1 instead of the package's 17.4.0.
  - Keeping them in the package also leaves their `../src` imports unchanged.
- Throwaway keys move from `.cache/` to `.cache/batch-settlement/`.

## Files in scope
`packages/scheme-batch-settlement/`, `channel/`, `fixtures/batch-settlement/`, `drafts/batch-settlement/`, `docs/batch-settlement/`, `web/`, `site/`, `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `MIGRATION.md`, `TASKS.md`, `MILESTONES.md` status, `work/XST-003/`.

## Gates touched
- G-SECRETS: `.cache/` (throwaway keys) not copied.
- G-VALUE: no testnet writes; `e2e`, `spike` and `demo:*` not run.

## What these checks cannot catch
- Transitive dependency drift.
  - The direct dependencies of web and site are exact and unchanged. But joining one lockfile moved about 10 indirect web packages and about 50 indirect site packages by patch or minor versions. Two are majors, pulled in by parents: `sitemap` 9→10 and `sisteransi` 1→2.
  - Builds and tests pass; byte-identical web or site output is not claimed.
  - `follow-redirects` is pinned to 1.16.2 (see above). A full `pnpm audit --prod` is M6 (XBS-031).
- Whether the testnet scripts run end to end at the new paths (not run: they write to testnet).
- The generated `web/src/data/demo.json` and the synced site pages carry new provenance paths (`fixtures/batch-settlement/testnet/...`); their numbers are unchanged.

## Out of scope
Toolchain unification (M5), merging `channel/` into `contracts/` (M12), dedupe of wire types (M11).
