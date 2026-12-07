# x402 batch settlement on Stellar: one-page brief

<!-- SPDX-License-Identifier: Apache-2.0 -->

2026-11-08. Status: DEMO-ONLY, testnet only, unaudited. Tags: [P] primary source read, [M] measured on testnet, [E] estimate with method, [I] inferred.

## Problem

- x402 lets an HTTP API answer `402 Payment Required` and be paid per request, which suits AI agents and other machine clients. In its basic `exact` scheme every paid request is settled on chain [P: x402 `specs/schemes/exact/scheme_exact_stellar.md`, read 2026-11-04].
- Upstream x402 defines a `batch-settlement` scheme for high-frequency clients (escrow once, pay each request with a signed cumulative voucher, settle many later) and has bindings for EVM and SVM. It has no Stellar binding: `specs/schemes/batch-settlement/` holds `_evm`, `_svm` and `_cloudflare` only, and no Stellar batch-settlement PR exists [P: GitHub search and repo tree, re-checked 2026-11-06]. `@x402/stellar` 2.29.0 exports `exact` only [P: npm view, 2026-11-04].
- Issue x402-foundation/x402#3341 asks for one and argues that Soroban auth entries cannot carry long-lived vouchers. We reproduced that limit on testnet: an auth entry cannot be signed to expire more than 3,110,399 ledgers ahead [M: `fixtures/batch-settlement/testnet/spike-auth-expiry.json`, 2026-11-04, protocol 30].

## What it does

A draft Stellar binding for x402 `batch-settlement`, shaped like the EVM and SVM bindings, plus a working reference:

- a Soroban channel contract where one instance holds many channels, vouchers are ed25519 messages checked with the host's `ed25519_verify` (no ledger expiry), and one `claim` redeems many channels and pays each receiver once;
- TypeScript: client, facilitator (fee-sponsored deposits), paid-API server with dynamic pricing, a paying agent, and the x402 HTTP headers;
- a web demo (recorded runs, a live read of testnet from the browser, and a live session against a local paid API) and a docs site with the spec.

## Who it is for

x402 maintainers and the Stellar ecosystem (a binding to review and adopt), facilitator operators, and API sellers who want agents to pay per request on Stellar without a transaction per request.

## Working today (all testnet, all numbers from committed captures)

| What | Figure | Source |
|---|---|---|
| Paid requests settled by one claim transaction | 7 requests over 2 channels; the claim paid 0.535 XLM against 0.61 XLM signed (dynamic pricing) | [M] `fixtures/batch-settlement/testnet/e2e-run.json`, 2026-11-04 |
| Replay of the same claim | paid 0 | [M] same |
| Full lifecycle | deposit, vouchers, batch claim, cooperative refund (2.83 XLM), timed withdrawal (early finalize refused, claim inside the delay) | [M] same |
| HTTP session: paid API, facilitator, two agents | 7 paid HTTP requests (4 by voucher alone), 0.285 XLM charged, 2 claim batches, 1 refund of 4.805 XLM; everything charged was claimed on chain | [M] `fixtures/batch-settlement/testnet/demo-session.json`, 2026-11-08 |
| Cost per extra channel in a claim | about 1.21M CPU instructions and 716 write bytes | [M] linear fit over 1 to 6 simulated rows |
| Channels per claim transaction | about 183, bound by write bytes | [E] extrapolated from the fit and testnet limits at protocol 30; transaction size, footprint and read-entry limits not modelled; mainnet settings not read (XBS-009); not submitted at that size. Not a general figure |
| Opening a channel (fee paid by the facilitator) | 0.208 XLM; 30.35 XLM for the first deposit into a fresh contract (TTL rent, fix tracked) | [M] e2e fixture |
| Tests | 19 Rust contract tests, 35 TypeScript tests (incl. cross-language vectors and the HTTP roles), 3 web data tests | `bash scripts/check.sh`, 2026-11-08 |

## Why Stellar

Soroban exposes `ed25519_verify` as a host function, so a voucher is a plain signature with no expiry; SEP-41 tokens (including USDC through the Stellar Asset Contract) are the settlement asset; fees are low enough that one transfer per receiver per claim is cheap; x402 `exact` already runs on Stellar, so batch-settlement fills the high-frequency gap in the same toolchain.

## Prior art (no novelty claim)

Ed25519-voucher channels on Soroban already exist: SDF's `one-way-channel`, Renn (a pooled-vault x402 variant built for a hackathon), and several proofs of concept. None is an upstream-shaped x402 binding with an open PR. Details and dates in `PRIOR-ART.md`.

## Roadmap

1. User posts the draft comment on #3341 and, if welcomed, the spec PR (XBS-018; drafts ready).
2. Wire into `@x402/core` mechanism interfaces if maintainers invite code (XBS-011).
3. Contract: `claim_and_refund` in one call (XBS-012), smaller TTL extension to cut deposit rent (XBS-017), archived-entry restore test (XBS-016), smart-wallet payers (XBS-010).
4. Server: persistent voucher manager (XBS-026), facilitator-managed mode (XBS-013).
5. Independent third implementation of the test vectors (XBS-015), then an external audit.

## Risks and gates

- Not audited; no mainnet deployment or write until an audit, a value cap and written approval (G-VALUE). Prototype crypto wiring is labelled DEMO-ONLY (G-CRYPTO).
- The #3341 author or SDF may write the binding first; the draft offers help and data rather than claiming the work.
- Maintainers may prefer `one-way-channel` unchanged (one contract per channel, no cross-channel batching).
- No canonical Stellar deployment of the channel contract yet; clients must allowlist contracts.

## What launch needs

Static hosting for the web app and docs site; a decision on whether to host the live session (a testnet-only process with throwaway keys and rate limits) or keep it local; publishing the TypeScript package and contract crate under final names; an external audit before any value. See `DEPLOY.md`.
