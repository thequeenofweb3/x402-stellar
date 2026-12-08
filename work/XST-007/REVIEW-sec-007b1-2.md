# Security re-review: XST-007 007b1 (round 2), 2026-12-08
Fresh-context security reviewer, read-only, offline probes in a scratch dir. In the reviewer's own run (2026-12-08, not an EVIDENCE.md run): 5 consecutive conformance runs, each exit 0, 295/295, no unhandled error; typecheck 0; tests.lock OK (9). Found no path to theft, double charge, unauthorized settlement, a re-sent `/settle`, or a should-FAIL turning into PASS, in the code read and the probes listed in the reviewer's hand-off to the Lead (not saved in the repo). Verdict: no blocker.

| Id | Status | Finding | Resolution |
|---|---|---|---|
| B1-1 | resolved | `deps` without `build` throws before any RPC read or request (only way into the run); production callers pass no `deps` | |
| B1-2 | resolved (doc), carried | Doc matches code; enforcement in contract item 22 (007c, 007f) | |
| B1-3 | resolved (doc) | Runner retries only GET and `/verify`; `deps.rpc` replaces the retry wrapper, as documented | |
| B1-4 | resolved | Config equals HEAD; no blocking child-process call left in package tests; 5 clean runs | |
| B1-5 | resolved | Cached set frozen in place; `deps.records` not frozen and unchanged; no runner writes; a freeze that throws does so once, before any target request (probe: 0 target requests, 0 settlements) | |
| R2-1 | info | Only `build` is checked at run time; a JS caller omitting `fetch` or `rpc` falls back to the global fetch or a real RPC client (typed callers cannot) | Carried to 007b2 (contract item 22): check all three fields at the start of the run |

P1/P2 re-checked: `/settle` never retried by the runner; with every `/settle` response dropped, each was sent once. The one repeated body is the deliberate `settle.rejects-replay` probe, run only after a confirmed settlement (unchanged). Still open from round 1: a `/settle` with no response is `fail`, not INFRA_ERROR plus `unknownOutcome` (007b2/007b3).

Secrets: none in the new tests; keys are per-run `Keypair.random()`; non-loopback hosts refused.

Not checked: a fully idle five-run sequence; Postgres-backed mesh tests; full `scripts/check.sh`; testnet.
