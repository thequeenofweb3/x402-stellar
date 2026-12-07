<!-- SPDX-License-Identifier: Apache-2.0 -->
# Migration map

Where each source project lands. Source paths are relative to `stellar-institutional-kit/projects/`. Status is `planned` until the move is done and the part's checks pass here, then `done (M#)`.

**Backups** (in `stellar-institutional-kit/backups/`, each with a `.sha256` file next to it), taken 2026-11-28 before anything moved (XST-001):
- `x402-stellar-pre-merge-2026-11-28.tar.gz`: all 277 source files of both projects.
- `x402-stellar-extras-2026-11-28.tar.gz`: 52 non-secret files outside the source trees. It holds:
  - `.relaymesh/contracts.json` (ids only) and `.relaymesh/logs/`;
  - batch-settlement's upstream spec and prior-art snapshots (`.cache/{gh,upstream,owc}`);
  - the four built Wasm files whose hashes are on testnet. The channel's is `a49bb422…`, matching the recording.

**Never copied:**
- `target/` (relay-mesh contracts 1.8 GB, batch-settlement 2.5 GB) and every `node_modules/`.
- `.relaymesh/`: testnet keys, the OpenZeppelin testnet API key and run logs (G-SECRETS). Only the contract ids in `.relaymesh/contracts.json` are re-entered as config in M2.
- `.cache/`: runtime throwaway keys and cached deployment.
- Built output: `web/dist/`, `site/dist/`, `site/.astro/`.

## Layout rule

Code goes in `packages/` (TypeScript), `contracts/` (main Cargo workspace) or `channel/` (the channel contract's own workspace until M12). Everything else a part owns goes under a folder named after the part, so two parts never share a path:

| What | Where |
|---|---|
| project docs (SPEC, ARCHITECTURE, TASKS, ...) | `docs/<part>/` |
| recorded evidence and screenshots | `docs/<part>/evidence/`, `docs/<part>/screenshots/` (byte-identical) |
| fixtures and recorded runs | `fixtures/<part>/` (byte-identical) |
| part-level scripts | `scripts/<part>/` |
| outreach drafts (DRAFT, NOT SENT) | `drafts/<part>/` |
| testnet contract ids (no keys) | `config/testnet/<part>.json` |

The part names are `relay-mesh` and `batch-settlement`. Shared by the project: `scoreboard/` (target and opt-out lists, user-edited only), `work/<ticket>/` (contracts, reviews, evidence), `research_notes/`.

## relay-mesh (M2)

| Source | Target | Status |
|---|---|---|
| `relay-mesh/packages/{protocol,stellar,facilitator,gateway,conformance,mesh,store,mcp,demo}` | `packages/*` (names `@relay-mesh/*` unchanged) | done (M2, XST-002) |
| `relay-mesh/contracts/` (`Cargo.toml`, `Cargo.lock`, `registry`, `batch-router`, `simple-account`) | `contracts/` (same workspace, lockfile kept; `rust-toolchain.toml` added, pinning Rust 1.97.1, which rebuilds the deployed testnet Wasm byte-identical) | done (M2, XST-002) |
| `relay-mesh/scripts/*.ts` | `scripts/relay-mesh/` (`ROOT` and the other paths listed below rewritten) | done (M2, XST-002) |
| `relay-mesh/package.json` scripts and dependencies | merged into the root `package.json`, names unchanged (`e2e`, `conformance`, `node:start`, ...), plus `check:relay-mesh`; the `@stellar/stellar-sdk` 16.4.1 override is still global and gets scoped to the relay-mesh packages in M3 | done (M2, XST-002) |
| `relay-mesh/tsconfig.json`, `vitest.config.ts` | `tsconfig.relay-mesh.json`, `vitest.config.ts` at the root until M5 | done (M2, XST-002) |
| `relay-mesh/pnpm-workspace.yaml` (`onlyBuiltDependencies: esbuild`) | merged into the root `pnpm-workspace.yaml` | done (M2, XST-002) |
| `relay-mesh/.env.example` | `.env.example` (root) | done (M2, XST-002) |
| `relay-mesh/README.md` | `docs/relay-mesh/README.md` | done (M2, XST-002) |
| `relay-mesh/docs/{conformance,membership,trust-model-memo}.md` | `docs/relay-mesh/` | done (M2, XST-002) |
| `relay-mesh/docs/evidence/` (e2e.log, oz-conformance.log, registry-demo.log, 6 PNGs) | `docs/relay-mesh/evidence/` (byte-identical); `oz-conformance.log` later moved out of the repo (XST-007, user decision 2026-12-07: results about other teams stay private) | done (M2, XST-002) |
| `relay-mesh/.relaymesh/contracts.json` (ids only) | `config/testnet/relay-mesh.json`; `scripts/relay-mesh/lib.ts` `CONTRACTS_FILE` changed to read it | done (M2, XST-002) |
| `relay-mesh/pnpm-lock.yaml` | copied unchanged to the root and installed with `pnpm install --frozen-lockfile` (approved by the user 2026-11-28); M3 extends it | done (M2, XST-002) |
| `relay-mesh/.gitignore` | merged into the root `.gitignore` (`contracts/**/test_snapshots/` stays ignored, as relay-mesh had it) | done (M2, XST-002) |
| `relay-mesh/.relaymesh/{testnet.json,oz-testnet-api-key,logs/}` | never copied. The OpenZeppelin key is now read from `OZ_API_KEY` in the environment only (the file fallback was removed in `scripts/relay-mesh/e2e.ts`, XST-002 review F1) | n/a |

## x402-batch-settlement (M3)

| Source | Target | Status |
|---|---|---|
| `x402-batch-settlement/src/`, `test/`, `tsconfig.json`, `package.json` | `packages/scheme-batch-settlement/` (name `@sik/x402-batch-settlement` unchanged) | done (M3, XST-003) |
| `x402-batch-settlement/{Cargo.toml,Cargo.lock,rust-toolchain.toml,rustfmt.toml}`, `contracts/channel/` | `channel/` (separate Cargo workspace until M12) | done (M3, XST-003) |
| `x402-batch-settlement/scripts/` (`check.sh`, `lint.ts`, `spike.ts`, `e2e.ts`, `demo-*.ts`, `build-wasm.sh`) | `packages/scheme-batch-settlement/scripts/`. **Deviation from the layout rule:** they import `@stellar/stellar-sdk`, and from a root `scripts/` folder Node would resolve relay-mesh's SDK 16.4.1 instead of the package's 17.4.0. Their `../src` imports stay unchanged; fixtures, Wasm and keys paths were rewritten | done (M3, XST-003) |
| `x402-batch-settlement/fixtures/{testnet,vectors}` | `fixtures/batch-settlement/` (byte-identical) | done (M3, XST-003) |
| `x402-batch-settlement/drafts/` | `drafts/batch-settlement/` | done (M3, XST-003) |
| `x402-batch-settlement/web/` | `web/` (its `scripts/build-data.ts` root URL rewritten to read `fixtures/batch-settlement/`) | done (M3, XST-003) |
| `x402-batch-settlement/site/` | `site/` (its `scripts/sync.mjs` root URL rewritten to read `drafts/batch-settlement/` and `docs/batch-settlement/`) | done (M3, XST-003) |
| `x402-batch-settlement/{README,SPEC,ARCHITECTURE,MVP-PLAN,BUILD-PLAN,PITCH,DEMO,DEPLOY,RISKS,TESTING,PRIOR-ART,SOURCES,TASKS,AGENTS}.md`, `docs/{FIELD-MAPPING,SPIKE-01}.md` | `docs/batch-settlement/` (`AGENTS.md` kept for history; `ENGINEERING.md` supersedes it) | done (M3, XST-003) |
| `x402-batch-settlement/docs/screenshots/` | `docs/batch-settlement/screenshots/` (byte-identical) | done (M3, XST-003) |
| `x402-batch-settlement/pnpm-lock.yaml`, `web/pnpm-lock.yaml`, `site/pnpm-lock.yaml` | replaced by the one root lockfile (`web` and `site` join `pnpm-workspace.yaml`); versions must match the old lockfiles | done (M3, XST-003) |
| `x402-batch-settlement/.gitignore` | merged into the root `.gitignore`; the channel's 19 `test_snapshots/` stay tracked, as batch-settlement had them | done (M3, XST-003) |
| `x402-batch-settlement/.cache/` | never copied; recreated at run time in `.cache/batch-settlement/` (keys in `*-keys.json` are throwaway testnet keys); upstream snapshots kept in the extras backup | n/a |

## Known path rewrites and fixes for M2 and M3

Found by the XST-001 review (file:line in the source projects). If one is missed, a recording script writes new fixtures under `scripts/` and silently forks the recorded runs, so every one is checked in its milestone.

**relay-mesh (M2)**
- **Key and state folder.** relay-mesh keeps keys and state in `.relaymesh/`. M2 moves it to `.cache/relay-mesh/` (gitignored), the project's single place for throwaway keys (ENGINEERING section 7). `scripts/check.sh` refuses any `.relaymesh/` folder. Four places change:
  - `scripts/lib.ts:10-12` (`STATE_DIR`, `KEYS_FILE`, `CONTRACTS_FILE`);
  - `scripts/e2e.ts:84` (the OpenZeppelin key path);
  - `packages/demo/src/agent-cli.ts:9`;
  - `packages/conformance/src/cli.ts:36` (both use `process.cwd()/.relaymesh/testnet.json`).
- **`scripts/lib.ts:9`.** `ROOT = resolve(dirname(import.meta.url), "..")` becomes `"../.."`. This moves with it:
  - `deploy-contracts.ts:28,32` (Wasm dir, `cwd: contracts`);
  - `lib.ts:199` and `e2e.ts:631` (`node_modules/.bin/tsx`);
  - `e2e.ts:632` (`packages/mcp/src/cli.ts`).
- **`scripts/board-check.ts:244-291`.** Screenshots are written to `docs/relay-mesh/evidence/`, not `docs/evidence/`.
- **Contract scripts.** The `contracts:build` and `contracts:test` scripts run `cd contracts`, which stays valid at the root.
- **Root configs.**
  - `tsconfig.relay-mesh.json` and `vitest.config.ts` are scoped to the 9 relay-mesh package folders and `scripts/relay-mesh/`. Their old `packages/*` globs would sweep in `packages/scheme-batch-settlement` after M3: `node:test` files under vitest, and TS 7 syntax under TS 5.9.
  - The root registers relay-mesh's own checks as `check:relay-mesh` (`typecheck` + `vitest run`). `scripts/check.sh` fails if packages exist and no `check:<part>` script does.
- **Known issues.**
  - `package.json` script `mcp:smoke` points at `scripts/mcp-smoke.ts`, which does not exist in the source. Removed, with a note.
  - relay-mesh declares Apache-2.0 only in `contracts/Cargo.toml`. M2 adds the SPDX header to its 68 `.ts`/`.rs` files (ENGINEERING section 7) as a separate, header-only change.
  - `contracts/` keeps relay-mesh's own check (`cargo test`) until M5. `cargo fmt --check` and `clippy -D warnings` are added in M5, not in the move.

**batch-settlement (M3)**
- **Script paths.** Scripts resolve `.cache/`, `fixtures/` and `target/` from `..`. They now live in `packages/scheme-batch-settlement/scripts/`, so these become `../../../` plus the part folders. Also `test/vectors.test.ts:21` and `channel/contracts/channel/src/test.rs:492` (the vector file; found during M3):
  - `scripts/demo-lib.ts:32-34`, `e2e.ts:42-44`, `spike.ts:25-26`, `demo-session.ts:10`;
  - `lint.ts:7` (root);
  - `check.sh:7` and `build-wasm.sh:5` (`cd "$(dirname "$0")/.."`).
- **Wasm path.** `target/wasm32v1-none/...` becomes `channel/target/wasm32v1-none/...`.
- **Source imports.** `../src/*` imports stay unchanged, because the scripts stay in the package.
- **Web app.** `web/scripts/build-data.ts:8` and `web/test/data.test.ts:9` read `fixtures/testnet/`, which becomes `fixtures/batch-settlement/testnet/`.
- **Docs site.** `site/scripts/sync.mjs:7,31,35-36` reads `SPEC.md`, `drafts/` and `fixtures/testnet/`. These become `docs/batch-settlement/SPEC.md`, `drafts/batch-settlement/` and `fixtures/batch-settlement/testnet/`.
- **Checks.** The root registers batch-settlement's own checks as `check:batch-settlement` (lint, typecheck and test of the package, plus web typecheck/test/build and site build), as its `scripts/check.sh` did.

## One toolchain (M5, XST-005)

- **One `@stellar/stellar-sdk`: 17.4.0.** The relay-mesh packages and the root moved from 16.4.1; batch-settlement's `^17.3.0` is pinned to 17.4.0. The `@x402/stellar@2.28.0>@stellar/stellar-sdk` override is gone: `@x402/stellar` 2.33.0 depends on `@stellar/stellar-sdk ^17.4.0`, so it shares the workspace's copy. `scripts/check.sh` checks every package that imports the SDK and fails if the install holds a second SDK or TypeScript version.
- **`@x402/core` and `@x402/stellar`: 2.28.0 to 2.33.0** (in `packages/demo`, used by `interop.ts` and `agent.ts`). The client API relay-mesh calls (`createEd25519Signer`, `ExactStellarScheme`, `createPaymentPayload`, `HTTPFacilitatorClient`) has the same signatures.
- **XDR port.** relay-mesh's SDK call sites (sources, tests and `scripts/relay-mesh/`) use the class-based XDR API, as batch-settlement already did: `.type` instead of `.switch()`, properties instead of getters, enum members without `()`, `bigint` for 64-bit values, `toXdr`/`fromXdr`, and rebuilt entries where 16.x mutated XDR in place. SDK byte results are `Uint8Array`; relay-mesh's own helpers keep their `Buffer` return types.
- **Legacy auth credentials kept.** stellar-sdk 17 asks simulation for CAP-71 `addressV2` credentials by default. `buildExactPayment` (`packages/stellar/src/payment.ts`) and the multisig `propose` (`scripts/relay-mesh/multisig.ts`) pass `useUpgradedAuth = false`, so they still produce the legacy `address` entries they produced under 16.x. The SDK documents this flag as a no-op from protocol 28. The facilitator already accepts both arms, and the payload hash now comes from the SDK's `buildAuthorizationEntryPreimage`, which handles both. The facilitator does not check a V2 signature offline: `checkPayerSignature` returns "unchecked" for `addressV2` entries, so only the enforcing-mode simulation in verify checks that signature. This matters because the official `@x402/stellar` 2.33.0 client sends `addressV2` entries.
- **One TypeScript: 7.0.2** (root moved from 5.9.3).
- **One test runner: vitest 3.2.7.** `packages/scheme-batch-settlement` and `web` moved from `node:test`: each test file changed only its `test` import, and each package has a `vitest.config.ts` (60 s per-test limit, as at the root). Test names and counts are unchanged (relay-mesh 105, batch-settlement 35, web 3). vitest brings vite 7.3.7 for itself; `web` still builds with vite 8.3.6.
