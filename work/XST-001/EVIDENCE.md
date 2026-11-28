# Evidence: XST-001 (Backup and monorepo scaffold, Tier B)
Tree hash: 34988c319a3577f3b1fea4a3d676e185ef3c4d585ca4d96f5b941f966f3b90d5 (no git; sha256 over all files of `x402-stellar/` except `work/XST-001/logs/` and `work/XST-001/EVIDENCE.md`; 42 files)
Last edit: 2026-11-28 13:39:30Z (14:39:30 +0100; CONTRACT.md and REVIEW-combined.md)     Verifier run: 2026-11-28 13:40:08Z to 13:42:14Z
Tree-hash command (run from `x402-stellar/`):
`find . -type f ! -path './work/XST-001/logs/*' ! -path './work/XST-001/EVIDENCE.md' -print0 | LC_ALL=C sort -z | xargs -0 sha256sum | sha256sum | cut -d' ' -f1`
Source-tree hash (relay-mesh + x402-batch-settlement, command from the contract's step 5): 304419b0c3cd5e687e4808b21f850794aa0cbcae36a1024488d5ec424de23c66, equal to `source-hash-before.txt` and `source-hash-after.txt`.
All commands ran under `set -o pipefail`. Logs are in `work/XST-001/logs/`; exact commands and start times (UTC) are in `work/XST-001/logs/verify-times.txt`. B = `stellar-institutional-kit/backups`; V = the scratchpad folder `xst001-verify/run-1795873240/`.

| # | Command | Exit | Start (UTC) | Log |
|---|---|---|---|---|
| 1 | `bash scripts/check.sh` | 0 | 13:40:08 | work/XST-001/logs/01-check.log |
| 2a | `cd B && sha256sum -c x402-stellar-pre-merge-2026-11-28.tar.gz.sha256` | 0 (OK) | 13:40:08 | logs/02-sha-main.log |
| 2b | `cd B && sha256sum -c x402-stellar-extras-2026-11-28.tar.gz.sha256` | 0 (OK) | 13:40:09 | logs/02-sha-extras.log |
| 2c | `tar -tzf <main> \| wc -l` | 0 (277) | 13:40:09 | logs/02-count-main.log |
| 2d | `tar -tzf <extras> \| wc -l` | 0 (52) | 13:40:11 | logs/02-count-extras.log |
| 2e | `tar -tzf <main> \| grep -E '(^\|/)(node_modules\|target\|\.cache\|\.relaymesh\|dist\|\.astro)/'` | 1 (no match) | 13:40:11 | logs/02-main-forbidden.log |
| 2f | `tar -tzf <main> \| grep -E '(^\|/)\.env' \| grep -v '\.env\.example$'` | 1 (no match) | 13:40:14 | logs/02-main-env.log |
| 3a | source file list (contract exclusions, LC_ALL=C sort) | 0 (277 lines) | 13:40:23 | logs/03-src-list.log |
| 3b | `tar -tzf <main> \| LC_ALL=C sort` | 0 (277 lines, 0 directory entries) | 13:40:24 | logs/03-tar-list.log |
| 3c | `diff 03-src-list.log 03-tar-list.log` | 0 (IDENTICAL) | 13:40:40 | logs/03-diff.log |
| 4a | extract main tarball into V/main | 0 | 13:40:40 | logs/04-extract-main.log |
| 4b | extract extras tarball into V/extras | 0 | 13:40:42 | logs/04-extract-extras.log |
| 4c | `grep -raE '(^\|[^A-Z2-7])S[A-Z2-7]{55}([^A-Z2-7]\|$)' .` in V/main | 1 (none) | 13:40:42 | logs/04-seed-main.log (0 bytes) |
| 4d | same in V/extras | 1 (none) | 13:41:03 | logs/04-seed-extras.log (0 bytes) |
| 4e | `grep -raF -f ../relay-mesh/.relaymesh/oz-testnet-api-key .` in V/main | 1 (none) | 13:41:04 | logs/04-key-main.log (0 bytes) |
| 4f | same in V/extras | 1 (none) | 13:41:04 | logs/04-key-extras.log (0 bytes) |
| 5 | source tree hash (contract command) | 0 | 13:41:04 | logs/05-hash.log (equals before) |
| 6 | negative tests of check.sh, 7 cases (`logs/06-neg.sh.txt`) | 0 (7 of 7 as expected) | 13:41:23 | logs/06-negative-tests.log |
| 6b | extra negative test: seed in `work/*/logs/` (expect 1) | 0 (got 1) | 13:42:05 | logs/06b-extra-negative.log |
| 8 | tree hash of `x402-stellar/` (command above) | 0 | 13:42:14 | logs/08-tree-hash.log |

`sha256sum -c work/XST-001/tests.lock` is not applicable: Tier B, no tests.lock exists for this ticket.

## Red run (before implementation)
None. Tier B scaffold ticket with no code under test; the verifier was not started before implementation, so no red run exists.

## Negative tests of scripts/check.sh (item 6)
Copies of `scripts/check.sh` in throwaway folders under the scratchpad, fake seed `S` + 55 `A`. Permissions restored after each case (a final scan found no unreadable directory left).

| Case | Expected | Got | Output (seed masked) |
|---|---|---|---|
| 3,000 files + seed file | 1 | 1 | `possible Stellar secret seed in: ./seed.txt` |
| seed file next to a mode-000 file | 1 | 1 | `grep: ./locked.txt: Permission denied` / `seed scan failed (grep exit 2)` |
| `.relaymesh/` next to a mode-000 dir | 1 | 1 | `find: ./lockdir: Permission denied` / `secret path scan failed (find error)` (stopped on the find error, not on the `.relaymesh` name; both paths lead to 1) |
| `.env.local` | 1 | 1 | `secret-bearing path present: ./.env.local` |
| seed in `packages/x/src/logs/run.txt` | 1 | 1 | `possible Stellar secret seed in: ./packages/x/src/logs/run.txt` |
| only `.env.example` | 0 | 0 | `all checks passed` |
| `packages/a/package.json`, root package.json without `check:*` | 1 | 1 | `packages exist but the root package.json defines no check:<part> script` |
| (extra) seed in `work/XST-9/logs/run.txt` | 1 | 1 | `possible Stellar secret seed in: ./work/XST-9/logs/run.txt` |

## Acceptance criteria (CONTRACT.md)
1. Backup tarball plus `.sha256`, `sha256sum -c` passes, no forbidden dirs, no `.env` other than `.env.example`, source files present with matching count: MET. Rows 2a, 2e, 2f, 3c (277 = 277, identical sorted lists). The `.sha256` files hold bare file names, so the check must run from the backups folder.
2. No Stellar seed in the backup: MET. Rows 4c, 4d (exit 1; extras checked too). Binary files were scanned with `-a`. The scan proves only the absence of the `S`+55 base32 pattern.
3. Root files `package.json`, `pnpm-workspace.yaml`, `.nvmrc`, `.gitignore`, `LICENSE` (Apache-2.0 text), `NOTICE`, `README.md`, `TASKS.md`: MET. All present (listing, tree hash file count 42). Content read, not linted.
4. `scripts/check.sh` syntax-checks scripts, runs secrets scan, runs TS/contracts/channel checks when present and says "skipped" otherwise, exits 0 on the empty scaffold: MET for the scaffold (row 1: exit 0, three "skipped" lines). The "runs the TS, contracts and channel checks when they exist" branches were exercised only for the TS branch with no `check:*` script (row 6, case 7, exit 1). The pnpm and cargo branches have not run (nothing to run).
5. ADR-0001, `MIGRATION.md`, `docs/GATES.md`, `docs/AGENT_GUIDE.md`, `docs/CONVENTIONS.md` copied with a provenance line, CLAUDE.md points at the local copies: MET. The three docs equal the kit files except line 1 (diff of lines 2 onward: 0 lines; line 1 is the provenance comment). `CLAUDE.md:8` names `docs/AGENT_GUIDE.md`, `docs/GATES.md`, `docs/CONVENTIONS.md`. ADR-0001 quotes the 2026-10-31 amendment of kit ADR-0002 (the quoted sentence "Independence is between projects, not inside them." is present in the kit ADR). MIGRATION: every top-level entry of both source trees (277 files) is covered by a row, checked by reading the 03-src-list against the tables; this is a manual comparison, not a mechanical one.
6. Source projects untouched (same file count and tree hash before and after): MET for the tree hash (row 5 equals before and after; same hash implies the same file list). The file count before was not recorded separately; 277 files is the count now.

## Review claims (REVIEW-combined.md, "Resolution" column)
Confirmed by a run in this session:
- H1: 3,000 files + seed, seed + unreadable file, `.relaymesh` + unreadable dir all exit 1 (row 6).
- M1: a package folder without a root `check:*` script fails (row 6, case 7).
- L1: `.env.local` exits 1; only `.env.example` exits 0.
- L2: only `./work/*/logs` is pruned from the path scan (read in check.sh); a seed in `work/*/logs/` and in `packages/x/src/logs/` both exit 1; the seed scan uses `grep -I` and so skips binary files (stated by the Lead as unscanned).
- L3: extras tarball exists, checksum OK, 52 entries, no seed and no API key (rows 2b, 2d, 4d, 4f). The 52 are 1 `contracts.json`, 3 `.relaymesh/logs`, 44 `.cache/{gh,upstream,owc}` files and 4 Wasm files.
- L4: `.gitignore` ignores `contracts/**/test_snapshots/` and leaves `channel/` snapshots tracked; lockfile and `.gitignore` rows exist in MIGRATION.
- L5, L6 (as described in MIGRATION; check.sh runs `cargo test` for `contracts/` and fmt, clippy, test for `channel/`, which matches batch-settlement's own `check.sh`), L7 (NOTICE wording), L8 (README "Goal (not built yet)"; package.json "Planned"), L9 (provenance line names the kit paths), L11 (ADR quote). All read in the final tree.
- M2: the cited file:line locations in the source projects exist and contain what MIGRATION says: `relay-mesh/scripts/lib.ts:9-12`, `e2e.ts:84,631,632`, `deploy-contracts.ts:28,32`, `lib.ts:199`, `agent-cli.ts:9`, `conformance/src/cli.ts:36`, `board-check.ts:244-291` (writes to `docs/evidence/`), batch-settlement `demo-lib.ts:32-34`, `e2e.ts:42-44`, `spike.ts:25-26`, `demo-session.ts:10`, `lint.ts:7`, `check.sh:7`, `build-wasm.sh:5`, `web/scripts/build-data.ts:8`, `web/test/data.test.ts:9`, `site/scripts/sync.mjs:7,31,35,36`. Also confirmed: `mcp:smoke` points at a missing file; 68 `.ts`/`.rs` files in relay-mesh; 19 channel `test_snapshots` files; 6 PNGs plus 3 logs in `relay-mesh/docs/evidence/`; the channel Wasm hash starts `a49bb422`.
- L10: hash files are in `work/XST-001/`; the command is recorded above.
- M5 (disclosure): `CLAUDE.md:8`, `.claude/agents/security-reviewer.md`, `claims-auditor.md` use `docs/GATES.md`; `docs/GATES.md` equals the kit file apart from line 1.

Not confirmed (no run can confirm them now):
- M1 (first half): "each part registers `check:<part>` at the root". Nothing is registered yet (root `package.json` only has `check:all`); this is a plan for M2 and M3.
- M3 and M4 are plans for M2 ("Fixed in plan"): `.relaymesh/` moving to `.cache/relay-mesh/`, tsconfig/vitest globs scoped to 9 packages. MIGRATION says so, but no code has moved, so nothing can be run.
- M2: "contradiction removed" (row 35 vs line 63 of the earlier MIGRATION). I do not have the earlier text. I read the final MIGRATION and found no contradiction, but I did not diff it against anything.
- M5: that the hooks in `x402-stellar/.claude/` were not loaded in the session. Not checkable from the tree.
- L2/L3: "re-tested" runs by the Lead are not reproduced in the Lead's `check-after-fixes.log`; I re-ran the equivalent cases myself (row 6) instead.
- L7: "SPDX headers scheduled in M2" is recorded in MIGRATION, not testable now.
- Before-and-after file count of the source projects: only the hash was recorded.

## Testnet evidence
None. No network access in this ticket (Tier B, no gate G-VALUE action).

## Not run, and why
- Any TypeScript check (`pnpm`): no `packages/` yet; check.sh printed "no packages yet, skipped". `pnpm` and `node` were not exercised, except in the failing case 7 of the negative tests.
- `cargo` checks for `contracts/` and `channel/`: not moved in yet; "skipped".
- `sha256sum -c work/XST-001/tests.lock`, conformance-suite self-test: no tests.lock and no conformance suite exist.
- Testnet runs, scoreboard: not part of this ticket.
- Restore of the backups into the original place (only extraction into a scratch folder and a scan): not asked for.
- Scan of `x402-batch-settlement/.cache/*-keys.json` contents against the backups: not run (the instruction was not to print them, and the exclusion is established by the file list in rows 2e, 3c and the extras listing, which has no `*-keys.json`).
- Claims audit, results review, user sign-off: other roles.

## What a green result here does not establish
- That the backup restores into a working project (no restore-and-build was run; the `.cache`, `.relaymesh` and `target` contents are by design missing, and relay-mesh's `.relaymesh/testnet.json` keys are not recoverable from it).
- That the project holds no secret of any other form (API key strings in tracked files, other-chain keys, passwords). The seed scan looks for the Stellar `S`+55 pattern; the API-key scan covers only the single OpenZeppelin key file, and only in the two tarballs.
- That binary files are free of seeds in the repo: check.sh skips them (`grep -I`); my tarball scan did read binaries with `-a`.
- That the `.env`-name refusal is complete (`.env` and `.env.*` other than `.env.example` are refused; other credential file names, such as `*.pem`, `credentials.json`, are not).
- That `check.sh` is correct for the future branches (pnpm run of `check:*`, cargo workspaces): they have never run, since there is nothing to run. A green result on the empty scaffold says only that the scan and syntax parts work.
- That MIGRATION's target layout works for every import path or that its list of rewrites is complete; M2 and M3 find that out.
- That the source projects are untouched since the hash was first taken, beyond the one hash comparison at this time (a change that reverted itself would not show).
- That the user has accepted the protected-file edits (`CLAUDE.md`, two agent files, `docs/GATES.md`): still listed for the user in CONTRACT.md.
