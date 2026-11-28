# Evidence: XST-002 (relay-mesh moves in)
Tree hash: 4bf69c81e2d1a28b0a1284f24a7cbe19cf7b2a92a9e39cfc67fd41e551c6fbd3 (201 files, sha256 of sha256sums; see "Tree hash command")
Last edit: 2026-11-28 16:47:56 (`scripts/relay-mesh/e2e.ts` 16:47:55.99, `MILESTONES.md` 16:47:46, `REVIEW-combined.md` 16:47:56; `typecheck-after-review.log` at 16:47:14 predates the e2e.ts edit, so only row 1 typechecks the final e2e.ts)     Verifier run: 2026-11-28 16:48:27 to 16:50:31 (WAT, +01:00)
No git in this repo. No `tests.lock` exists for XST-002 (Tier B, move ticket, no new tests).

| # | Command (all run with `set -o pipefail`) | Exit | Start | Log |
|---|---|---|---|---|
| 1 | `bash scripts/check.sh` | 0 | 16:48:27 (ended 16:50:00) | work/XST-002/logs/verify-check.log (+ .exit, .start, .end) |
| 2 | `cmp pnpm-lock.yaml ../relay-mesh/pnpm-lock.yaml`; `cmp node_modules/.pnpm/lock.yaml pnpm-lock.yaml` (read only; no install run) | 0 / 0 | 16:48:32 | logs/verify-lockfile.log |
| 3a | `sha256sum contracts/target/wasm32v1-none/release/*.wasm` | 0 | 16:50:09 | logs/verify-wasm.log |
| 3b | `rustc --version` in `contracts/`; read-only `stellar contract fetch --network testnet` x3 + sha256sum | 0 / 0 | 16:49:30 | logs/verify-testnet-fetch.log |
| 4a | per-file compare of `packages/` (67 files) and `contracts/` (excl. target, rust-toolchain.toml; 100 files total) against `../relay-mesh`, SPDX line stripped; run before check.sh | 0 | 16:48:40 | logs/verify-byteidentity.log |
| 4b | same compare repeated after check.sh (cargo rewrites `test_snapshots/`) | 0 | 16:50:16 | logs/verify-byteidentity-after-check.log |
| 4c | `diff -r docs/relay-mesh/evidence ../relay-mesh/docs/evidence` | 0 (empty) | 16:48:40 / 16:50:16 | same logs |
| 4d | `scripts/relay-mesh/*.ts` vs `../relay-mesh/scripts/*.ts`, SPDX stripped | 0 | 16:48:57 | logs/verify-scripts-diff.log, verify-scripts-diff-full.log |
| 5 | `grep -rn '\.relaymesh' scripts/relay-mesh packages/*/src`; grep for `oz-testnet-api-key`/`OZ_KEY_FILE`; config key check; secret-path `find` | grep 1 (no match) | 16:49:07 | logs/verify-secrets.log |
| 6 | source-tree hash from `projects/` (exact command from the brief) | 0 | 16:49:17 | logs/verify-source-hash.log |
| 7 | SPDX coverage, package.json / tsconfig / vitest config inspection, claim greps | 0 | 16:49:52, 16:50:31 | logs/verify-structure.log, verify-claims.log |
| 8 | tree hash | 0 | 16:50:24 | logs/verify-treehash.log, verify-treefiles.txt |

## 1. check.sh result (exit 0, "== all checks passed")
- Shell syntax, secrets scan (G-SECRETS), TypeScript (`pnpm run check:relay-mesh` = typecheck then vitest), Rust all passed.
- vitest: `Test Files 11 passed (11)`, `Tests 105 passed (105)` (baseline 15:18: 11 / 105). Typecheck exit 0 (inside the chain; also `logs/typecheck-after-review.log` 16:47).
- cargo test (`contracts/`): `test result: ok. 4 passed` (batch_router), `18 passed` (registry), `2 passed` (simple_account) = 24; 0 failed. Equals baseline.
- The run took about 1.5 minutes because the Rust and vitest work was warm (compiled artifacts in `contracts/target` reused). It is a real run of the tests, but cargo did not rebuild from scratch.
- `channel/` skipped (not moved in yet).

## 2. Lockfile
- `cmp pnpm-lock.yaml ../relay-mesh/pnpm-lock.yaml` exit 0; both sha256 `ccbffcce...880f`.
- `node_modules/.pnpm/lock.yaml` is byte-identical to the root `pnpm-lock.yaml` (written 15:22:12 by the approved `pnpm install --frozen-lockfile`, log `logs/pnpm-install.log`). `pnpm install` was NOT re-run by the Verifier.
- Root `package.json` dependencies, devDependencies and `pnpm.overrides` equal relay-mesh's (diff empty).

## 3. Wasm
| Contract | Rebuilt (`contracts/target`, built 16:07, pinned rustc 1.97.1) | Deployed on testnet (fetched read-only 16:49) | Expected |
|---|---|---|---|
| batch_router | a0098a2d279e6a43f0ecccb33b2f4a337a44a67985479e172ae495ec23a6c17a | same | same |
| registry | 86e4b61c403988f4c07e17adf7bd8b8e1e0c007c34575d8eb2a30bf4b94fe70b | same | same |
| simple_account | 73eb00394bba96419bff1e70b14e314ff9046eb383334e9996c2e10212b78e5d | same | same |
- `contracts/target/.rustc_info.json`: `rustc 1.97.1 (8bab26f4f 2026-07-14)`. `rustc --version` and `cargo --version` run in `contracts/` report 1.97.1 (the `rust-toolchain.toml` pin).
- Build log `contract-build-1971.log` last written 16:07:28; latest `.rs` edit under `contracts/` is 15:27:11 (`simple-account/src/lib.rs`, SPDX step). Wasm files are newer than every `.rs` file.
- Testnet ids from `config/testnet/relay-mesh.json`, fetched with `stellar contract fetch --network testnet` (read only; scratch files in the session scratchpad `xst002-verify/`).
- The Wasm was not rebuilt by the Verifier (the 16:07 artifacts were hashed). check.sh does not rebuild Wasm.

## 4. Byte identity
- `packages/` 67 files + `contracts/` (excl. target and `rust-toolchain.toml`): 100 files compared. 38 identical, 60 differ only by the single SPDX line, 2 differ by more than SPDX:
  - `packages/conformance/src/cli.ts` lines 32, 36: `.relaymesh/testnet.json` to `.cache/relay-mesh/testnet.json` (keys path; named in CONTRACT).
  - `packages/demo/src/agent-cli.ts` line 9: same keys path rewrite (named in CONTRACT).
- Nothing in the source missing from the destination (reverse check empty).
- `diff -r docs/relay-mesh/evidence ../relay-mesh/docs/evidence`: empty. `docs/relay-mesh/{conformance,membership,trust-model-memo}.md` identical to source; `README.md` differs (the "Moved" banner added at the top; see discrepancy D1).
- `scripts/relay-mesh/` differs from source `scripts/` only by: `lib.ts` (ROOT `../..`, STATE_DIR `.cache/relay-mesh`, CONTRACTS_FILE `config/testnet/relay-mesh.json`); `e2e.ts` (OZ key from `OZ_API_KEY` only, unused imports dropped, skip message; F1); help strings in `admin-multisig.ts`, `deploy-contracts.ts` (F2); `board-check.ts` evidence paths; `setup-testnet.ts` comment; header comment on `deploy-contracts.ts` (F4). `multisig.ts` and `registry-demo.ts` identical after SPDX strip.
- SPDX: all 71 `.ts/.rs/.js/.css/.html` files outside node_modules/target/work have it within the first 3 lines (70 under packages/contracts/scripts/relay-mesh plus `vitest.config.ts`). Shebangs of the 6 CLI files remain on line 1; `packages/mesh/public/index.html` has it on line 2 after the doctype.

## 5. Secrets
- `grep -rn '\.relaymesh' scripts/relay-mesh packages/*/src`: no match (exit 1).
- `oz-testnet-api-key` appears only in `scripts/check.sh` (the refusal list), docs/MIGRATION text, work notes, and one stale line in `docs/relay-mesh/README.md:379` (see D1). No code reads such a path; `OZ_KEY_FILE` no longer exists.
- `config/testnet/relay-mesh.json` keys: `network, batchRouter, registry, deployedAt, simpleAccount` (exactly the five required, order differs). Mode is 0644 on disk, contract ids only.
- Secret-path `find` (`.relaymesh`, `oz-testnet-api-key`, `.env`, `.env.*`, `*.secret`, `*.key`): none. No `.cache/` directory exists. Nothing under `../relay-mesh/.relaymesh/` was read or printed.

## 6. Source untouched
`projects/` source hash now = `304419b0c3cd5e687e4808b21f850794aa0cbcae36a1024488d5ec424de23c66`, equal to `work/XST-001/source-hash-before.txt`, `XST-001/source-hash-after.txt` and `XST-002/source-hash-after.txt`. No file differed, so no backup extraction was needed.

## 7. Acceptance criteria
| Criterion | Result | Evidence |
|---|---|---|
| 9 packages (67 files), contracts, evidence byte-identical before header step | MET | Section 4: only SPDX and two named keys-path rewrites; evidence diff empty; 9 dirs, 67 files |
| frozen-lockfile install succeeded; lockfile byte-identical | MET (install not re-run; recorded earlier) | Section 2, `pnpm-install.log`, cmp exit 0, node_modules lock equals root lock |
| Typecheck exit 0; vitest 11 files / 105 tests | MET | verify-check.log: 11 passed (11), 105 passed (105); equals baseline |
| cargo test 24 (4+18+2) | MET | verify-check.log result lines |
| Wasm hashes equal deployed and pre-move builds | MET | Section 3 (deployed fetched again 16:49; equal to expected values). The "pre-move builds in the extras backup" were not re-opened by the Verifier |
| `rust-toolchain.toml` pins 1.97.1 | MET | file content; rustc 1.97.1 in `contracts/` |
| Path rewrites done (lib.ts, e2e, board-check, agent-cli, conformance cli, help strings, .env.example) | MET | Section 4; `.env.example` lines 6, 13, 70 |
| Root package.json scripts, `mcp:smoke` removed, `check:relay-mesh`; tsconfig and vitest scoped to 9 packages | MET | `mcp:smoke` present in source line 29, absent here; `check:relay-mesh` present; tsconfig include lists the 9 packages plus `scripts/relay-mesh`; vitest include lists the 9 |
| SPDX on all 71 files; shebangs line 1; HTML after doctype | MET | Section 4 |
| `bash scripts/check.sh` exits 0 | MET | verify-check.exit = 0 |
| Source project untouched | MET | Section 6 |

## 8. REVIEW-combined.md "Resolution" claims
| Id | Claim | Result |
|---|---|---|
| F1 | e2e reads `OZ_API_KEY` from env only; file fallback and unused imports removed; skip message, `.env.example`, README note, MIGRATION updated | CONFIRMED (e2e.ts diff; `.env.example:70`; README banner line 4; MIGRATION line 51). The body of README line 379 still names the old file (D1) |
| F2 | help strings say `scripts/relay-mesh/...` | CONFIRMED (`admin-multisig.ts:100`, `deploy-contracts.ts:9`) |
| F3 | MIGRATION says lockfile copied unchanged; MILESTONES M2 names `docs/relay-mesh/evidence/` | CONFIRMED (MIGRATION:49, MILESTONES:141) |
| F4 | note in deploy script header comment; behaviour unchanged | CONFIRMED (3 comment lines added; no code change in diff) |
| F5 | EVIDENCE.md written by Verifier | CONFIRMED (this file) |
| F6, F7 | forward items for M3/M5 | Not applicable to this ticket; not checked as done. `pnpm.overrides` `@stellar/stellar-sdk: 16.4.1` is still present, as the review states |

## Discrepancies and notes
- D1 (low, docs only): `docs/relay-mesh/README.md` lines 31, 379 and 466 still say `.relaymesh/` and `.relaymesh/oz-testnet-api-key`. The banner at the top of the file says these moved and the key is env-only, and the file is declared "as it was". Not a code path and not a G-SECRETS breach, but the body contradicts the F1 resolution if read alone.
- D2 (note): `cargo test` rewrote `contracts/*/test_snapshots/*.json` during check.sh (new mtimes at 16:49:55-16:50:00). Contents are byte-identical to the source (row 4b). `contracts/target/` is not part of the tree hash.
- D3 (note): the last edits (`e2e.ts` 16:47:55) came before the Verifier run start (16:48:27), so every row is from the final tree. The earlier `typecheck-after-review.log` (16:47:14) is older than that e2e.ts edit and is not counted as evidence for it; the check.sh typecheck at 16:48 is.

## Tree hash command
Run in the project root, output in `logs/verify-treehash.log`, file list in `logs/verify-treefiles.txt`:
`find . \( -name node_modules -o -name target -o -path ./work/XST-002/logs \) -prune -o -type f ! -path ./work/XST-002/EVIDENCE.md -print | LC_ALL=C sort | xargs -d '\n' sha256sum | sha256sum`
Result `4bf69c81e2d1a28b0a1284f24a7cbe19cf7b2a92a9e39cfc67fd41e551c6fbd3` (201 files). Excludes node_modules, target (any directory named so), the Verifier logs and this file.

## Not run, and why
- `pnpm install --frozen-lockfile`: instructed not to (the earlier approved install is logged in `pnpm-install.log`).
- `pnpm test:pg` (Postgres variant): needs a Postgres server; out of scope in CONTRACT.
- `setup:testnet`, `e2e`, `contracts:deploy`, `registry:demo`, `admin:multisig`, `board:check`: need testnet writes, throwaway keys, a browser; no network writes in this ticket (G-VALUE).
- A fresh Wasm rebuild (`contracts:build`): not run in the Verifier pass; the 16:07 build artifacts were hashed.
- `sha256sum -c tests.lock`: no `tests.lock` exists (no red phase for a move).
- Conformance suite self-test: no case changed.
- Sabotage or negative runs of the check.sh scan: not part of this ticket (done in XST-001).
- Comparison of Wasm against the "pre-move builds" in the extras backup: not re-opened.

## What a green result here does not establish
- That the moved testnet scripts (`setup:testnet`, `e2e`, `contracts:deploy`, `registry:demo`, `admin:multisig`, `board:check`) run end to end after the path rewrites. No script was executed beyond a typecheck; `e2e.ts` OZ-key handling changed and was only typechecked.
- That the Postgres store path works (PGlite only).
- That the contracts are correct or audited: the Wasm equals what is deployed, and 24 unit tests pass; nothing more.
- That the docs are accurate about paths: D1 above, and the README body was kept as it was.
- That the whole x402-stellar tree is clean of secrets beyond the patterns `check.sh` scans (the seed regex and path names); `node_modules` and `target` are not scanned.
- That a fresh checkout reproduces: the green run reused warm `node_modules` and `contracts/target`.
- That the dependency overrides are safe for batch-settlement (F6, M3).
