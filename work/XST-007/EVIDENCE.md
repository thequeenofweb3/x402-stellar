# Evidence: XST-007

## 007a

### Red run

Tree hash: `ecc74e96f74ceb7aea8aa28ff9882409fcdc9fe2` plus uncommitted changes. `git status --short | wc -l` = 9. The list is in `work/XST-007/logs/007a-red-tree.txt`.
Last edit to locked test files: `records.test.ts` 2026-12-07T15:04:47Z; `tests.lock` written 2026-12-07T15:09:03Z.
Verifier run: 2026-12-07T15:09:32Z (after the last edit).
`packages/conformance/src/` at run time held `cli.ts`, `index.ts` and `suite.ts`. There was no `records.ts`, and no `planCases` anywhere in `src/`.

| # | Command (run with set -o pipefail) | Exit | Start (UTC) | Log |
|---|---|---|---|---|
| 1 | `sha256sum -c work/XST-007/tests.lock` | 0 | 2026-12-07T15:09:32Z | work/XST-007/logs/007a-red-tests-lock.log |
| 2 | `pnpm exec vitest run packages/conformance/test/records.test.ts` | 1 (expected non-zero) | 2026-12-07T15:09:32Z | work/XST-007/logs/007a-red-vitest.log |
| 3 | `pnpm exec tsc -p tsconfig.relay-mesh.json --noEmit` | 1 (expected non-zero) | 2026-12-07T15:09:45Z | work/XST-007/logs/007a-red-tsc.log |

Exit codes and start times: `work/XST-007/logs/007a-red-exits.txt`.

**1. tests.lock:** All 3 locked files report OK: `records.test.ts`, `fixtures/records/base.yaml` and `fixtures/records/quotes.yaml`.

**2. vitest:** Summary: `Test Files 1 failed (1)`, `Tests 89 failed | 35 passed (124)`.

- **Why the tests fail:** All 89 failures show the same message: `Cannot find module '../src/records.ts' imported from .../records.test.ts` (`uniq -c` = 89). The log has no SyntaxError, ReferenceError, TypeError or transform error (grep count 0). The test file was parsed and collected, and 124 tests ran.
- **Failing tests by group:**
  - required fields (SPEC 1.2): 24
  - level_source rules (SPEC 1.3, 1.4): 24
  - security_rule (SPEC 1.7): 22
  - loader: unscored records (SPEC 1.8): 15
  - an unscored record never yields PASS or FAIL (SPEC 1.8): 3
  - the 29 records load and match the CLI list (SPEC 1.4): 1
- **About `planCases`:** The 3 SPEC 1.8 plan tests call `recordsApi()` before `planApi()` (test lines 511/512, 530/531, 538/539). They fail on the `records.ts` import, so the assertion `suite.ts must export planCases` was not reached in this run (0 hits in the log). `planCases` is also absent from `src/`, so that assertion would fail next. Its red state is inferred, not observed.
- **Passing tests by group (35):**
  - required fields (SPEC 1.2): 1. The required-field list from SPEC 1.2 is non-empty and covers the contract minimum.
  - level_source rules (SPEC 1.3, 1.4): 2. The fixture quotes occur verbatim in their snapshots, and `endpoint-purpose` is used only by the two cases in user ruling 12.
  - quote and hash in the 29 records (SPEC 1.5), read from the data: 30. One test checks file count, names and unique ids. 29 tests each check one record: `quote_sha256` matches and the quote is a verbatim substring of its snapshot.
  - the 29 records load and match the CLI list (SPEC 1.4): 2. `pnpm conformance --list --profile mesh` and `--profile x402` print exactly the matching record ids.
- **Why these 35 pass before implementation:** They read only the case-record data in `packages/conformance/cases/` and the existing CLI. The contract lands that data before the code. They do not use `records.ts`. They are data checks that already pass, not red tests.

**3. tsc:** 1 error:
`packages/conformance/test/records.test.ts(103,24): error TS2307: Cannot find module '../src/records.ts' or its corresponding type declarations.`
There are no other errors. The `suite.ts` import goes through `as unknown as Partial<PlanApi>`, so a missing `planCases` export gives no tsc error.

**Verdict:** The red run is valid. Every failure comes from the missing `packages/conformance/src/records.ts`, as the contract states. No failure comes from a syntax or typo error in the locked test file, and the locked files match `tests.lock`.

### Not run, and why
- `bash scripts/check.sh`: not part of the red step and not asked for. It belongs to the Verify step on the final tree.
- Conformance suite self-test (honest, strict and sabotaged mocks): this is the red step, so there is no implementation to test yet. 007a changes how cases are loaded, not case behaviour. The self-test is due at Verify.
- Testnet runs: 007a has no testnet evidence item, and none were run.

### What a green result here does not establish
- The red run shows only that the tests fail for lack of `records.ts`. It does not show that each assertion would catch a wrong implementation.
- The `planCases` assertion was not reached, so its red state is inferred.
- The 35 passing data checks show that the record files are consistent with the snapshots and with the current CLI list. They do not show that the quoted clauses are the right ones for each case.

### Green run

Tree hash: HEAD `ecc74e96f74ceb7aea8aa28ff9882409fcdc9fe2` plus uncommitted changes (`git status --porcelain` = 16 lines, listed in `work/XST-007/logs/007a-green-tree.txt`). sha256 over the content of `git ls-files -z --cached --others --exclude-standard`, sorted (LC_ALL=C), minus `work/XST-007/logs/` (366 files; per-file sums in the same log): `cf2662d6d6c094e7a401bd94a0d77c7725a722ae7c5a1f1bcb3afea00422fe6f`. This hash was taken before this subsection was appended, so it covers the earlier text of this file. The same hash without anything under `work/XST-007/`: `4f842b4d83cfef4e663189222a76711eeb21fccbcc69f764f5862511b34bfaec`.
Last edit: 2026-12-07T16:04:32Z (`work/XST-007/REVIEW-claims.md`, the newest mtime of any changed or untracked file). Outside `work/XST-007/`, the newest is 2026-12-07T16:04:19Z (`NOTICE`, `docs/relay-mesh/conformance.md`). Re-checked after the runs, at 16:08:29Z: no newer mtime.
Verifier run: 2026-12-07T16:04:46Z to 16:08:09Z. It started after the last edit.

| # | Command (run with set -o pipefail) | Exit | Start (UTC) | Log |
|---|---|---|---|---|
| 1 | `bash scripts/check.sh` | 0 | 2026-12-07T16:04:46Z (end 16:07:28Z) | work/XST-007/logs/007a-green-check.log |
| 2 | `sha256sum -c work/XST-007/tests.lock` | 0 | 2026-12-07T16:07:38Z | work/XST-007/logs/007a-green-tests-lock.log |
| 3 | `pnpm exec vitest run packages/conformance` | 0 | 2026-12-07T16:07:38Z (end 16:08:01Z) | work/XST-007/logs/007a-green-vitest-conformance.log |
| 4 | `pnpm --silent conformance --list --profile mesh` | 0 | 2026-12-07T16:08:04Z | work/XST-007/logs/007a-green-list-mesh.log |
| 5 | `pnpm --silent conformance --list --profile x402` | 0 | 2026-12-07T16:08:09Z | work/XST-007/logs/007a-green-list-x402.log |

Exit codes and start times: `work/XST-007/logs/007a-green-exits.txt`. The id comparison: `work/XST-007/logs/007a-green-list-compare.txt`.

**1. check.sh:** The log ends with `== all checks passed`. Counts per part:
- relay-mesh (`check:relay-mesh`: tsc, then vitest): `Test Files 14 passed (14)`, `Tests 393 passed (393)`. Of these, 283 are `packages/conformance`: `records-review.test.ts` 159 and `records.test.ts` 124. The other 12 files hold 110 tests.
- batch-settlement: `Test Files 4 passed (4)`, `Tests 35 passed (35)`. Floor 35.
- web: `Test Files 1 passed (1)`, `Tests 3 passed (3)`. Floor 3.
- contracts/ (cargo test): 4 + 18 + 2 = 24 passed, 0 failed. Floor 24.
- channel/ (fmt, clippy -D warnings, test): 19 passed, 0 failed. Floor 19.
- Other steps: shell syntax ran. The secrets scan ran. Claims: the self-test reported 49 cases as expected; 88 files clean, with 3 allowed legacy hits from `scripts/claims-allow.txt`. Links: 40 links in 84 Markdown files resolve; 4 links point into upstream and are not checked. SDK versions: one `@stellar/stellar-sdk` 17.4.0 and one `typescript` 7.0.2.
- **Upstream spec snapshot unchanged:** The step header `== Upstream spec snapshot unchanged (XST-007)` is at log line 9, followed by the links step. It runs `sha256sum --quiet -c SHA256SUMS` in `docs/scoreboard/spec-snapshot/` under `set -euo pipefail`, so it prints nothing on success. A mismatch would have stopped the script before the next step. It passed.

**2. tests.lock:** All 5 locked files report OK: `records.test.ts`, `records-review.test.ts`, `fixtures/records/base.yaml`, `fixtures/records/quotes.yaml` and `fixtures/records/review-quotes.yaml`.

**3. vitest packages/conformance alone:** `Test Files 2 passed (2)`, `Tests 283 passed (283)`: records-review 159, records 124. This is the same count as inside check.sh.

**4. List vs case files:** The mesh profile prints 29 ids and the x402 profile prints 22. `packages/conformance/cases/` holds 29 `*.yaml` files plus `schema.json`. Each file name equals its `id:` field. The sorted mesh list is identical to the 29 file names. The sorted x402 list is identical to the 22 records whose `profile` is not `mesh` (all 22 are `core`; the other 7 are `mesh`).

### Not run, and why
- **Testnet and conformance runs:** none. Ruling 13 says no conformance run is recorded before 007b. 007a has no testnet evidence item.
- **`board:check`:** needs a browser and testnet.
- **Suite self-test (honest, strict and sabotaged mocks):** the mocks and `selftest.test.ts` come in 007d. 007a adds records and loading only. The contract's "0 uncaught sabotages" item cannot be checked yet.
- **Implementer hand-off claims:** not in the material given to this run, so none were compared. This run records only what it observed.

### What a green result here does not establish
- Everything in the contract's "What these checks cannot catch". In short:
  - shared misreadings between the mocks, the probes and the suite;
  - one moment per target;
  - special-casing;
  - the local budget ledger;
  - the gate trusting the user;
  - security probes are black-box;
  - wrong reason, still a pass;
  - `quote_sha256` does not detect later spec changes;
  - control timing;
  - the API-key canary covers only our outputs;
  - mislabelled `security_rule` records.
- The verdict code still follows the suite 1.0.0 rules until 007b (ruling 13). A record's `expected` items and level are not yet what decides a case's verdict.
- The data checks show that the quotes match the pinned snapshot and the ids match the CLI. They do not show that each quoted clause is the right one for its case.
- A passing test shows that its own assertions hold. It does not show that each assertion would catch a wrong implementation. No mutation testing was run.
- The snapshot step proves only that the local copies match their own `SHA256SUMS`. It does not prove that they match upstream at the pin.

## Sign-off (007a)
Signed off by the user, 2026-12-07 (in chat: "keep going until 007a is done"). Committed on main; tree outside `work/XST-007/` re-hashed before the commit: `4f842b4d83cfef4e663189222a76711eeb21fccbcc69f764f5862511b34bfaec`, same as the green run; after that only the XST-007 status line in `TASKS.md` changed.

## User decisions applied after 007a (2026-12-07)
Changes: `fast-uri` forced to 3.1.9 (pnpm override, lockfile); OpenZeppelin conformance results removed from `docs/relay-mesh/README.md`, `docs/relay-mesh/trust-model-memo.md` and `docs/relay-mesh/evidence/oz-conformance.log` (kept in `.cache/scoreboard/private/`), their three claims allow-list entries removed, `MIGRATION.md` note; the batch-settlement draft (and its synced site copy) cites the spike script and fixture at their current paths; decisions recorded in CONTRACT.md (14-16) and TASKS.md.

| # | Command (set -o pipefail) | Exit | Start (UTC) | End (UTC) | Log |
|---|---|---|---|---|---|
| 1 | `bash scripts/check.sh` | 0 | 2026-12-07T17:54:49Z | 2026-12-07T17:58:33Z | `work/XST-007/logs/decisions-check.log` |
| 2 | `sha256sum --quiet -c work/XST-007/tests.lock` | 0 | after run 1 | | |

Run 1 started after the last edit to any file it checks. Results: TypeScript 393 passed (14 files), batch-settlement 35, web 3; Rust 4 + 18 + 2 + 19 passed; check-claims 88 files clean with 0 allowed hits; check-links 40 links in 84 files resolve; spec snapshot unchanged. Tree hash outside `work/XST-007/` (method as above): `0e5c51aa88cae5b21fbb795abeb5bcb362d01d38141dc185b62c76ecb2e5049e`.

Not run: testnet scripts and `board:check` (unchanged code paths); no conformance run (ruling 13).

## Commit ids after the author rewrite (user, 2026-12-07)
The user rewrote all 8 local commits to author thequeenofweb3 (`git filter-branch`, contents unchanged: `git diff backup/pre-author-rewrite main` is empty). Ids above refer to the old history: `ecc74e9` (XST-006) is now `b3399aa`; `3997661` (007a) is now `cb02e4b`. The old history stays on branch `backup/pre-author-rewrite` until the user deletes it.

## History scrub and first push (user, 2026-12-07)
The user removed the legacy OpenZeppelin results from every commit (`git filter-branch --tree-filter`; the latest tree unchanged, `git diff backup/pre-scrub main` empty) and pushed `main` to the public repository `thequeenofweb3/x402-stellar`. Final ids: XST-006 is `cac45c0`, 007a is `44deda0`, the decisions commit is `5887466`; the ids in the previous section are superseded. Branches `backup/pre-author-rewrite` and `backup/pre-scrub` stay local and unpushed.
First GitHub Actions run of `.github/workflows/check.yml` (XST-006 workflow) on `5887466`: run 47894960156, job `check`, success, 2026-12-07T18:48:24Z to 18:52:43Z (https://github.com/thequeenofweb3/x402-stellar/actions/runs/47894960156).
