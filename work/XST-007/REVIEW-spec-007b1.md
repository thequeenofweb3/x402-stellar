# Spec review: XST-007 007b1 (structural), 2026-12-07
Fresh-context spec reviewer, read-only, diff `packages/conformance/src` and `vitest.config.ts` only. 292/292 passed in the reviewer's own run (2026-12-07), not an EVIDENCE.md run; typecheck 0; tests.lock OK. Verdict: approved with one low finding. No verdict changes in the diff.

| Id | Sev | Where | Finding | Resolution |
|---|---|---|---|---|
| F1 | low | `suite.ts:86-88, 97, 771` | With `deps` given but no `deps.build`, the default `buildExactPayment` still reads Horizon through the global `fetch` (`packages/stellar/src/network.ts:180-200`). The `ConformanceDeps` comment and notes §6 promise no global fetch when deps are given. Locked tests always pass `build`. Same as REVIEW-sec-007b1 B1-1 | Fix requested: `build` required whenever `deps` is given |

Observation (no spec line broken): the per-process record cache means the long-running mesh service picks up record edits only after a restart, and a first-load read error stays unscored until a restart (fails closed: the record stays unscored, never PASS; SPEC 1.8 allows it).

Checked, no findings: every 007b1 criterion met and tested; each test fails if its rule is removed (traced); every request and RPC call goes through `deps` when given (only bypass is F1); without `deps` the run is unchanged except the requested caching; `vitest list` gives the same 15 files and 402 tests in the reviewer's own run (2026-12-07, older tree), not an EVIDENCE.md run, before and after the config change; scope limited to `suite.ts` and `vitest.config.ts`.
