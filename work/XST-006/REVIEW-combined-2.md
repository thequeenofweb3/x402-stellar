# Re-review: XST-006 (Tier B, combined), 2026-12-07
Fresh-context reviewer, read-only, probes run in a scratch copy. Verdict: no blocking finding. All acceptance criteria met; self-test stops the build; workflow holds no secrets and its four action SHAs match their version tags.

| Id | Verdict | What is left |
|---|---|---|
| F1 | partly | A quoted or code-span text that is exactly the claim still passes (`x402 "compliant"`) |
| F2 | partly | A nearby negation of something else still exempts a claim (`Zero fees, no lock-in and x402 certified.`) |
| F3 | partly | Counts without a "cases/tests/checks" noun pass (`\| X \| 22/22 \|`, `22 passed, 0 failed`). Close the table-cell shape before M8 |
| F4 | resolved | Low leftover: a second hit of the same rule on an allowed line is also allowed |
| F5 | partly | `The first Stellar x402 facilitator.` passes |
| F6 | resolved | `packages/*/src` and `web/src/*.mjs` not read; the M8 renderer must be added to the linter's file list in M8 |
| F7 | resolved | |
| F8 | resolved | 16 of 16 broken-link probes caught |
| F9 | open | EVIDENCE.md: verifier step |
| F10 | open | Legacy OpenZeppelin results in tracked docs (allow-listed): the user decides before anything is pushed |
| N1 | low | "secure", "audited", "decentralized" not linted (outside this contract's criteria) |
| N2 | low | "never been built before", "No other team has built this" missed |
| N3 | info | `drafts/batch-settlement/scheme_batch_settlement_stellar.md:87` cites `scripts/spike.ts` and `fixtures/testnet/spike-auth-expiry.json`, not in this tree; user decision (draft approved in XST-004) |

None of the leftover gaps occur in the tree today. Lead decision: leftovers are recorded under "What these checks cannot catch"; F3's table-cell shape and F6's renderer coverage are carried into the M8 contract. SECURITY.md was added after this review (not reviewed here); the verifier run and claims check cover it.
