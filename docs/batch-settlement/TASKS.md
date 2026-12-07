# Tasks (prefix XBS)

Status values: TODO, IN-PROGRESS(date), DONE(date, note), BLOCKED(gate or reason).

| ID | Title | Deps | Acceptance | Status |
|---|---|---|---|---|
| XBS-001 | Prior-art re-check | none | `PRIOR-ART.md` with dated searches of x402 PRs (batch-settlement, Stellar), mpp-specs, stellar-mpp-sdk, OZ facilitator, Tallybook, repos since 2026-01-01, npm; STOP or narrow | DONE(2026-11-04, no Stellar batch-settlement PR upstream; Renn hackathon pooled variant and several ed25519-channel PoCs exist, so scope narrowed to an upstream-shaped binding plus measured evidence) |
| XBS-002 | Spike: #3341 host limit (brief 01) | none | Testnet simulation and submission with ledger numbers; ed25519 voucher verified in contract | DONE(2026-11-04, ceiling = seq + 3,110,399 on protocol 30; reproduced in simulation and on chain; see docs/SPIKE-01.md) |
| XBS-003 | Field mapping EVM/SVM → Stellar (brief 02) | none | Table for every field of `_evm.md` and `_svm.md` | DONE(2026-11-04, docs/FIELD-MAPPING.md) |
| XBS-004 | Draft binding spec (brief 03) | 002, 003 | `drafts/batch-settlement/scheme_batch_settlement_stellar.md`; reviewed by user | DONE(2026-11-04, draft-0; user review pending; upstream markdown lint not run, see XBS-014) |
| XBS-005 | Draft #3341 comment (brief 04) | 004 | `drafts/batch-settlement/p090-x402-3341.md`; user decides to post | DONE(2026-11-04, not posted) |
| XBS-006 | Draft PR description | 004 | `drafts/batch-settlement/PR-description.md`; not opened | DONE(2026-11-04, not opened; G-OUTREACH) |
| XBS-007 | Reference channel contract | 004 | soroban-sdk 25.3.2; open, ed25519 voucher claim on cumulative amount, refund, timed withdrawal after delay, replay protection; unit tests; clippy/fmt clean | DONE(2026-11-04, 19 tests; claim needs receiver-authorizer batch signature and takes total_claimed <= signed ceiling; wasm 16,564 B) |
| XBS-008 | TS client + facilitator mechanism + testnet e2e | 007 | encoders match Rust vectors; facilitator rules unit-tested; e2e green on testnet with throwaway keys; fixture captured | DONE(2026-11-04, 27 TS tests; e2e green 17:10-17:23 UTC, contract CCRRZ7A3...EDP5E; fixtures/testnet/e2e-run.json) |
| XBS-009 | Read mainnet `max_entry_ttl` (read-only) | 002 | Value and ledger recorded in SPIKE-01 | TODO |
| XBS-010 | Smart-wallet (`C...`) payer deposit on testnet | 008 | e2e variant with a contract account payer | TODO |
| XBS-011 | Wire into `@x402/core` mechanism interfaces | 008 | `SchemeNetworkClient/Server/Facilitator` adapters; upstream e2e harness shape | TODO (only if maintainers invite code) |
| XBS-012 | `claim_and_refund` in one call | 007 | contract function + tests; facilitator uses it | TODO (waits on Q3) |
| XBS-013 | Facilitator-managed voucher mode | 008 | EVM v1.1 semantics ported | TODO (waits on Q4) |
| XBS-014 | Upstream markdown lint on the draft | 004 | passes x402 repo's markdown checks | TODO (x402 `main` 58e667ff has no markdownlint config; find what upstream CI runs on specs before claiming lint passes) |
| XBS-015 | Independent test vectors | 007 | a third implementation (e.g. Python `pynacl` + `stellar-sdk`) reproduces `fixtures/batch-settlement/vectors/encoding.json` | TODO (G-CRYPTO) |
| XBS-016 | Archived-entry restore at claim | 007 | testnet run where a channel entry is archived, then claimed | TODO |
| XBS-017 | Smaller TTL extension | 007 | configurable extension instead of `max_ttl`; deposit fee re-measured | TODO (measured: 2,079,421 stroops per new channel, 303,509,316 for the first deposit) |
| XBS-018 | **USER: post upstream** (#3341 comment, then spec PR) | 004, 005, 006 | Steps in the README "NEXT ACTION" box; comment link and PR link recorded here | TODO (reminder added 2026-11-06; upstream re-checked that day: no Stellar batch-settlement PR, #3341 quiet since 2026-09-01) |
| XBS-019 | x402 v2 HTTP transport helpers + facilitator over HTTP | 008 | `PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE` / `PAYMENT-RESPONSE` base64 JSON codec; `/verify`, `/settle`, `/supported` server and client; tests | DONE(2026-11-08, `packages/scheme-batch-settlement/src/http.ts`; header names from upstream transports-v2/http.md, not checked against `@x402/core` code: XBS-011) |
| XBS-020 | Paid API (resource server) and paying agent | 019 | 402 → deposit or voucher → 200 with PAYMENT-RESPONSE; dynamic pricing; claim batch; cooperative refund; corrective 402; top-up after refund; allowlist | DONE(2026-11-08, `packages/scheme-batch-settlement/src/paid-api.ts`, `packages/scheme-batch-settlement/src/agent.ts`) |
| XBS-021 | Offline tests of the three roles over localhost HTTP | 020 | real `node:http` server, fake chain modelling contract accounting | DONE(2026-11-08, `packages/scheme-batch-settlement/test/http.test.ts`, 7 tests; 34 TS tests total) |
| XBS-022 | Local testnet demo: `pnpm demo:serve`, `pnpm demo:session` | 020 | three roles in one process over HTTP on 127.0.0.1, runtime throwaway keys in `.cache/`, reuses the recorded deployment if live; session recorded to a fixture | DONE(2026-11-08, `fixtures/batch-settlement/testnet/demo-session.json` captured 05:17-05:24 UTC: 7 paid requests, 2 claim batches, 1 refund; demo:serve exercised by hand: calls, claim, refund) |
| XBS-023 | Demo web app `web/` | 022 | Vite + React + TS strict + Tailwind v4, kit tokens; data from fixtures via `pnpm demo:data` with provenance; live check and live session; builds offline | DONE(2026-11-08, screenshots checked in light and dark at 1440 px and light at 390 px; 3 data tests) |
| XBS-024 | Docs site `site/` | 004 | Astro + Starlight with kit theme; binding spec, field mapping, interfaces, spike synced from source files; measurements generated from fixtures | DONE(2026-11-08, 10 pages) |
| XBS-025 | MVP docs: `MVP-PLAN.md`, `DEMO.md`, `PITCH.md`, `DEPLOY.md`, README status | 023, 024 | numbers only from fixtures, tagged | DONE(2026-11-08; also corrected a units slip in the README e2e row: the claim paid 0.535 XLM, not 5.35 XLM) |
| XBS-026 | Persist the voucher manager (server watermark, latest vouchers) | 020 | restart of `demo:serve` keeps unclaimed charges; tests | TODO (in-memory today; a restart loses unclaimed charges, stated in the web app and DEMO.md) |
| XBS-027 | Mobile-width visual check of `web/` | 023 | screenshot at 390 px; no horizontal page scroll | DONE(2026-11-08, light theme at 390 px: document width 390; wide tables scroll inside their own frame) |
| XBS-028 | Refund epoch in the voucher message (stale-voucher-after-refund) | 007 | voucher message or channel id binds a refund epoch; vectors regenerated; test that an old voucher cannot claim after refund and top-up | TODO (audit 2026-11-08, code reading only; documented in RISKS.md; changes bytes and the deployed contract) |
| XBS-029 | Extend contract instance TTL in `claim` and `refund`; property tests on accounting invariants | 007 | instance bump covered by the XBS-016 test; proptest on random claim/refund/withdraw sequences (balance >= total_claimed, payouts = deltas, replay idempotent, refund cap) | TODO (audit 2026-11-08; a contract change means a new wasm hash and a new testnet recording) |
| XBS-030 | Audit-2026-11-08 fixes to the demo | 022, 023 | demo:serve starts on a slow link; Origin/Host/content-type guard; refund fails closed; inferred refusal causes labelled; favicon and tabpanel | DONE(2026-11-08; browser-driven testnet session re-run after the fixes, see README status and `screenshots/fix-live-*.png`; guards checked with curl: foreign Origin 403, foreign Host 403, text/plain 415, local origin allowed; new test for the refund fail-closed rule, 35 TS tests) |
| XBS-031 | Run `pnpm audit --prod` in root, web and site; independent a11y/Lighthouse pass | 023, 024 | no known advisories, or each one recorded | TODO (registry too slow in the audit and fix sessions; do this on a fast link before hosting or publishing) |

## Cross-project requests

None. Possible later link: activity-ledger revenue statements could read `claimed` events (brief "Plugs into kit"). Not requested.
