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

## Red run (007b1)

Tree hash: HEAD `ff2c6ec0a5f37616b3ef8243329a69154a042173` plus uncommitted changes (`git status --porcelain` = 11 lines; list and per-file mtimes in `work/XST-007/logs/007b1-red-tree.txt`). `git diff --stat -- packages/conformance/src` is empty: no `src/` change for 007b1 at run time.
Last edit: `work/XST-007/tests.lock` 2026-12-07T20:46:41Z; newest locked test file `packages/conformance/test/fakes/offline.ts` 2026-12-07T20:41:54Z (`states.test.ts` 20:39:30Z). Re-checked at 20:52:29Z after the runs: no newer mtime outside `work/XST-007/logs/`, still 11 porcelain lines, `tests.lock` still OK.
Verifier run: 2026-12-07T20:48:45Z to 20:52:01Z. It started after the last edit.

| # | Command (run with set -o pipefail) | Exit | Start (UTC) | Log |
|---|---|---|---|---|
| 1 | `sha256sum -c work/XST-007/tests.lock` | 0 | 2026-12-07T20:48:45Z | work/XST-007/logs/007b1-red-tests-lock.log |
| 2 | `pnpm exec vitest run packages/conformance/test/states.test.ts` | 1 (expected non-zero) | 2026-12-07T20:48:45Z (end 20:50:01Z) | work/XST-007/logs/007b1-red-vitest-states.log |
| 3 | `pnpm exec vitest run packages/conformance/test/records.test.ts packages/conformance/test/records-review.test.ts` | 0 | 2026-12-07T20:50:01Z (end 20:51:43Z) | work/XST-007/logs/007b1-red-vitest-records.log |
| 4 | `pnpm typecheck` (`tsc -p tsconfig.relay-mesh.json --noEmit`, the TypeScript step that `check:relay-mesh` runs inside `scripts/check.sh`) | 1 (expected non-zero) | 2026-12-07T20:51:43Z (end 20:52:01Z) | work/XST-007/logs/007b1-red-typecheck.log |

Exit codes and start/end times: `work/XST-007/logs/007b1-red-exits.txt`.

**1. tests.lock:** All 7 locked files report OK: `records.test.ts`, `records-review.test.ts`, `fixtures/records/{base,quotes,review-quotes}.yaml`, `states.test.ts` and `fakes/offline.ts`.

**2. vitest states.test.ts:** Summary: `Test Files 1 failed (1)`, `Tests 8 failed | 1 passed (9)`. The file was collected and all 9 tests ran. The log has 0 hits each for SyntaxError, ReferenceError, "Cannot find module", "Failed to load", "Transform failed", "TypeError: Cannot", "is not a function" and "Unhandled".

| Test | Result | Failure message | Why (matches 007b1) |
|---|---|---|---|
| deps: a run with deps returns a report, and the global fetch stub is never called | FAIL | `AxiosError: global fetch called: 007b1 requires every request to go through deps.fetch` (from `feaxios` `handleFetch`) | `runConformance(opts)` takes one parameter (suite.ts:742) and ignores `deps`. It builds its own `rpcServer(network)` (suite.ts:746), and its first `getLatestLedger()` health sample (suite.ts:752) goes through the stellar-sdk RPC client to the global `fetch`, which the test stubs to throw. The run rejects before any target request. |
| deps: every RPC read goes to deps.rpc | FAIL | same | same |
| deps: every payment comes from deps.build | FAIL | same | same |
| deps: deps.records replaces the records on disk | FAIL | same | same |
| no verdict change: records precondition (29 records scored and active) | pass | n/a | Data check over `packages/conformance/cases/` with the real loader; uses no new code. Not a red test. |
| no verdict change: `--profile x402`, settle on | FAIL | same as row 1 | same |
| no verdict change: `--profile x402`, `settle: false` | FAIL | same | same |
| no verdict change: `--profile mesh` against the x402-only fake | FAIL | same | same |
| F9: two listCases calls and one run without deps.records use the same record set object | FAIL | `AssertionError: distinct default record sets after two listCases calls: expected 2 to be 1` at states.test.ts:257 | `listCases` calls `loadRecords(CASES_DIR)` on every call (suite.ts:733; the run does the same at suite.ts:844), so two calls give two distinct objects. This is F9. |

- The global-fetch message appears 8 times in the log (7 per-test lines plus 1 grouped error block); all 7 deps and verdict failures share it.
- The stub threw on the runner's own RPC client, not inside the fakes: the stack is `feaxios` (the HTTP client of `@stellar/stellar-sdk` `rpc.Server`), and the fakes call no `fetch`. The URL the stub saw is not printed in the log; `opts.rpcUrl` is the closed loopback `http://127.0.0.1:9/rpc`, and the stub throws before any socket is opened.
- **Not reached in this run (inferred, not observed):** every run rejects at the first health sample, so the later assertions (deps.fetch request counts, deps.rpc call lists, deps.build nonces, legacy-status tables, offline checks) were not evaluated against the current code. In the F9 test, the run part after line 257 was not reached. Whether the fixed legacy-status tables are right for the honest fake is shown only once Green runs.

**3. vitest records tests:** `Test Files 2 passed (2)`, `Tests 283 passed (283)` (records-review 159, records 124). No "Errors" line, and 0 hits for `onTaskUpdate` or "Unhandled" in this run. The intermittent `Timeout calling "onTaskUpdate"` error (contract item 17) did not occur in this run; it is still a 007b1 item. The Test author's own run at 20:44:14Z (`work/XST-007/logs/007b1-red-author.log`, not a Verifier run) shows it: 283 passed, `Errors 1 error`, exit 1.

**4. typecheck:** exit 1, exactly 1 error:
`packages/conformance/test/states.test.ts(96,47): error TS2554: Expected 1 arguments, but got 2.`
That is `runConformance(h.opts, h.deps)` against the current one-parameter signature, as expected. There is no other error. Vitest does not typecheck, so this error did not stop the run in item 2.

**Verdict:** The red run is valid. The 8 failures come from the missing 007b1 behaviour: the `deps` parameter is ignored and the global `fetch` is used (7 tests), and the default records are reloaded on each call (F9, 1 test). None comes from a syntax, import or fake error, and the locked files match `tests.lock`.

### Not run, and why
- `bash scripts/check.sh`: not asked for at Red. It would fail at the TypeScript step on the TS2554 above. It belongs to Verify on the final tree.
- `pnpm exec vitest run packages/conformance` (the whole package) and the 5-consecutive-run acceptance for the `onTaskUpdate` fix (item 17): due at Green/Verify, after `vitest.config.ts` changes.
- Conformance suite self-test (honest, strict and sabotaged mocks): comes in 007d; 007b1 changes no case.
- Testnet and conformance runs against any target: none. 007b1 has no testnet evidence item, and ruling 13 bars recording conformance runs before 007b lands.
- Implementer hand-off claims: there is no implementation yet, so none were compared.

### What a green result here does not establish
- The red run shows only that the tests fail for lack of the `deps` parameter and of a cached default record set. It does not show that each later assertion would catch a wrong implementation; most were not reached (above).
- The legacy-status tables in `states.test.ts` were derived by reading the code, not by running it; this run does not check them.
- The `onTaskUpdate` error is intermittent; one clean run of item 3 says nothing about its fix.
- Everything in the contract's "What these checks cannot catch", including the 007b additions in item 21.

## Green and verify (007b1)

Tree hash: HEAD `ff2c6ec0a5f37616b3ef8243329a69154a042173` plus uncommitted changes (`git status --porcelain` = 20 lines; list and per-file mtimes in `work/XST-007/logs/007b1-final-tree.txt`). sha256 over the content of `git ls-files -z --cached --others --exclude-standard`, sorted (LC_ALL=C), minus `work/XST-007/logs/` (374 files; per-file sums in `work/XST-007/logs/007b1-final-tree-hash.txt`): `9756ef866dd29320984d580745cf44aa567a6402710351ea3a0db22541704ce8`. This hash was taken at 09:02:22Z, before this subsection was appended, so it covers the earlier text of this file. The same hash without anything under `work/XST-007/` (360 files): `5c4de0aff4ed18cbb468009ecc27f0270bc9966cac85fe0a9fa3e209339d25fd`. `work/XST-007/logs/` is git-ignored (`.gitignore:28`), so excluding it removes no file from the list.
Last edit: 2026-12-08T08:53:01Z (`work/XST-007/CONTRACT.md`), the newest mtime of any changed or untracked file. Outside `work/XST-007/`, the newest is 2026-12-08T08:45:49Z (`docs/scoreboard/SPEC.md`). The newest code and test files: `packages/conformance/test/deps.test.ts` 2026-12-07T22:50:58Z and `packages/conformance/src/suite.ts` 22:31:51Z; `tests.lock` 22:51:12Z. Re-checked at 09:05:55Z, after the runs: the newest mtime is still 08:53:01Z, still 20 porcelain lines, `tests.lock` still OK.
Verifier run: 2026-12-08T08:53:42Z to 09:06:02Z. It started after the last edit. Machine: 4 CPUs (`nproc`).

| # | Command (run with set -o pipefail) | Exit | Start (UTC) | End (UTC) | Log |
|---|---|---|---|---|---|
| 1 | `bash scripts/check.sh` | 0 | 2026-12-08T08:53:42Z | 08:58:36Z | work/XST-007/logs/007b1-final-check.log |
| 2 | `sha256sum -c work/XST-007/tests.lock` | 0 | 08:59:01Z | 08:59:01Z | work/XST-007/logs/007b1-final-tests-lock.log |
| 3 | `pnpm exec vitest run packages/conformance` (run 1 of 5) | 0 | 08:59:01Z | 09:00:06Z | work/XST-007/logs/007b1-final-vitest-conformance-run1.log |
| 4 | same (run 2) | 0 | 09:00:06Z | 09:01:09Z | work/XST-007/logs/007b1-final-vitest-conformance-run2.log |
| 5 | same (run 3) | 0 | 09:01:09Z | 09:02:09Z | work/XST-007/logs/007b1-final-vitest-conformance-run3.log |
| 6 | same (run 4) | 0 | 09:02:09Z | 09:03:38Z | work/XST-007/logs/007b1-final-vitest-conformance-run4.log |
| 7 | same (run 5) | 0 | 09:03:38Z | 09:05:00Z | work/XST-007/logs/007b1-final-vitest-conformance-run5.log |
| 8 | `pnpm typecheck` (`tsc -p tsconfig.relay-mesh.json --noEmit`) | 0 | 09:05:00Z | 09:05:14Z | work/XST-007/logs/007b1-final-typecheck.log |
| 9 | `git diff --quiet HEAD -- vitest.config.ts` | 0 (equal to HEAD) | 09:05:14Z | 09:05:14Z | work/XST-007/logs/007b1-final-vitest-config-diff.log |
| 10 | `pnpm --silent conformance --list --profile mesh` | 0 | 09:05:14Z | 09:05:28Z | work/XST-007/logs/007b1-final-list-mesh.log |
| 11 | `pnpm --silent conformance --list --profile x402` | 0 | 09:05:28Z | 09:05:44Z | work/XST-007/logs/007b1-final-list-x402.log |

Exit codes, start/end times and load averages: `work/XST-007/logs/007b1-final-exits.txt`. Commands 2-11 ran from one script, one after another (`set -o pipefail`, each command's full output to its own log). The id comparison: `work/XST-007/logs/007b1-final-list-compare.txt`.

**1. check.sh:** The log ends with `== all checks passed`. Counts per part:
- relay-mesh (`check:relay-mesh`: tsc, then vitest): `Test Files 17 passed (17)`, `Tests 405 passed (405)`. Of these, 295 are `packages/conformance` (records-review 159, records 124, states 9, cache 2, deps 1). The other 12 files hold 110 tests, as at 007a.
- batch-settlement: `Test Files 4 passed (4)`, `Tests 35 passed (35)`. web: `Test Files 1 passed (1)`, `Tests 3 passed (3)`.
- contracts/ (cargo test): 4 + 18 + 2 = 24 passed, 0 failed. channel/ (fmt, clippy -D warnings, test): 19 passed, 0 failed.
- Claims: the self-test reported 49 cases as expected; 88 files clean, 0 allowed hits. Links: 40 links in 89 Markdown files and the site sidebar resolve. Spec snapshot step passed (silent on success under `set -euo pipefail`). SDK versions: one `@stellar/stellar-sdk` 17.4.0, one `typescript`.
- 0 lines match `Unhandled` or `onTaskUpdate` in the log.

**2. tests.lock:** All 9 locked files report OK: `records.test.ts`, `records-review.test.ts`, `fixtures/records/{base,quotes,review-quotes}.yaml`, `states.test.ts`, `fakes/offline.ts`, `cache.test.ts` and `deps.test.ts`.
- Against HEAD, `tests.lock` changes the `records.test.ts` hash and adds 5 entries.
- The `records.test.ts` hash change is the approved 007b1 locked-test change (CONTRACT, "Locked-test changes approved by the user", 007b1 item 17 entry). Its diff against HEAD touches only the import, `cliList` (now `promisify(execFile)` with `maxBuffer` 16 MiB, same command, arguments and 60 s timeout) and its two callers (now `async`/`await`). The assertions are unchanged.
- `states.test.ts` and `fakes/offline.ts` were locked at Red. Their mtimes (20:39:30Z, 20:41:54Z) predate the Red run.
- `cache.test.ts` and `deps.test.ts` were added to the lock after Red, as new tests for REVIEW-sec-007b1 B1-5 and B1-1. **CONTRACT.md does not record these two additions.** They add locked tests and change no earlier locked test. The Lead should note them for the user's sign-off.
  - Lead, 2026-12-08: after this run, CONTRACT.md recorded the two additions (section "Locked-test changes awaiting the user's sign-off"; file edited 09:08Z and later). The tree hash and last-edit time above predate those CONTRACT.md edits.

**3-7. Five consecutive conformance runs (contract item 17 acceptance):**

| Run | loadavg before (1/5/15 min) | loadavg after | Exit | Test Files | Tests | `Unhandled`/`onTaskUpdate` lines | `Errors` line | Duration |
|---|---|---|---|---|---|---|---|---|
| 1 | 11.09 10.72 9.81 | 9.71 10.41 9.77 | 0 | 5 passed (5) | 295 passed (295) | 0 | none | 61.17 s |
| 2 | 9.71 10.41 9.77 | 9.61 10.29 9.77 | 0 | 5 passed (5) | 295 passed (295) | 0 | none | 56.72 s |
| 3 | 9.61 10.29 9.77 | 9.52 10.15 9.76 | 0 | 5 passed (5) | 295 passed (295) | 0 | none | 55.85 s |
| 4 | 9.52 10.15 9.76 | 9.35 9.96 9.73 | 0 | 5 passed (5) | 295 passed (295) | 0 | none | 81.23 s |
| 5 | 9.35 9.96 9.73 | 9.03 9.74 9.67 | 0 | 5 passed (5) | 295 passed (295) | 0 | none | 75.80 s |

- Every run lists the same 5 files with the same counts: records-review 159, records 124, states 9, cache 2, deps 1.
- The machine was loaded, not idle: about 9-11 on 4 CPUs. The load came from other processes; the Verifier ran no other test run alongside. During run 3, the Verifier computed the tree hash (sha256 over 374 files, under one second).
- Item 17 acceptance (5 consecutive runs, each exit 0, no unhandled error) is met in this run.

**8. typecheck:** exit 0, no output after the command echo.

**9. vitest.config.ts:** equal to HEAD (exit 0, empty `--stat`). The `singleFork` change from the first Green attempt is gone.

**10-11. Lists:**
- The mesh profile prints 29 ids and the x402 profile prints 22. Each line is `<id> <title>`; the first column was compared.
- The sorted mesh ids equal the 29 `*.yaml` file names in `packages/conformance/cases/`.
- The sorted x402 ids equal the 22 records whose `profile` is not `mesh` (all 22 are `core`; 7 are `mesh`).
- Each file name equals its `id:` field.

### Hand-off claims compared with recorded runs

| Claim | Source | This run | Result |
|---|---|---|---|
| 295/295 conformance tests in 5 files, no unhandled error | REVIEW-spec-007b1-2, REVIEW-sec-007b1-2 (reviewers' own runs, 2026-12-08) | 295/295, 5 files, 0 `Unhandled`/`onTaskUpdate` lines, in each of runs 1-5 and inside check.sh | matches |
| 5 consecutive conformance runs, each exit 0 | REVIEW-sec-007b1-2 | commands 3-7 above, each exit 0 | matches |
| typecheck exit 0 | both round-2 reviews | command 8, exit 0 | matches |
| tests.lock OK, 9 files | both round-2 reviews | command 2, 9 OK | matches |
| `vitest.config.ts` equals HEAD | REVIEW-spec-007b1-2, REVIEW-sec-007b1-2 (B1-4) | command 9, exit 0 | matches |
| All 29 records load scored and active | REVIEW-spec-007b1-2 | the `states.test.ts` "records precondition" test passes in runs 1-5; the lists show 29/22 ids | matches (through the test, not a separate count) |
| Mutation checks: removing the `build` throw fails `deps.test.ts`; removing the freeze fails `cache.test.ts` | REVIEW-spec-007b1-2 | not run (the Verifier does not edit code) | **no matching Verifier run**; reviewer's own observation only |
| `vitest list` gives 15 files and 402 tests before and after the config change | REVIEW-spec-007b1 (round 1, older tree) | superseded: the config is now equal to HEAD; check.sh on this tree runs 17 files, 405 tests (14 at 007a plus states, cache, deps; 393 + 9 + 2 + 1) | consistent; not re-run as a separate `vitest list` |
| 292/292; under load, two runs exited 1 | REVIEW-spec-007b1, REVIEW-sec-007b1 (round 1, older tree) | superseded by this run | not current |
| Implementer: 5 runs exit 0, 294 tests in 4 files; check.sh exit 0 with 16 files / 404 tests | implementer logs `work/XST-007/logs/007b1-fix-green-*` (2026-12-07, about 22:32Z-22:49Z) | Those runs predate `deps.test.ts` (22:50:58Z), the `tests.lock` update (22:51:12Z) and the SPEC.md and CONTRACT.md edits (2026-12-08). This run: 295 in 5 files; check.sh 405 in 17 files | old tree: **not evidence for the final tree**; superseded by this run |
| Implementer: `deps.test.ts` 1/1 pass | `work/XST-007/logs/007b1-deps-test.log` (22:50:58Z) | 1/1 in runs 1-5 and in check.sh | matches |
| Implementer: an earlier check.sh exit 1 (claims step), then a diagnostic run with the claims step replaced by an echo | `work/XST-007/logs/007b1-green-exits.txt` | check.sh exits 0 here with the claims step in place (88 files clean, 0 allowed hits) | not current; this run replaces it |

The implementer's hand-off text was not given to this run. The implementer claims above come from the implementer's logs in `work/XST-007/logs/`.

### Not run, and why
- **Testnet runs:** none. 007b1 has no testnet evidence item, and no keys were generated.
- **`board:check`:** needs a browser and testnet. 007b1 does not touch `packages/mesh/public/board.js`.
- **Conformance runs against any facilitator (ours or third-party):** none, per ruling 13 (no conformance run is recorded before 007b lands). `scoreboard/targets.yaml` was not read or used. The tests here run the suite only against in-process fakes and loopback test servers.
- **Suite self-test (honest, strict and sabotaged mocks):** 4 records changed (`mesh.settle.confirms`, `settle.settles-valid`, `verify.is-read-only`, `verify.rejects.x402-version`), but the self-test and its mocks come in 007d and do not exist yet. The contract's "0 uncaught sabotages" item cannot be checked yet.
- **Postgres server-backed tests:** `TEST_DATABASE_URL` was unset. So `packages/store/test/store.test.ts` and `packages/mesh/test/service.test.ts` ran inside check.sh against in-process PGlite (`packages/store/src/index.ts:32`), not a Postgres server. check.sh does not skip them, but it does not exercise the server path.
- **Mutation checks** claimed by REVIEW-spec-007b1-2 (remove the `build` throw; remove the deep freeze): not repeated. The Verifier may not edit code.
- **The five-run sequence on an idle machine:** this run had a load of about 9-11 on 4 CPUs. No idle run was made.

### What a green result here does not establish
- Everything in the contract's "What these checks cannot catch", including the 007b additions in item 21.
- 007b1 is structural only. The verdict code still follows the suite 1.0.0 rules (ruling 13). The following come in 007b2-007b4:
  - the nine S3 states;
  - the control run;
  - INFRA_ERROR plus `unknownOutcome` for a `/settle` with no response (still `fail` today; REVIEW-sec-007b1 and round 2);
  - per-record `expected` checks.
- Five clean runs make the `onTaskUpdate` timeout less likely on this machine under this load. They do not prove it cannot recur. The error was intermittent (2 of 4 of the Lead's own runs on 2026-12-07, not logged here; one occurrence is logged in `logs/007b1-red-author.log`), so five passes are a sample, not a proof.
- The "no verdict change" tests compare legacy statuses against one fixed honest fake. They do not show the same for every possible target.
- `deps` is trusted test input. Only `build` is checked at run time; a JS caller that omits `fetch` or `rpc` falls back to the global fetch or a real RPC client (REVIEW-sec-007b1-2 R2-1, carried to 007b2). The target gate (007c) and third-party mode's refusal of `deps` (007f) do not exist yet (contract item 22).
- A passing test shows only that its own assertions hold. Apart from the reviewer's two mutation checks (not repeated here), no mutation testing was run.
- The tree hash covers files known to git (tracked, plus untracked files that are not ignored). It does not cover ignored files such as `node_modules/` or `.cache/`.

## Sign-off (007b1)
Signed off by the user, 2026-12-08 (in chat: "sign off and commit"), including the two locked tests added after red and the `maxBuffer` note (CONTRACT.md, "Locked-test changes approved at 007b1 sign-off"). After the Verifier run only docs and notes changed (SPEC.md status and citations, CONTRACT.md, EVIDENCE.md, SPEC-007b-notes.md, review files, TASKS.md); `check-claims` and `check-links` re-run clean on them.
