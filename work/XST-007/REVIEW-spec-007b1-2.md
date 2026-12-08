# Spec re-review: XST-007 007b1 (round 2), 2026-12-08
Fresh-context spec reviewer, read-only. 295/295 passed in 5 files in the reviewer's own run (2026-12-08), not an EVIDENCE.md run; no unhandled error; typecheck 0; tests.lock OK (9 files). `vitest.config.ts` equals HEAD. No assert/Skip/Note line changed. Verdict: approved.

| Id | Status | Finding | Resolution |
|---|---|---|---|
| F1 / B1-1 | fixed | Run-time throw at the start of `runConformance` when `deps` lacks `build` (a type change breaks locked `states.test.ts`); meets the intent: no I/O happens first | Mutation check: removing the throw makes `deps.test.ts` fail |
| B1-2, B1-3 | fixed (documented) | `ConformanceDeps` comment: trusted test input only; fetch sends once; rpc brings its own retries. Enforcement carried (contract item 22) | |
| B1-4 | fixed | `records.test.ts` non-blocking as approved; config back to HEAD. Five consecutive runs belong in EVIDENCE.md | Verifier |
| B1-5 | fixed | Cached record set deep-frozen in place | Mutation check: removing the freeze makes `cache.test.ts` fail (both tests) |
| R2-1 | low (docs), fixed | Four `suite.ts` line citations in SPEC.md (1.9, 2.5, 2.7, 2.8) went stale with the added lines | Lead: cited by symbol instead (`SPEC_VERSION`, `ctx.call`, the health samples in `runConformance`, `assertSettledOnChain`) |
| R2-2 | info, noted | `records.test.ts` also sets `maxBuffer` 16 MiB, not named in the approval entry; weakens nothing (more output would fail the exact-id assertions) | Lead: noted in the approval entry for the user's sign-off |

Checked, no findings: the records.test.ts diff touches only the import, `cliList` and the two callers; the freeze changes no verdict (no runner write to records; legacy-status table holds); every RPC read and target request goes through `deps` when given; scope limited to `suite.ts` in `src/`; the four record edits are the approved ones and all 29 records load scored and active.

Not checked: the five-run acceptance (item 17), full `scripts/check.sh`, Postgres-backed mesh tests, testnet.
