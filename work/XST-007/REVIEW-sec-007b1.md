# Security review: XST-007 007b1 (deps, record cache, vitest split), 2026-12-07
Fresh-context security reviewer, read-only, offline probes in a scratch dir. In the reviewer's own runs (2026-12-07, not an EVIDENCE.md run): two runs exited 1 under load (worker timeout, 1 of 3 files reported), one run 292/292; typecheck 0; tests.lock OK. Found no path to theft, double charge or unauthorized settlement, no settle re-send and no host change on the default path, in the probes listed in the reviewer's hand-off to the Lead (not saved in the repo). Verdict: B1-1, B1-2 low (tighten API or doc); B1-4 blocks contract item 17 under load.

| Id | Sev | Where | Finding | Resolution |
|---|---|---|---|---|
| B1-1 | low | `suite.ts:86-99, 771` | `deps` without `build`: one global-fetch Horizon read (no secret, no target, no funds). Same as REVIEW-spec-007b1 F1 | `build` required whenever `deps` is given |
| B1-2 | low | `suite.ts:870`, `planCases:709-726`, exported | `deps.records` skips the S1 checks: a hand-built set can score a tentative record with a wrong hash as PASS. No production caller passes `deps`; `deps.fetch` would also route around a future gate in the send path | 007b1: document `deps` as trusted test input, never for scoreboard runs. Carried to 007c: the target gate checks `opts.target` before and regardless of `deps`; to 007f: third-party mode refuses `deps` (or marks the report injected and keeps it out of scoreboard and evidence) |
| B1-3 | info | `suite.ts:806-807`; `network.ts:152-154` | The `deps` contract is unwritten: a retrying `deps.fetch` would re-send `/settle` (P1, P2); `deps.rpc` skips `withRetries` (SPEC 2.7 says RPC retries apply) | Document: `deps.fetch` sends each request at most once; `deps.rpc` brings its own retry behaviour |
| B1-4 | low (harness) | `vitest.config.ts:20-31` | With `singleFork`, one worker timeout drops every later conformance file from the results (summary hides that `states.test.ts` never ran; exit code still non-zero). Root cause stays: `execFileSync` in locked `records.test.ts` | User approved (2026-12-07) changing the locked test to a non-blocking child process; then drop `singleFork` |
| B1-5 | info | `suite.ts:749-754` | Cached record set lives for the process: edits need a restart; first-load read errors stay unscored (fails closed: the record stays unscored, never PASS). Object is mutable in place, though nothing exported hands it out | Deep-freeze the cached set |

Pre-existing, unchanged by 007b1 (for 007b2/007b3): a `/settle` with no response is reported `fail`; P1 and SPEC 2.6 require INFRA_ERROR plus `unknownOutcome`. Ruling 13 bars recording runs until then.

Not checked: five consecutive idle runs; `packages/mesh/test/service.test.ts` against Postgres; full `scripts/check.sh`; any testnet run.
