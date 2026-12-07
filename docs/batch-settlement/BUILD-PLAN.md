# Build plan

Estimates are [E]: agent-session judgement, not measured.

| Milestone | Contents | Acceptance | Estimate [E] | State |
|---|---|---|---|---|
| M0 Prior art | XBS-001 | `PRIOR-ART.md` dated, verdict recorded | 0.5 d | done 2026-11-04 |
| M1 Evidence | XBS-002 spike, XBS-003 field mapping | Ledger numbers in a fixture; mapping table covers every EVM/SVM field | 1 d | done 2026-11-04 |
| M2 Draft spec + comment | XBS-004, XBS-005, XBS-006 | Draft in `drafts/batch-settlement/`, comment and PR text drafted, not posted | 1 d | done 2026-11-04 (user review pending) |
| M3 Reference implementation | XBS-007 contract, XBS-008 TS + e2e | `packages/scheme-batch-settlement/scripts/check.sh` green; e2e green on testnet; fixture captured | 2-3 d | see TASKS.md |
| M4 Upstream-ready | XBS-009..XBS-014 | user posts the comment; maintainers answer Q1-Q4; mechanism wired into `@x402/core`; markdown lint against upstream config | 1-3 weeks, gated on maintainers | not started |

M4 depends on G-OUTREACH (the user posts) and on maintainer answers. Code PRs upstream wait for an invitation.
