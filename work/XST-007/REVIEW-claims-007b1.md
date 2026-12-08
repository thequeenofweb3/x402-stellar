# Claims audit: XST-007 007b1 and the approved 007b spec, 2026-12-08
Fresh-context claims auditor, read-only. `check-claims` exit 0. No banned word or close variant in a claim; no result, verdict, count or inference about another team (S10); spec quotes and section numbers checked against `docs/scoreboard/spec-snapshot/`; record facts and EVIDENCE counts checked against the files and logs. Verdict: 13 findings (stale status lines and unlabelled numbers); F1-F12 fixed by the Lead the same day, F13 waits for the next approved change to a locked file.

| # | Where | Finding | Resolution |
|---|---|---|---|
| 1 | `docs/scoreboard/SPEC.md:4` | Status said section 2 waits for approval | Now: approved 2026-12-07 (contract item 17); 2026-12-08 citation change noted |
| 2 | `SPEC.md` 2.7 | "Pending the user's answer to question 1" | Now cites contract item 18 |
| 3 | `CONTRACT.md` locked-test section | Two unapproved notes sat under "approved by the user" | Moved to "Locked-test changes awaiting the user's sign-off" |
| 4 | `EVIDENCE.md` 007b1 section | "CONTRACT.md does not record these two additions" became false after the run | Lead line added under it; the Verifier's text kept |
| 5 | `CONTRACT.md` item 17; `EVIDENCE.md` | "2 of 4 runs" had no logged source | Labelled as the Lead's own runs, not EVIDENCE.md runs; one logged occurrence cited |
| 6 | `TASKS.md` | "007b1 red" was stale | "007b1 verified 2026-12-08, awaiting sign-off" |
| 7 | `SPEC-007b-notes.md` | "Nothing here is approved" was stale | Approval note added; section 9 heading points to item 21 |
| 8 | `SPEC-007b-notes.md` sections 2-5 | Line numbers did not name their version | Note: they refer to `suite.ts` at `ff2c6ec` |
| 9 | `CONTRACT.md` | "written red first" had no run label | Labelled as the Test author's own run |
| 10 | `REVIEW-spec-007b1.md` | Unlabelled "402 tests" | Labelled as the reviewer's own run |
| 11 | `REVIEW-sec-007b1*.md` | Scope cited "the full report", not in the repo | "the reviewer's hand-off to the Lead (not saved in the repo)" |
| 12 | `REVIEW-*-007b1.md` | "fails safe" without scope | "fails closed: the record stays unscored, never PASS" |
| 13 | `states.test.ts:169` (locked) | A `suite.ts` line citation is stale | Info; fix only with the next approved change to that file |

Outside the diff, already known: `packages/mesh/public/board.js:337` prints "CONFORMANT / NOT CONFORMANT" without the S13 form; M8 board wording.
