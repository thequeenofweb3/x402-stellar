# MVP plan: x402-batch-settlement (XBS)

<!-- SPDX-License-Identifier: Apache-2.0 -->

Written 2026-11-08 at the start of the MVP run. Testnet only. Facilitator runs locally. Drafts in `drafts/batch-settlement/` stay unposted (G-OUTREACH).

## 1. Current state (read 2026-11-08, before any change)

| Part | State |
|---|---|
| Binding spec, #3341 comment, PR text | drafted in `drafts/batch-settlement/`, not posted |
| Channel contract (`channel/contracts/channel`) | complete for the draft-0 interface, 19 unit tests, wasm 16,564 B, sha256 `a49bb422…8537`. Deployed once on testnet (`CCRRZ7A3…EDP5E`, 2026-11-04). DEMO-ONLY, unaudited |
| TS library (`packages/scheme-batch-settlement/src/`) | encoders, client, facilitator mechanism, server voucher manager, testnet `Chain`. 27 offline tests. No `todo!()`/`NotImplemented` on any path |
| Testnet evidence | `fixtures/batch-settlement/testnet/e2e-run.json` (deposit, vouchers with dynamic pricing, one claim over 2 channels, replay, refund, timed withdrawal, claim batch 1..6 rows) and `spike-auth-expiry.json` |
| Missing for a demo | No HTTP layer: the e2e calls the facilitator and voucher manager as functions. There is no paid API that answers `402`, no agent that reacts to `402`, no way to watch channel state while it happens, no web surface, no docs site |

## 2. MVP definition: what an investor sees in 3-5 minutes

1. **Web app, recorded tab (works offline from committed data).** The 2026-11-04 testnet run as a story: two agents open channels, 7 paid requests, 1 claim transaction that pays 0.535 XLM against 0.61 XLM signed (dynamic pricing; 5,350,000 vs 6,100,000 stroops), replay pays 0, refund, withdrawal delay. Every number carries a "Testnet run, 2026-11-04" chip and links to the transaction on a testnet explorer. A claim-cost chart (1..6 rows) with its table.
2. **Web app, live check of that run.** One button reads the two recorded channels from the public testnet RPC in the browser (read-only `getLedgerEntries`) and shows their current on-chain state and TTL, labelled "Live read, testnet ledger N".
3. **Web app, live session tab (with `pnpm demo:serve` running).** A local process plays three roles over real HTTP on `127.0.0.1:8402`: a paid API that answers `402 PAYMENT-REQUIRED`, a local facilitator (`/facilitator/verify|settle|supported`), and an agent client that pays with cumulative vouchers in `PAYMENT-SIGNATURE`. From the page: make the agent call the API (deposit on first call, vouchers after), see the server watermark, the payer-signed ceiling and the on-chain balance move, press "Claim batch" (one transaction for every channel with unclaimed charges), press "Refund" (cooperative refund of the unclaimed escrow). Every transaction links to the testnet explorer. When the server is not running the tab says so; nothing is simulated.
4. **Recorded HTTP session.** `pnpm demo:session` runs the same HTTP flow headless on testnet and writes `fixtures/batch-settlement/testnet/demo-session.json`, so the recorded tab can also show the 402 round trips (headers decoded) from a real run.
5. **Docs site (`site/`).** The binding spec (synced from `drafts/batch-settlement/`, labelled "draft, not posted upstream"), byte layouts, field mapping, the host-limit spike, measurements, how to run the demo, status and limits.

## 3. Surface choice

Both, as recommended: `web/` (Vite + React + TS strict + Tailwind v4) for the interactive payment-channel demo, and `site/` (Astro Starlight, kit theme) for the binding spec. Reason for both: the value is two-sided. Investors need to see a paid API being paid; ecosystem engineers and x402 maintainers need to read the binding.

## 4. Tasks this run

| Ticket | Work |
|---|---|
| XBS-019 | `packages/scheme-batch-settlement/src/http.ts`: x402 v2 HTTP transport helpers (`PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE`, `PAYMENT-RESPONSE`, base64 JSON), HTTP facilitator server and client |
| XBS-020 | `packages/scheme-batch-settlement/src/paid-api.ts` (resource server: 402, verify, precheck, handler, commit, claim batch, refund) and `packages/scheme-batch-settlement/src/agent.ts` (paying agent: 402 handling, deposit or voucher, corrective 402, response checks) |
| XBS-021 | Offline tests: the three roles over real localhost HTTP with the fake chain |
| XBS-022 | `packages/scheme-batch-settlement/scripts/demo-server.ts` (`pnpm demo:serve`) and `packages/scheme-batch-settlement/scripts/demo-session.ts` (`pnpm demo:session`, writes the fixture) on testnet with runtime throwaway keys |
| XBS-023 | `web/` app with recorded, live-check and live-session views; `pnpm demo:data` builds its JSON from fixtures with provenance |
| XBS-024 | `site/` docs site; `pnpm sync` copies the drafts and docs into it |
| XBS-025 | `DEMO.md`, `PITCH.md`, `DEPLOY.md`, README status table, TASKS |

## 5. Left out, and why

| Item | Why |
|---|---|
| Mainnet anything | G-VALUE. The contract is unaudited |
| Posting the drafts upstream (XBS-018) | G-OUTREACH: the user posts |
| `@x402/core` wiring (XBS-011) | Waits for maintainers to invite code; the HTTP layer here follows `specs/transports-v2/http.md` header names but is not checked against `@x402/core` |
| Timed withdrawal in the live session | The demo would have to wait out the withdraw delay (900 s minimum in the x402 range). The recorded run shows it (120 s on a 10 s-minimum deployment) |
| `claim_and_refund` (XBS-012), facilitator-managed mode (XBS-013), smart-wallet payer (XBS-010), archived-entry restore (XBS-016), smaller TTL (XBS-017), independent vectors (XBS-015), mainnet `max_entry_ttl` read (XBS-009) | Each is a separate ticket with its own acceptance; none is needed for the core claim the demo makes |
| Persistence for the voucher manager | In-memory is enough for a session demo; a restart loses unclaimed charges, which the live tab states |
| Hosting, npm/crates publishing | Later phase (`DEPLOY.md`) |

## 6. Outcome (2026-11-08, end of run)

| Ticket | Result |
|---|---|
| XBS-019..021 | Done. `packages/scheme-batch-settlement/src/http.ts`, `packages/scheme-batch-settlement/src/paid-api.ts`, `packages/scheme-batch-settlement/src/agent.ts`; 7 new offline tests (34 TS tests at the time; 35 after the audit fixes) |
| XBS-022 | Done. `pnpm demo:session` recorded `fixtures/batch-settlement/testnet/demo-session.json` (2026-11-08 05:17-05:24 UTC); `pnpm demo:serve` driven by hand: two agents, claim batch of 2 rows, refund |
| XBS-023 | Done. `web/` builds; checked in light and dark at 1440 px and light at 390 px, live session checked against the running process |
| XBS-024 | Done. `site/` builds, 10 pages |
| XBS-025 | Done. `DEMO.md`, `PITCH.md`, `DEPLOY.md`, README status |
| Found on the way | The README's e2e row said the claim paid 5.35 XLM; it paid 5,350,000 stroops = 0.535 XLM. Corrected |
| Not done | Everything in section 5, plus XBS-026 (voucher-manager persistence) |
