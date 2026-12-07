> **Moved into x402-stellar on 2026-11-28 (M3, XST-003).** This is the x402-batch-settlement README, kept for its record of what was built and measured. Paths and commands below were updated to this repository in M6 (XST-006); dated results are as recorded. Where things moved:
> - package: `packages/scheme-batch-settlement/` (scripts included; run its commands from there);
> - contract: `channel/`;
> - fixtures: `fixtures/batch-settlement/`;
> - drafts: `drafts/batch-settlement/`;
> - docs: `docs/batch-settlement/`;
> - throwaway keys: `.cache/batch-settlement/`.
>
> `web/` and `site/` keep their names. See `MIGRATION.md`.

# x402-batch-settlement

A draft Stellar network binding for the x402 `batch-settlement` scheme (cumulative vouchers, deferred claim), for x402-foundation/x402#3341. It comes with a **DEMO-ONLY** reference: a Soroban channel contract, a TypeScript client, a facilitator mechanism, an x402 HTTP layer (paid API, facilitator over HTTP, paying agent), a testnet e2e, a demo web app and a docs site.

Project #15 of the 2026-11-03 session, promoted from the kit's `briefs/slices/p090-x402-batch-settlement.md` (in `stellar-institutional-kit/`, not in this repository). Ticket prefix XBS. No novelty claim: see `PRIOR-ART.md` (one-way-channel, Renn and others exist; no Stellar batch-settlement PR exists upstream). `upto` and auth-capture are out of scope (both are taken).

**Unaudited. Testnet only. Not for value** (G-VALUE, G-CRYPTO). Nothing has been posted upstream (G-OUTREACH).

> **NEXT ACTION (user, G-OUTREACH): post this upstream.** Re-checked 2026-11-06: x402#3341 is still open and quiet (1 comment, last 2026-09-01), and there is still no Stellar batch-settlement PR. Upstream `specs/schemes/batch-settlement/` has `_evm`, `_svm` and `_cloudflare` only. Steps, in order:
> 1. Re-run the check: `gh api "search/issues?q=repo:x402-foundation/x402+is:pr+stellar+batch"` and read the latest #3341 comments. If someone has opened a Stellar binding, review theirs instead of opening a rival.
> 2. Post `drafts/batch-settlement/p090-x402-3341.md` as a comment on #3341. Before posting, add one line saying the voucher format is meant to line up with SDF's `stellar-mpp-sdk` cumulative-voucher channel (#76, #91), so the two don't fork.
> 3. If the thread welcomes it, open the PR: `drafts/batch-settlement/scheme_batch_settlement_stellar.md` → `specs/schemes/batch-settlement/scheme_batch_settlement_stellar.md`, using `drafts/batch-settlement/PR-description.md`. Spec only; offer the reference contract and TS as a follow-up (XBS-011).
> 4. Record the links in `TASKS.md` XBS-018.
>
> Tracked as XBS-018.

## Status (2026-11-08)

| Part | State |
|---|---|
| Prior art (XBS-001) | done 2026-11-04. No upstream Stellar batch-settlement PR. Overlap with one-way-channel, Renn (pooled hackathon variant) and others; scope narrowed (`PRIOR-ART.md`) |
| Spike: #3341 host limit (XBS-002) | **reproduced on testnet** [M]: auth-entry expiration limit = `seq + 3,110,399` (`max_entry_ttl` 3,110,400, protocol 30); rejection seen in simulation and on chain (`SPIKE-01.md`) |
| Field mapping EVM/SVM → Stellar (XBS-003) | done (`FIELD-MAPPING.md`) |
| Binding spec draft, #3341 comment, PR text | drafted in `drafts/batch-settlement/`, **not posted**. User review pending. Upstream markdown lint not run (XBS-014) |
| Contract `sik-x402-batch-settlement-channel` | works on testnet; 19 unit tests; fmt + clippy `-D warnings` clean; wasm 16,564 B, sha256 `a49bb422…8537`. **Unaudited, DEMO-ONLY** |
| TS encoders / client / facilitator / server voucher manager | work; tsc strict clean; cross-language vector tests against Rust output |
| x402 HTTP layer (XBS-019..022): paid API (`402` + `PAYMENT-REQUIRED`), facilitator over HTTP (`/verify`, `/settle`, `/supported`), paying agent (`PAYMENT-SIGNATURE`, checks `PAYMENT-RESPONSE`, corrective 402, top-up after refund) | works. 7 offline tests run the three roles over localhost HTTP. **Recorded on testnet 2026-11-08** [M] (`fixtures/batch-settlement/testnet/demo-session.json`): 7 paid requests (3 with a deposit, 4 voucher only), 0.285 XLM charged, 2 claim batches, 1 refund of 4.805 XLM, all charges claimed on chain at the end. `pnpm demo:serve` also checked by hand the same day (calls, claim, refund) |
| Offline test total | 35 TS tests + 19 Rust tests + 3 web data tests; `bash scripts/check.sh` green 2026-11-08 |
| Testnet e2e | **green** 2026-11-04 [M]: deploy, byte parity with deployed contract, deposit, dynamic-pricing vouchers, one claim over 2 channels (paid 0.535 XLM against 0.61 XLM signed, i.e. 5,350,000 vs 6,100,000 stroops), claim replay paid 0, cooperative refund, early finalize refused, claim inside delay, finalize after 120 s, post-withdrawal claim refused, claim batch 1-6 rows simulated |
| Measured costs | claim ≈ +1.21M instructions and +716 write bytes per row; about 183 rows per tx [E: extrapolated from testnet limits at protocol 30; tx size and footprint limits not modelled, never submitted at that size]; first deposit's resource fee 303.5M stroops (30.35 XLM) due to `max_ttl` rent (XBS-017); later deposits 2,079,421 stroops (0.208 XLM) |
| Web app `web/` (XBS-023) | builds (`pnpm build`, static `dist/`). Recorded run, decoded headers, claim cost chart, a read-only "Check on chain" (browser `getLedgerEntries`), live session against `pnpm demo:serve`, status table. Every figure carries its provenance |
| Docs site `site/` (XBS-024) | builds (Astro 7.4.2 + Starlight 0.42.7, kit theme). Binding spec, field mapping, interfaces and spike synced from the project files; measurements generated from fixtures |
| Independent audit 2026-11-08 and fixes | Audit found no critical or high issue. Re-verified 2026-11-08 20:00 UTC [M]: `pnpm demo:serve` (documented command, no extra flags) started in about 55 s on a loaded host and a full browser-driven session ran on testnet with no page errors: A deposit (100 s), A voucher-only call, B deposit, one claim of 2 rows (0.075 XLM), refund A 4.95 XLM, A top-up deposit, claim of 1 row, refund B 4.975 XLM; screenshots `screenshots/fix-live-*.png`. Fixed: `demo:serve` failing to start on a loaded or slow host (connect timeout, friendbot skipped for already-funded accounts); cross-origin POSTs to the local demo server (Origin, Host and content-type guard); `Agent.refund` now fails closed on a bad `PAYMENT-RESPONSE`; inferred refusal causes are labelled `[I]`; the 183-rows figure states its limits; favicon and tabpanel added. **Open** (see RISKS.md, TASKS.md XBS-028..031): stale voucher after refund and top-up of the same channel, instance TTL only extended on deposit, no property tests, `pnpm audit` not completed, `/facilitator/settle` unauthenticated (localhost only) |
| Not done / not checked | mainnet `max_entry_ttl` (XBS-009); smart-wallet payer (XBS-010); `@x402/core` wiring (XBS-011); `claim_and_refund` (XBS-012); facilitator-managed mode (XBS-013); archived-entry restore (XBS-016); smaller TTL (XBS-017); independent third vector implementation (XBS-015); voucher claimed months after signing on a live network (unit test only); voucher-manager persistence (in memory only); hosting and publishing (`DEPLOY.md`) |

Notes from the 2026-11-04 run: the testnet scripts retry connection-level fetch failures (`installFetchRetry`) and should be run with `NODE_OPTIONS=--dns-result-order=ipv4first` on this machine (no IPv6 route; the `demo:*` scripts set it). One run with `maxTimeoutSeconds = 30` failed on chain with `signature has expired` (see `SPIKE-01.md` §3). The e2e and the demo use 120 s.

Investor demo: `DEMO.md`. One-page brief: `PITCH.md`. Later-phase hosting and publishing: `DEPLOY.md`. MVP scope: `MVP-PLAN.md`.

## Commands

```
pnpm install                               # at the repository root: one workspace and lockfile
bash scripts/check.sh                      # at the root: every check in the repository, this part included

cd packages/scheme-batch-settlement        # this part's own commands; channel/rust-toolchain.toml pins 1.97.1 + wasm32v1-none
bash scripts/check.sh                      # fmt, clippy -D warnings, cargo test, lint, tsc, TS tests, web tests + build, docs build (offline)
XBS_SKIP_SURFACES=1 bash scripts/check.sh  # same without the web/docs builds
pnpm test                                  # TS tests only (offline)
(cd ../../channel && UPDATE_VECTORS=1 nice -n 10 cargo test -j 2 vectors_match_fixture)   # after a SPEC §1 change only

# testnet (throwaway friendbot keys in .cache/batch-settlement/, never mainnet), still in packages/scheme-batch-settlement
pnpm demo:serve                            # paid API + facilitator + 2 agents on 127.0.0.1:8402, for web/ "Live session"
pnpm demo:session                          # headless HTTP session -> fixtures/batch-settlement/testnet/demo-session.json (~7 min)
node scripts/spike.ts                      # auth-entry expiration ceiling -> fixtures/batch-settlement/testnet/spike-auth-expiry.json
bash scripts/build-wasm.sh                 # stellar contract build for this crate only
NODE_OPTIONS=--dns-result-order=ipv4first node scripts/e2e.ts [--batch K]   # deploy + full flow -> fixtures/batch-settlement/testnet/e2e-run.json (~13 min)

# surfaces, from the repository root
cd web && pnpm build && pnpm preview       # http://localhost:4173
cd site && pnpm build && pnpm preview      # http://localhost:4321
```

## Layout

| Path | What |
|---|---|
| `drafts/batch-settlement/scheme_batch_settlement_stellar.md` | The binding (draft-0) |
| `drafts/batch-settlement/p090-x402-3341.md` | Draft comment for #3341 (not posted) |
| `drafts/batch-settlement/PR-description.md` | Draft PR text (not opened) |
| `SPIKE-01.md` | Host-limit spike results and claim cost measurements |
| `FIELD-MAPPING.md` | EVM and SVM fields mapped to Stellar |
| `channel/contracts/channel` | `sik-x402-batch-settlement-channel` (soroban-sdk =25.3.2) |
| `packages/scheme-batch-settlement/src/` | encoders, client, facilitator, server voucher manager, testnet chain, HTTP transport (`http.ts`), paid API (`paid-api.ts`), paying agent (`agent.ts`) |
| `packages/scheme-batch-settlement/scripts/demo-lib.ts`, `demo-server.ts`, `demo-session.ts` | the local testnet demo (three roles in one process over HTTP) |
| `packages/scheme-batch-settlement/test/` | vitest suites (offline) |
| `fixtures/batch-settlement/vectors/encoding.json` | Rust-generated cross-language vectors |
| `fixtures/batch-settlement/testnet/` | spike, e2e and HTTP-session captures with provenance |
| `web/` | demo app (Vite + React + TS + Tailwind v4); `pnpm demo:data` builds `web/src/data/demo.json` from fixtures |
| `site/` | docs site (Astro + Starlight); `pnpm sync` copies drafts/docs into it |

## Versions

Rust 1.97.1, soroban-sdk =25.3.2, ed25519-dalek =2.2.0 (tests only), Stellar CLI 25.2.0, Node 24, pnpm 10.22.0, TypeScript 7.0.2, `@stellar/stellar-sdk` 17.4.0 (new XDR API). Web: Vite 8.3.6, React 19.3.1, Tailwind 4.3.5. Docs: Astro 7.4.2, Starlight 0.42.7. Testnet protocol 30 at capture time.
