# Claims audit: XST-007 007a, 2026-12-07
Fresh-context claims auditor, read-only. `check-claims` exit 0. No banned words; no scoreboard result stated. Pin, date, version bump, upstream NOTICE and the three snapshot hashes checked against upstream. Verdict: 8 findings, all fixed by the Lead the same day.

| # | Where | Finding | Resolution |
|---|---|---|---|
| 1 | `docs/relay-mesh/conformance.md:3` | Said every case is pinned to x402; mesh cases quote this document | Reworded: x402 cases quote x402 at `90e3913`, mesh cases quote this document |
| 2 | `SPEC-007a-notes.md` | Quoted line numbers stale after the heading change | Now "the Cases table (now lines 119-125)" |
| 3 | `SPEC-007a-notes.md:5` | Suggested the file holds other teams' results | "This file holds no results about other teams (S10)" |
| 4 | `SPEC-007a-notes.md` | Said the checkers had not been re-run | Records the 2026-12-07 re-run, both exit 0 |
| 5 | REVIEW-*.md | Test counts with no EVIDENCE source | Marked "in the reviewer's own run (date), not an EVIDENCE.md run" |
| 6 | REVIEW-sec*.md | "No path to theft ..." without scope | "Found no path ... in the probes listed below" |
| 7 | `CONTRACT.md` | Named a third-party target in a tracked file | "third-party testnet facilitators the user lists" |
| 8 | `NOTICE` | Layout: a paragraph ran into the list | New paragraph |

Outside the diff, for information: `scripts/relay-mesh/board-check.ts` checks an old UI verdict line that lacks the S13 form (spec sha, network, date); belongs to the M8 board wording.
