# Spec re-review: XST-007 007a (round 2), 2026-12-07
Fresh-context spec reviewer, read-only. 283/283 tests passed in the reviewer's own run (2026-12-07), not an EVIDENCE.md run; tests.lock OK. The locked tests changed only as the contract's approval notes describe (124 names unchanged; three tests changed as approved). Verdict: changes requested (F7).

| Id | Status | Finding | Resolution |
|---|---|---|---|
| F1 | fixed | Self-quoting records and symlinked invented files are unscored | |
| F2 | fixed | Unscored mesh records stay out of x402 reports | |
| F3 | fixed | Cautious behaviour stated in SPEC §1 | |
| F4 | fixed in records | No record carries `expected.http`; the code still checks status (see F7) | Into 007b with F7 |
| F5 | partly | SPEC_VERSION 2.0.0 done; notes still said a hash was PENDING | Notes fixed by the spec owner |
| F6 | fixed, TASKS.md left | TASKS.md status text stale | TASKS.md is the Lead's status file (section 2); status refreshed |
| F7 | med | Reports are stamped 2.0.0 but verdicts follow the 1.0.0 code: `supported.shape` still passes without `extensions`; the code still fails on items the records call notes (`invalidReason`, 5xx, `areFeesSponsored`, signers) | User ruling 13: aligned in 007b; no run recorded or shown before then; SPEC says so |
| F8 | low | `scripts/relay-mesh/board-check.ts:278,281` hard-code "1.0.0"; `docs/relay-mesh/conformance.md:1` says 1.0.0 | board-check reads `SPEC_VERSION`; heading updated (scope: both files added for this fix) |
| F9 | low | SPEC.md:108 allows any allowed path for the profile; the loader accepts only the record's own path (stricter) | SPEC changed to the stricter rule |

No findings: §1.5 quote boundaries, words and heading rules, realpath and regular-file check, every §1.8 row rule, no CR characters in the snapshots.
