# Evidence: XST-003
Tree hash: `31ac58e14b795cb472e28b611db88821d36b26f057305c591ec24aec2b6423bc` (sha256 over every file's sha256, no git; command below; 381 files)
Last edit (Implementer, last non-generated file): 2026-11-28 17:26:20 (`site/src/content/docs/guides/run-the-demo.mdx`)     Verifier run: 2026-11-28 17:30:48 to about 17:50 (+01:00)

Tree-hash command, run from the project root (excludes `node_modules`, `target`, `dist`, `.astro`, `work/XST-003/logs`, `work/XST-003/EVIDENCE.md`):

    find . \( -name node_modules -o -name target -o -name dist -o -name .astro -o -path ./work/XST-003/logs \) -prune -o -type f ! -path ./work/XST-003/EVIDENCE.md -print | LC_ALL=C sort | xargs -d '\n' sha256sum | sha256sum | cut -d' ' -f1

Every command ran with `set -o pipefail`. There is no `tests.lock` for this ticket (a move, no new tests), so `sha256sum -c` does not apply. No conformance cases changed, so no suite self-test.

| # | Command | Exit | Start | Log |
|---|---|---|---|---|
| 1 | `bash scripts/check.sh` | 0 | 17:30:48 (ended 17:38:08, 7 m 20 s) | `work/XST-003/logs/verify-check.log` (+ `.start`, `.exit`) |
| 2 | `sha256sum channel/target/wasm32v1-none/release/sik_x402_batch_settlement_channel.wasm` (not rebuilt) | 0 | after #1 | `logs/verify-misc.log` |
| 3 | per-path mapping of source `../x402-batch-settlement` to the new tree (python3 -I, sha256) plus `diff -u` of every non-identical file | 0 | after #1 | `logs/verify-mapping.tsv`, `logs/verify-diffs.log` |
| 4 | lockfile structure comparison against `logs/old-lockfiles/root-before.yaml`, `readlink -f node_modules/@modelcontextprotocol/sdk`, package-level comparison | 0 | after #1 | `logs/verify-lockfile.log`, `logs/verify-relaymesh-packages.log` |
| 5 | `find` for `.cache` / `*-keys.json`; `grep -rInE` seed regex over moved folders | find: empty; grep: 1 (no match) | after #1 | `logs/verify-misc.log`, `logs/verify-seed.out` (0 bytes) |
| 6 | the exact source-hash `find ... \| sha256sum` from `projects/` | 0 | after #1 | `logs/verify-misc.log` |
| 8 | tree-hash command above | 0 | last | `logs/verify-treehash.txt` |

## 1. check.sh (exit 0)
Syntax, secrets scan and SDK split pass. The SDK lines are: `.`, `packages/stellar`, `packages/facilitator` = 16.4.1; `packages/scheme-batch-settlement`, `web` = 17.4.0.

| Item | Expected | This run | Source's own check (`baseline-check.log`) | XST-002 `check.log` |
|---|---|---|---|---|
| relay-mesh vitest | 11 files / 105 tests | 11 / 105 | n/a | 11 / 105 |
| batch-settlement lint | ok | `lint ok` | `lint ok` | n/a |
| package typecheck + tests | 35 | tsc clean, 35 pass, 0 fail | 35 pass | n/a |
| web typecheck, tests, build | 3 tests, build ok | tsc clean, 3 pass, vite built | 3 pass, built | n/a |
| site build | 10 pages | `10 page(s) built`, Complete | 10 pages | n/a |
| `contracts/` cargo | 4 + 18 + 2 | 4 / 18 / 2 passed | n/a | 4 / 18 / 2 |
| `channel/` cargo (fmt, clippy `-D warnings`, test) | 19 | 19 passed | 19 passed | n/a |

Equal to both references, apart from timings and build durations. "All checks passed" was printed.
Note: `cargo test` in `channel/` rewrote the 19 `test_snapshots/*.json`. They are byte-identical to the source's (see #3, all `yes`).

## 2. Channel Wasm
`a49bb4224ffc3467c3945b3277e451e5498d2020cc828b11e23733aa6ef38537`, equal to the recorded testnet deployment hash. PASS.
The file dates from 17:18:06, before the last script edits. Only `lib.rs` feeds the Wasm and it is unchanged (only `test.rs` differs); not rebuilt, as instructed.

## 3. Per-path mapping (`logs/verify-mapping.tsv`)
- Source enumeration (excluding `node_modules`, `dist`, `.astro`, `target`, `.cache`): 149 files.
- 4 intentionally absent: `.gitignore`, `pnpm-lock.yaml`, `web/pnpm-lock.yaml`, `site/pnpm-lock.yaml`. Confirmed absent in the new tree (replaced by the root lockfile and root `.gitignore`).
- 145 present: 120 byte-identical, 25 differ. No unmapped file and no extra file in any moved folder.
- Note: CONTRACT says "147 source files". The earlier `src.sha` has 147 lines (it lacked `.gitignore` and the root lockfile but held the web/site lockfiles). By path, the 145 mapped files plus 4 absent equal 149. Not a content discrepancy; the criterion's "147" and "identical" wording is loose.

Every non-identical file, with its `diff` in `logs/verify-diffs.log`. All 25 are classified; no unclassifiable difference (no FAIL).

| File (source path to new) | Class |
|---|---|
| `README.md` to `docs/batch-settlement/README.md` | README "moved" note (+10 lines, rest identical) |
| `contracts/channel/src/test.rs` | path rewrite: vector path |
| `scripts/build-wasm.sh`, `scripts/check.sh` | path rewrite: contract workspace and part paths (named in CONTRACT) |
| `scripts/lint.ts` | path rewrite: walks part folders from the repo root (named in CONTRACT) |
| `scripts/demo-lib.ts`, `scripts/e2e.ts`, `scripts/spike.ts`, `scripts/demo-session.ts` | path rewrite: fixtures, Wasm, keys (`.cache/batch-settlement/`); `demo-lib.ts` header comment also fixed (L4) |
| `scripts/demo-server.ts` | comment-only path fix (L4) |
| `src/encoding.ts`, `test/vectors.test.ts` | comment path fix (L4); `vectors.test.ts` also the vector-path rewrite |
| `web/scripts/build-data.ts`, `web/test/data.test.ts` | path rewrite: fixtures folder |
| `web/src/App.tsx`, `web/src/lib/data.ts` | UI provenance label fix (L3) |
| `web/src/data/demo.json` | regenerated output: two `fixture` path strings only, numbers unchanged |
| `site/scripts/sync.mjs` | path rewrite (new folders) plus comment/label strings |
| `site/src/content/docs/index.mdx` | provenance label fix (L3) |
| `site/src/content/docs/guides/run-the-demo.mdx` | site guide fix (L4: paths, commands, 34 to 35 tests, `.cache/batch-settlement/`) |
| `site/src/content/docs/evidence/measurements.mdx`, `evidence/spike-01.md`, `reference/interfaces.md`, `spec/binding.md`, `spec/field-mapping.md` | regenerated by `sync.mjs` (source-path and provenance strings only) |

## 4. Lockfile
- Override block is exactly `'@x402/stellar@2.28.0>@stellar/stellar-sdk': 16.4.1` and `follow-redirects: 1.16.2`. PASS.
- Root importer `@modelcontextprotocol/sdk` is `1.32.1(zod@3.25.76)`. PASS.
- The only `follow-redirects` entries (packages and snapshots) are `@1.16.2`; no 1.16.1. PASS.
- relay-mesh's 9 importer blocks (`packages/{conformance,demo,facilitator,gateway,mcp,mesh,protocol,stellar,store}`) are textually identical to `root-before.yaml`. PASS.
- Root importer diff vs `root-before.yaml`: only the added `zod: 3.25.76` and vitest's `(@types/debug)(jiti)(lightningcss)(yaml)` optional-peer suffix (same vitest 3.2.7). PASS.
- On disk, `node_modules/@modelcontextprotocol/sdk` resolves to `.pnpm/@modelcontextprotocol+sdk@1.32.1_zod@3.25.76/...`, whose `zod` is 3.25.76. PASS.
- Observation (not a failure): a stale, unlinked directory `.pnpm/@modelcontextprotocol+sdk@1.32.1_zod@4.6.7` remains from an earlier install. The lockfile has no such variant.
- Packages-level: all 240 old relay-mesh `packages:` keys are present and unchanged except `follow-redirects@1.16.1`, replaced by 1.16.2 (the M1 fix). Snapshots changed: `axios@1.20.0` (its `follow-redirects` pin, 1.16.1 to 1.16.2) and 3 vitest-family snapshot suffixes (vite, vite-node, vitest, @vitest/mocker optional peers). The contract line "relay-mesh's 240 locked packages are all unchanged" is therefore true for 239 and true by key for follow-redirects (deliberate bump).

## 5. Secrets (G-SECRETS)
No `.cache` directory and no `*-keys.json` anywhere outside `node_modules`/`target` (find output empty). The seed regex over `packages/scheme-batch-settlement channel fixtures/batch-settlement drafts/batch-settlement docs/batch-settlement web site` (excluding `node_modules`, `target`, `dist`, `.astro`) exits 1, zero bytes. `check.sh`'s own secrets step also passed. PASS.

## 6. Source untouched
Hash from the exact command: `304419b0c3cd5e687e4808b21f850794aa0cbcae36a1024488d5ec424de23c66`. `work/XST-001/source-hash-before.txt` and `work/XST-003/source-hash-after.txt` hold the same value. PASS.

## 7. Acceptance criteria and REVIEW-combined resolutions
| Item | Result | Evidence |
|---|---|---|
| Files copied, identical content, no build dirs | Confirmed, with the wording caveat | #3: 145 present, 120 identical, 25 classified rewrites, 4 intended absences; no extras. No `node_modules`/`dist`/`target`/`.astro`/`.cache` copied |
| Layout | Confirmed | package, `scripts/` inside it, `channel/`, `fixtures/`, `drafts/`, `docs/batch-settlement/` (with 3 screenshots), `web`, `site` in `pnpm-workspace.yaml` |
| Path rewrites, no other code change | Confirmed | all 25 diffs read; all are path/label/comment lines, `check.sh`/`lint.ts` re-rooting, the README note or regenerated output |
| Override narrowed | Confirmed | #4 |
| batch-settlement and web on SDK 17.4.0; `@x402/stellar` on 16.4.1 | Confirmed | check.sh SDK lines |
| relay-mesh locked packages unchanged | Confirmed except the intended `follow-redirects` bump | #4 |
| Baseline equality (19, lint, 35, 3, site 10) | Confirmed | #1 table |
| Wasm hash | Confirmed | #2 |
| relay-mesh 105 + 24 tests, check.sh exit 0 | Confirmed | #1 |
| Source untouched | Confirmed | #6 |
| M1 root `follow-redirects` override | Confirmed | #4 |
| M2 root `zod: 3.25.76` | Confirmed | #4 |
| L1 SDK-split check in `check.sh` | Confirmed | check.sh lines 3 to 8 of the log (it passes on the real tree; its failure path was not exercised) |
| L2 per-path hashes and rewrite list | Confirmed | `verify-mapping.tsv`, #3 (25 files, of which 18 are the code and script rewrites) |
| L3 UI provenance labels | Confirmed | `App.tsx`, `data.ts`, `index.mdx` diffs; the run-the-demo path |
| L4 comments and site guide | Confirmed | diffs in `demo-lib`, `demo-server`, `encoding`, `vectors.test`, `sync.mjs`, `run-the-demo.mdx`. `docs/batch-settlement/{DEMO,TESTING,DEPLOY}.md` remain byte-identical to the source (old commands kept, deferred to M6 as stated) |
| L5 `packages/*/scripts/*.sh` in the syntax loop | Confirmed | `scripts/check.sh` loop reads it; ran clean |
| Gates: no testnet writes | Confirmed | none run |

## Red run (before implementation)
Not applicable: a move ticket with no new tests and no `tests.lock`. The "red" equivalent is the source's own baseline (`logs/baseline-check.log`).

## Testnet evidence
None. No testnet run was made.

## Not run, and why
- `e2e`, `spike`, `demo:serve`, `demo:session`: they write to testnet (G-VALUE). So whether the moved scripts run end to end at their new paths is unproven; they were only read in diff and syntax-checked.
- Wasm rebuild: not needed, the file existed and its hash matches.
- `sha256sum -c tests.lock`, conformance self-test: no such artefacts for this ticket.
- `pnpm audit`: M6 (XBS-031).
- Comparison of web and site direct dependencies against the old `web.yaml`, `site.yaml` and `package.yaml` lockfiles: not run in this verification (the contract states them as exact and unchanged; only the relay-mesh importers and root were compared).

## What a green result here does not establish
- Transitive dependency drift (from CONTRACT). The direct dependencies of web and site are exact and unchanged. Joining one lockfile moved about 10 indirect web packages and about 50 indirect site packages by patch or minor versions. Two are majors, pulled in by parents: `sitemap` 9 to 10 and `sisteransi` 1 to 2. Builds and tests pass; byte-identical web or site output is not claimed. `follow-redirects` is pinned to 1.16.2. A full `pnpm audit --prod` is M6. This run did not re-measure the drift counts.
- That the testnet scripts run at the new paths (see above).
- The generated `web/src/data/demo.json` and the synced site pages carry new provenance paths; their numbers are unchanged (diffs show path strings only).
- Behavioural equality of the web UI and site pages beyond their build and tests passing, and of the batch-settlement `check.sh` (rewritten to run from the package folder) beyond the root `check:batch-settlement` equivalent that was run. The package's own `scripts/check.sh` itself was not executed.
- Anything about the docs under `docs/batch-settlement/` still holding old-path commands (M6).
