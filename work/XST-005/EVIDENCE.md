# Evidence: XST-005 (One toolchain, Tier B)

Tree hash: HEAD `02d260c7e5f964b87609e85453e7f0a20191503b` plus uncommitted changes. sha256 over the per-file sha256 list of 301 tracked and untracked, non-ignored files (this file excluded): `d73d6a1544113d8931d7cbe9c1571e7f71f2e90acceb763be0614a6afa5d1553`. The same value before `check.sh` (00:19), after it (00:23) and at the end (00:50). Lists: `logs/verify-treefiles-{before,after-check,final}.txt`; git status: `logs/verify-tree-final.log`.
Last edit: 2026-12-06 00:15:45 (`MIGRATION.md`; `signers-v2.test.ts` 00:15:22). Verifier run: 2026-12-06 00:19 to 00:52 (+01:00).

**Short result:** `check.sh` and the Wasm comparison pass. The testnet e2e run **failed at step 12** and was not re-run. One of my extra test runs had one timing failure under heavy load. The ticket is not marked done.

## Commands run by the Verifier (all with `set -o pipefail`)

| # | Command | Exit | Start | Log (under `work/XST-005/`) |
|---|---|---|---|---|
| 1 | `bash scripts/check.sh` | 0 | 00:19:30 (ended 00:22:38) | `logs/verify-check.log` (+ `.start`, `.end`, `.exit`) |
| 2 | `cd contracts && CARGO_TARGET_DIR=<empty dir> CARGO_BUILD_JOBS=4 nice -n 10 stellar contract build` | 0 | 00:23:12 | `logs/verify-wasm-contracts-build.log` |
| 3 | same in `channel/` with `--package sik-x402-batch-settlement-channel` | 0 | after #2 (both ended 00:46:59) | `logs/verify-wasm-channel-build.log` |
| 4 | `sha256sum` of the four built files, compared with the recorded hashes | match | 00:46:59 | `logs/verify-wasm-hashes.log`, `verify-wasm-compare.log` |
| 5 | `git diff --exit-code HEAD -- fixtures contracts channel`; `git status --porcelain` on the same | 0, empty | after #1 | `logs/verify-unchanged.log` |
| 6a | `vitest run --reporter=verbose` (root), while the build in #2 was running | **1** (109 of 110) | 00:24:04 | `logs/verify-vitest-relay-mesh-verbose.log` |
| 6b | the same in `packages/scheme-batch-settlement` and in `web` | 0 / 0 | after 6a | `logs/verify-vitest-{bs,web}-verbose.log` |
| 6c | full root suite again, after the builds had ended | 0 (110 of 110) | 00:47:14 (ended 00:49:59) | `logs/verify-vitest-relay-mesh-verbose-2.log` |
| 7 | test names now against the baseline logs; search for skipped tests | none missing | after 6c | `logs/verify-names-compare.log` |
| 8 | `pnpm view @x402/core version`, same for `@x402/stellar` (read-only npm query) | 0 | 00:23:22 | `logs/verify-x402-versions.log` |
| 9 | Stellar secret-seed pattern over `work/XST-005` | 1 (no match) | 00:50 | `logs/verify-secrets-logs.log` |

No `tests.lock` exists for XST-005 (Tier B), so `sha256sum -c` does not apply.

## check.sh result (exit 0, "== all checks passed")

| Item | Baseline (`logs/baseline-check.log`) | This run |
|---|---|---|
| relay-mesh vitest | 11 files / 105 tests | 12 files / 110 tests passed (105 baseline + 5 new in `signers-v2.test.ts`) |
| batch-settlement package | lint, typecheck, 35 | lint ok, typecheck, 4 files / 35 passed |
| web | 3, build | typecheck, 3 passed, build ok |
| docs site | built | 10 pages built |
| `contracts/` cargo test | 4 + 18 + 2 | 4 + 18 + 2 = 24 passed, 0 failed |
| `channel/` fmt, clippy `-D warnings`, test | 19 | 19 passed |
| `@stellar/stellar-sdk` | 16.4.1 and 17.x split | 17.4.0 in all 9 checked folders, one installed version |
| TypeScript | 5.9.3 and 7.0.2 | 7.0.2, one installed version |

Syntax and secrets steps passed. Rust used warm compiled artifacts (the contract sources are unchanged).

## The one failed test run (6a)

- `packages/gateway/test/gateway.test.ts` > "probes the fallback while the primary's probe is still timing out", line 122: `expected 16294.707804 to be less than 14495.083303`.
- It passed in `check.sh` (#1) and in the full re-run (6c).
- Neither `packages/gateway` nor this test is changed by the ticket.
- Probable cause, not proven: machine load. Load average was about 25 on 4 cores shortly after, my release Wasm build and other processes were running, and the suite took 266 s (98 s in #1). 6c ran at load about 18 to 19 and passed.
- The test asserts the order of two timed events, so it can be flaky on a loaded machine.

## Wasm hashes (criterion: unchanged)

Clean builds into empty target folders outside the repo. rustc 1.97.1 (pinned), stellar CLI 25.2.0.

| Contract | Built now | Recorded | Match |
|---|---|---|---|
| batch_router (1646 B) | `a0098a2d279e6a43f0ecccb33b2f4a337a44a67985479e172ae495ec23a6c17a` | XST-002 (deployed, fetched 2026-11-28) | yes |
| registry (25626 B) | `86e4b61c403988f4c07e17adf7bd8b8e1e0c007c34575d8eb2a30bf4b94fe70b` | XST-002 (deployed, fetched 2026-11-28) | yes |
| simple_account (4074 B) | `73eb00394bba96419bff1e70b14e314ff9046eb383334e9996c2e10212b78e5d` | XST-002 (deployed, fetched 2026-11-28) | yes |
| channel (16564 B) | `a49bb4224ffc3467c3945b3277e451e5498d2020cc828b11e23733aa6ef38537` | XST-003 (recorded testnet deployment) | yes |

`fixtures/`, `contracts/` and `channel/` (40 tracked files) have no difference from HEAD after all runs. Deployed Wasm was **not** fetched again from testnet.

## Test names and test changes

- relay-mesh: all 105 baseline names present; 5 new. batch-settlement 35 and web 3: same names. No `.skip`, `.only` or `.todo` found (the one grep hit is a data field named `skip`).
- I read the diff of the changed test files: `node:test` imports became `vitest`, and SDK 17 XDR call forms replaced 16.x ones. I saw no assertion removed or loosened. In `settle.test.ts` the fake error result is now a real XDR object.
- The baseline logs were recorded by the Implementer before the change; I did not rebuild the old tree.

## Red run

Not applicable (Tier B move of toolchain; no locked tests).

## Testnet evidence (run by the Implementer; NOT re-run, no testnet access by the Verifier)

RPC endpoint: `https://soroban-testnet.stellar.org`. I did not check any hash below against the chain. The logs carry no tree hash; by file times, no production source changed after the e2e start (later edits: `signers-v2.test.ts`; `web/src/data/demo.json` was regenerated with identical content).

### `pnpm e2e`: **FAILED**, exit 1 (`logs/e2e.log`, 2026-12-05 23:55:25 to 00:00:54)

`E2E FAILED: no payments were batched: 3 transactions for 3 payments`. `payments attempted 11, dropped 0, reached step 12`. Node B: `batch of 3 not formed: batch fee 3980116 exceeds ceiling`.

| Step | What | Result in the log |
|---|---|---|
| 01 | start nodes, mesh, resource server | ok |
| 02 | conformance node A | 29/29; settlements `a5f77c7a1fc31ce655570b4f8d0891fe9ad0ef25c7e66d704e88d10f52fb7248`, `9f931173fab09f861151fda368addc595ef6814a402c3e068f9b65bdb5a81bdb` |
| 03 | conformance node B, joins on probation | 29/29; settlements `e26b6bcfde350ee021d4a8ca062884da971aa50efacd8c1154fc8c87684bd65b`, `f93cee2a12ee6e7ce06794637085ff0fbb7d1ed1e6bbe3cd7a5f0a5ebf165022` |
| 04 | official `@x402` client interop | ok, `a4608a9dfd3cd3ebda34cb8798518ce65419e3a8c4205303fb0e7f2dbd66c9c4`, `dd8bd402705f4d4f7c7fbfd0912fc2cca9472ac1a3dd104e37d64e3cf6a59384` |
| 05 | paid request | ok, `2ff23421cdedea157b083b888e6b8832e3ce3bb85b7d9c50543f25827a137f52` |
| 06 | node B promoted | ok |
| 07 | primary killed | ok, `d9617b440a684cb3d04f2f81ff585b5bc4e473b7621c107cb388774954c8e329`, `9ad7520b4f084379f7133ace2f9ffa2ccee03e6d2f187c0548c6a3663b5be70b`, `e8f1f7d14640f7a0fa0a78ceaf852d58ebcf6ef40fd9be49045f91e28b063e40` |
| 08 | primary frozen | ok, `5dd1f3bfb086c106c26c19ba9b8a360acaee089e619edde09d91dd9d878f0a47` |
| 09 | mesh down | ok, `85785dcf79ac515fc99bdce7ff740931b560a62e1e2753ec35b177d9e661f161` |
| 10 | settles then dies | ok, charged once, `ff3e7c45b5410ef3147b30ac49eb7267b13e053a16632f27df3eaf56ac0033ea` |
| 11 | OZ hosted fallback | **skipped** (`OZ_API_KEY` not set) |
| 12 | batching | **FAILED** |
| 13 | payer shapes (multisig, contract account) | **not reached** |
| 14 | MCP `x402.pay_via_mesh` | **not reached** |
| 15 | mesh API and health board | **not reached** |

Cause of step 12: `logs/testnet-contract-ttl.log` (latest ledger 6097610) shows the batch router and simple-account instance and code entries expired (`liveUntil 0`). That an expired router explains the high fee is an **inference** by the Implementer and reviewer. The e2e log itself says only that the fee exceeded the ceiling. Batching has not been seen to work on SDK 17, so an SDK cause is not ruled out by a run.

Same log: the registry is live until ledger 6107589, about 10,000 ledgers after that reading. **Estimate** at about 5 s per ledger: roughly 14 hours after 2026-12-06 00:01, after which registry steps would be affected too.

### Other Implementer testnet runs

- `logs/interop-credential-arms.log`: official `@x402/stellar` 2.33.0 client succeeded with `sorobanCredentialsAddressV2` (ledgers 6097567, 6097569, 6097570); relay-mesh's `buildExactPayment` with `sorobanCredentialsAddress` (ledgers 6097555, 6097563). It has no tx hashes, and no script or command that produced it is saved.
- `logs/multisig-payer-check.log` (script `multisig-payer-check.ts`, 00:03): 2-of-3 setup `6ef1c4a8b148495af8cb5872afbbc57f36fcb2d2197d974b7998f1b2ed517b94`; under-authorized proof refused (`invalid_exact_stellar_payload_simulation_failed`); valid payment settled, `5ea16b89933c4144f6be97537fab4c6d1291974ded95dd49d80f6f741eee068e`, ledger 6097628. This covers only the multisig half of step 13.
- `logs/setup-testnet.log`: throwaway accounts funded. Key file `.cache/relay-mesh/testnet.json` is mode 600 (not read).

## Acceptance criteria

| Criterion | Result | Basis |
|---|---|---|
| relay-mesh on SDK 17.x, XDR ported, override removed | Met for what is typechecked and tested; runtime of several scripts and e2e steps 12 to 15 unproven | #1; `package.json` overrides hold only `follow-redirects` |
| One TypeScript, one test runner, no test removed or weakened, counts at least baseline | Met (110 / 35 / 3) | #1, #7, diff read |
| Interop re-run against current published `@x402/core` and `@x402/stellar` | Met: installed 2.33.0 = npm latest at 00:23; interop ok in e2e step 04 (Implementer's run, inside a run that failed later) | #8, `logs/e2e.log` |
| `check.sh` exit 0 with 24 + 19 contract tests | Met | #1 |
| Contract Wasm hashes unchanged | Met | #2 to #4 |
| Wire formats and `fixtures/` unchanged | `fixtures/` unchanged: met. Wire formats: **partly shown** only (batch-settlement vectors and relay-mesh tests pass, legacy credentials observed); no byte comparison of relay-mesh payloads between SDK 16 and 17 was recorded | #1, #5 |

## Hand-off and review claims against recorded runs

I was given no separate Implementer hand-off, so I checked `MIGRATION.md` ("One toolchain") and `REVIEW-combined.md`.

| Claim | Result |
|---|---|
| One SDK 17.4.0; `@x402/stellar` 2.33.0 depends on `^17.4.0`; override gone | Confirmed |
| `useUpgradedAuth = false` in `buildExactPayment` and multisig `propose` | Confirmed in source (passed positionally). The SDK text calls the flag transitional and says not to rely on it |
| V2 signatures not checked offline (F2, F6) | Confirmed by the 5 new tests passing |
| TypeScript 7.0.2; vitest 3.2.7; vite 7.3.7 for vitest, 8.3.6 for web; only the `test` import changed in moved tests | Confirmed |
| Official client sends `addressV2` | Only the summary log above; not reproducible from a saved command |
| F1: e2e failed at step 12; batching, contract-account payer, MCP, board, OZ fallback not run | Confirmed by the logs. Wasm comparison now done |
| F3, F4 (advisories), F5 (`node.ts` lost submit response reported as "failed") | Recorded as open by the reviewer; **not checked** by me. F5 is an open correctness item against rule P1 |

## Files changed outside the contract's scope

The working tree also holds changes to `.gitignore`, `CLAUDE.md`, `TASKS.md`, `docs/batch-settlement/{PRIOR-ART,RISKS}.md`, `drafts/batch-settlement/p090-x402-3341.md`, a staged removal of `MILESTONES.md` from git (the file is still on disk and now ignored), and `work/XST-004/`. Their file times predate this ticket's contract. Keep them apart when committing XST-005.

## Not run, and why

- `pnpm e2e` and all other testnet scripts: instructed not to re-run; no testnet access or writes by the Verifier.
- e2e step 11 (OZ fallback): no `OZ_API_KEY`. Also not checked: OZ hosted facilitator with V2 credentials (F3).
- e2e steps 12 to 15: step 12 failed. Restoring or redeploying the expired contracts is the user's call. Contract-account payer: no run on SDK 17 on testnet.
- `contracts:deploy`, `registry:demo`, `admin:multisig`, `board:check`: not run on SDK 17; no log of any of them in this ticket.
- batch-settlement `e2e`, `spike`, `demo:serve`, `demo:session`: testnet writes; no log in this ticket.
- `pnpm test:pg`: needs a Postgres server.
- `pnpm install` / frozen-lockfile on a fresh checkout: not run (installed lockfile equals `pnpm-lock.yaml` by `cmp`; the Implementer's install is in `logs/pnpm-install.log`).
- `pnpm audit`, licence check: not run.
- Conformance suite self-test with honest, strict and sabotaged mocks: no such mocks exist yet, and no offline test runs `suite.ts`.
- Re-fetch of deployed Wasm from testnet: not done.
- `sha256sum -c tests.lock`: no lock file.

## What a green result here does not establish

- That relay-mesh works end to end on testnet with SDK 17. The only full e2e run failed.
- Behaviour of any testnet script or path that was not run (from CONTRACT: runtime differences in SDK 17 on paths no test covers).
- That the rewritten negative cases in `conformance/src/suite.ts` still send the intended malformed input. They ran only against our own nodes (29/29), and some accept a general simulation failure, so a wrongly built mutation could still count as rejected.
- That legacy `address` credentials will keep being returned by simulation.
- That the contracts are correct: the Wasm is unchanged and unit tests pass, nothing more. DEMO-ONLY, testnet only, unaudited.
- That the test suite is stable on a loaded machine (see 6a).
- That a fresh checkout reproduces these results: warm `node_modules` and Rust test artifacts were used (the Wasm builds were from empty target folders).
