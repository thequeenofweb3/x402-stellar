# Spec review: XST-007 007a (case records), 2026-12-07
Fresh-context spec reviewer, read-only. Verdict: CHANGES REQUESTED (F1-F3; F4 needs a spec line or a ruling; F5, F6 paperwork). tests.lock OK; 124/124 passed in the reviewer's own run (2026-12-07), not an EVIDENCE.md run. All 22 core quotes checked against the snapshot lines; every loosening against suite.ts is listed in SPEC-007a-notes.md §5 (none silent).

| Id | Sev | Where | Finding | Resolution |
|---|---|---|---|---|
| F1 | med | `packages/conformance/src/records.ts:71-88` | The loader accepts any repo file as `spec.snapshot` (SPEC.md:34 wants `spec-snapshot/` for x402); an invented quote in a record's own file scores as MUST. Same as REVIEW-sec F1 | Fix requested: spec rule, then loader + new test |
| F2 | med | `suite.ts:689` | `planCases` adds unscored mesh records to an x402 report (SPEC.md:91) | Fix requested |
| F3 | med | `suite.ts:860-875` | An unscored row is `skip`, so `passed=false`: CLI exits 1, mesh rejects the application. Errs on the cautious side; no spec line decides it; "never PASS/FAIL" only tested on `planCases` | Lead: keep the cautious behaviour for 007a and state it in SPEC §1; 007b's states replace it and test it through `runConformance` |
| F4 | med | 22 x402 records, `expected.http` | HTTP status conditions come from suite.ts, not from a quote (SPEC.md:70) | Lead: the existing SPEC rule applies; spec owner finds a spec clause for each status condition or moves it to `notes` |
| F5 | low | `EVIDENCE.md`; `suite.ts:44` | Verdict changes not recorded; `SPEC_VERSION` still 1.0.0 although a passing node can now fail; notes §1 still says hashes PENDING | Third-party verdict changes kept private (S10), not counted in tracked files; `SPEC_VERSION` bump requested; notes fixed |
| F6 | low | 14 `security_rule` tags; `scripts/check-*.mjs`, `TASKS.md`, `NOTICE` | Outside the 007a file scope | Lead amended the contract: tags are data only and land with 007a; 007e still adds the new SR cases. Scripts, NOTICE and snapshot added to scope |
