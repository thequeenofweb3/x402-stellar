# XST-002: relay-mesh moves in
Tier: B        Milestone: M2        Date: 2026-11-28
Approved by the user: not required (Tier B). `pnpm install` approved by the user on 2026-11-28 ("pnpm install what is needed").

## Goal
Move relay-mesh into x402-stellar unchanged in behaviour: the same packages, contracts, scripts and evidence, the same dependency versions and the same test results. The only changes are the path rewrites MIGRATION.md lists, plus SPDX headers as a separate header-only step.

## Acceptance criteria
- [ ] 9 packages under `packages/` byte-identical to the source before the header step (67 files); `contracts/` byte-identical (excluding `target/`); `docs/relay-mesh/evidence/` byte-identical.
- [ ] `pnpm install --frozen-lockfile` succeeds from relay-mesh's own lockfile, which stays byte-identical (same dependency versions).
- [ ] Typecheck exit 0; vitest 11 files / 105 tests pass. This equals the baseline run in the source at 15:18 on 2026-11-28.
- [ ] `cargo test` in `contracts/`: 24 tests pass (4 + 18 + 2), equal to the baseline.
- [ ] Rebuilt Wasm hashes equal the Wasm deployed on testnet, fetched read-only on 2026-11-28 and equal to the pre-move builds in the extras backup: batch-router `a0098a2d…`, registry `86e4b61c…`, simple-account `73eb0039…`. This shows the header step changed no contract bytes.
- [ ] **Added during the ticket:** `contracts/rust-toolchain.toml` pins Rust 1.97.1.
  - Finding: relay-mesh had no toolchain pin. Unpinned stable (1.99.1, released 2026-10-13, after the 2026-10-07 deploy) builds different bytes (`0793aafd…`, `3fcebdf3…`, `f0ba0cca…`) from the original, header-free source.
  - A scratch build with 1.97.1 reproduced the deployed bytes exactly.
  - The pin matches batch-settlement's `rust-toolchain.toml`, so both Cargo workspaces use one Rust version from now on.
- [ ] Path rewrites done:
  - `scripts/relay-mesh/lib.ts`: `ROOT` `../..`; state in `.cache/relay-mesh/`; contract ids in `config/testnet/relay-mesh.json`.
  - `e2e.ts`: OpenZeppelin key path.
  - `board-check.ts`: evidence path.
  - `agent-cli.ts` and the conformance `cli.ts`: keys path.
  - Help strings and `.env.example`.
- [ ] Root `package.json` carries relay-mesh's scripts (paths updated, `mcp:smoke` removed: its target never existed) and `check:relay-mesh`. `tsconfig.relay-mesh.json` and `vitest.config.ts` are scoped to the 9 packages.
- [ ] SPDX header on every relay-mesh `.ts/.rs/.js/.css/.html` file (71). Shebangs stay on line 1; the HTML header goes after the doctype.
- [ ] `bash scripts/check.sh` exits 0.
- [ ] Source project untouched.

## Files in scope
`packages/*` (9 relay-mesh packages), `contracts/` (including the new `rust-toolchain.toml`), `scripts/relay-mesh/`, `docs/relay-mesh/`, `config/testnet/relay-mesh.json`, `.env.example`, `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `tsconfig.relay-mesh.json`, `vitest.config.ts`, `MIGRATION.md`, `TASKS.md`, `MILESTONES.md` status, `work/XST-002/`.

## Gates touched
- G-SECRETS: `.relaymesh/` not copied. Only contract ids are copied, to `config/testnet/`. Keys will live in `.cache/relay-mesh/` (gitignored); `check.sh` refuses `.relaymesh/`.
- G-VALUE: no network writes in this ticket (no e2e or testnet run).

## Evidence to collect
- baseline logs (source) vs new logs: typecheck, vitest counts, cargo test counts
- `cmp` of lockfiles; byte-identity diffs; Wasm hashes after rebuild
- `bash scripts/check.sh` exit 0

## What these checks cannot catch
- Whether the testnet scripts (`setup:testnet`, `e2e`, `contracts:deploy`, `registry:demo`, `board:check`) still work end to end after the path rewrites. Nothing in this ticket runs them, because they need testnet writes and throwaway keys. Their first run is in M7/M10, or in an explicit smoke run the user approves.
- `deploy-contracts.ts` writes `config/testnet/relay-mesh.json` with mode 0600 (via `saveJson`). That is harmless for a tracked file of ids, but noted.
- The vitest suite uses embedded PGlite only; the Postgres variant (`test:pg`) was not run.

## Out of scope
Batch-settlement (M3), the Stellar SDK 17 port and toolchain unification (M5), CI (M6).
