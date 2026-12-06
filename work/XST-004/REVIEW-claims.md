# Review: XST-004 claims audit, 2026-12-05
Fresh-context claims auditor, read-only. Verdict on the first draft: not ready to send.

| Findings | Subject | Resolution |
|---|---|---|
| 1-5 (must fix) | TTL behaviour; stale-voucher limit understated (also after timed withdrawal); "one past the ceiling"; "same design"; test run lacked date, source, 120 s delay | Fixed in the draft; RISKS.md records the withdrawal path |
| 6-13 | Missing conditions and links; overstated wire compatibility, claim batching, "actual charge"; commitment format difference | Fixed in the draft |
| 14 | Draft marking | Fixed |
| 15-19 | PRIOR-ART search evidence and tags | Searches rerun, tags corrected, not-re-checked list added |
| User decision | ENGINEERING V7 asks to disclose majority-AI work; the user's global rule forbids AI-attribution lines in comments and PRs | Open: the user decides |

For M12 (not changed here): the draft binding (lines 81, 311), SPIKE-01 section 3 and RISKS.md say TTL is extended "on every write"; the binding's Security item 5 omits the top-up case.

The fixes were not re-audited.
