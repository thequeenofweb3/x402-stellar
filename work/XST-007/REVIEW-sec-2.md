# Security re-review: XST-007 007a (round 2), 2026-12-07
Fresh-context security reviewer, read-only, probes in a scratch dir; 283/283 conformance tests passed in the reviewer's own run (2026-12-07), not an EVIDENCE.md run. Verdict: N1 and N2 to fix before commit. Found no path to theft, double charge or unauthorized settlement, and nothing that turns a should-FAIL into PASS, in the probes listed below.

| Id | Status | Finding | Resolution |
|---|---|---|---|
| F1 | resolved | Self-snapshot, bare `MUST`, mid-sentence fragment and `..` paths are all unscored | |
| F2 → N2 | partly | Tracked work files together still let a reader infer the changed verdict of the one recorded third-party run (contract baseline line, notes count, review line) | Fixed by the Lead: the run, its count and the "one verdict changes" lines removed from CONTRACT.md, SPEC-007a-notes.md and REVIEW-spec.md; the contract amendment now says no verdicts or counts about other teams in tracked files |
| F3 | resolved | Symlinks out of the repo, between allowed files, and a symlinked snapshot folder are unscored | |
| F4 | resolved | Only the two exact upstream files are exempt from the claims check | |
| F5 | open, unreachable | fast-uri 3.1.8 advisories; ajv compiles only our local schema | Open for the user |
| F6 | resolved | Upstream NOTICE carried | |
| F7 | resolved | Deleted, deprecated or relabelled records still give a report row | |
| N1 | low | Nothing checked the upstream copies against their recorded hashes; an inserted sentence could be quoted and escape the claims check | Fixed by the Lead: `docs/scoreboard/spec-snapshot/SHA256SUMS` (two copies + NOTICE.upstream) checked by `scripts/check.sh`; a tampered copy fails (exit 1) |
| N3 | info | Realpath check and read are two steps (needs local write access during a run) | Carried into 007b |
| N4 | info | A record YAML that is itself a symlink to a file outside the repo is loaded | Carried into 007b |

Checked, no problem: a directory at the snapshot path is unscored; report error text holds only repo-relative paths; unscored rows are `skip` and `passed` needs zero skips; dependents skip when their dependency did not run; duplicate ids unscore every copy.
