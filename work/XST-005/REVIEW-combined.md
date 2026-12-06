# Review: XST-005 (Tier B, combined spec + security), 2026-12-06
Fresh-context reviewer, read-only. No way found to steal, charge twice or settle without authorization; no timeout turned into "failed"; no re-signing while unknown; no test weakened.

| Id | Sev | Finding | Resolution |
|---|---|---|---|
| F1 | med | No EVIDENCE.md; e2e failed at step 12 (batch-router archived on testnet), so batching, contract-account payer, MCP, board and OZ fallback were not run on SDK 17; Wasm hashes not compared | Verifier records evidence and Wasm hashes. The e2e gap stays open: restoring contracts is the user's call |
| F2 | low | `addressV2` branches have no unit test | Test added |
| F3 | low | Upstream 2.33.0 client now sends V2 credentials; OZ hosted facilitator not checked with them | Recorded; open |
| F4 | low | vitest 3.2.7 (open dev-only advisories) now used by two more packages | Recorded for the M6/M15 audit |
| F5 | info | Existing before this ticket: a lost submit response is reported as "failed" (`facilitator/src/node.ts:361-365, 402-409`), against rule P1 | Open: must be fixed in M10 (Tier A) |
| F6 | info | MIGRATION reads as if V2 signatures are checked offline | Wording fixed |
