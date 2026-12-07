# Prior art: x402 `batch-settlement` on Stellar

Re-check for XBS-001, run 2026-11-04 (UTC) through `gh api` (2 s between REST calls, 7 s between search calls) and `npm search`. Raw responses are cached under `.cache/gh/` (gitignored). Trust tags: [P] primary source read, [S] secondary, [I] inferred, [U] unverified.

## Verdict

**No STOP. Partial overlap. The scope narrows.**

- Nobody has opened a PR to `x402-foundation/x402` for a Stellar `batch-settlement` binding. The only upstream artefact is issue #3341 (open, one comment, both from Eras256, 2026-09-01) [P].
- Ed25519-voucher payment channels on Soroban already exist and are not new: `stellar-experimental/one-way-channel` (SDF), `marcelosalloum/x402-stellar-channels` (PoC), `ola196/aetheris-stellar-payments`, Tallybook's indexer, Ferrule, and Renn. This project does **not** claim the channel contract or the ed25519-voucher idea as new. It also makes no "first" or "novel" claim of any kind (G-NOVELTY).
- One project, **Renn** (`Muhammed5500/Renn`, MIT), already ships a document called `scheme_batch_settlement_stellar.md` and an npm package (`rennpay`) that registers an x402 `batch-settlement` scheme on Stellar testnet [P]. It uses a different model: a pooled vault, an operator-ordered ledger that co-signs every voucher, and the `upfront` flow. It was built in one weekend for a hackathon (created 2026-09-19, last push 2026-09-20, 0 stars), it has no upstream PR, and its wire format does not follow the EVM/SVM bindings.

**Narrowed scope.** The deliverable is an *upstream-shaped* channel binding. It reuses the EVM/SVM wire vocabulary (`channelConfig`, `receiverAuthorizer`, `withdrawDelay`, `deposit`/`voucher`/`refund` payloads, corrective 402, client verification rules). It adds the **measured** testnet answer to #3341's host-limit question, and a small reference contract, client and facilitator that can be run, so the binding can be checked against a working implementation. Renn's pooled design and #3620 (pooled escrow) are cited as alternatives, not competitors to beat.

**Main absorb risk.** The #3341 author offered to write the full binding ("Happy to write the full `scheme_batch_settlement_stellar.md`"). SDF could also extend `stellar-mpp-sdk`'s channel mode. The draft comment in `drafts/batch-settlement/` therefore offers to help rather than claiming the work.

## x402-foundation/x402 (searched 2026-11-04)

| Query (GitHub search) | Hits | Relevant results |
|---|---|---|
| `repo:x402-foundation/x402 is:pr batch-settlement` | 205 | Bindings or ports for EVM (Python #4018, TS #4061 facilitator-managed custody), SVM (Python #3734), Bitcoin #3544, Cardano #3580, XRPL #4107/#2952, Hedera #3466, credit network #2612. **No Stellar** [P] |
| `repo:x402-foundation/x402 is:pr stellar` (2 pages, 96) | 96 | `upto` for Stellar: #3859, #3781, #3428, #3134, #3098. Auth-capture for Stellar: **#4124 (enliven17, 2026-11-03)** plus issue #4122. Others are fixes to `exact`. **No batch-settlement** [P] |
| `repo:x402-foundation/x402 batch stellar` | 23 | #3341 (the target issue), #4041 (Midnight binding request), no PR [P] |
| `repo:x402-foundation/x402 soroban` | 42 | Same set; #3168 (exact: 2-ledger expiration tolerance), #3279 (CAP-71 V2 address credentials) are useful context [P] |
| `repo:x402-foundation/x402 voucher stellar` | 3 | #3341, #3986, #4041 [P] |
| `repo:x402-foundation/x402 is:pr channel stellar` | 5 | none relevant [P] |
| code search `scheme_batch_settlement_stellar` | 0 | [P] |

Upstream spec files read at `main` = `58e667ff091cfb9138c24a06c8f1ddd5546fc438`: `specs/schemes/batch-settlement/scheme_batch_settlement.md`, `_evm.md` (v1.1, 2026-10-06), `_svm.md`, `specs/schemes/exact/scheme_exact_stellar.md`. The TypeScript `@x402/stellar` 2.29.0 (2026-10-28) exports `./exact/{client,facilitator,server}` only [P: npm view].

Issue #3341 [P]: the author states, from reading `rs-soroban-env` (`auth.rs` `verify_and_consume_nonce`, `ledger_info.rs` `max_live_until_ledger_checked`), that an address credential's `signatureExpirationLedger` must be `<= seq + max_entry_ttl - 1`, and that `stellar network settings` showed `max_entry_ttl = 3110400` on testnet. The issue proposes `env.crypto().ed25519_verify` vouchers with no expiry. The comment cites one-way-channel as precedent. **Nobody had reproduced the limit on chain.** XBS-002 does this (see `SPIKE-01.md`).

## Stellar and SDF

| Repo / package | Licence | Last push | What it is | Overlap |
|---|---|---|---|---|
| `stellar-experimental/one-way-channel` @ `25dea1b` | Apache-2.0 | 2026-08-20 | One contract per channel (via factory). Commitment = XDR `{domain "chancmmt", network, channel, amount}` signed with an ed25519 `commitment_key`. `settle`/`close` need `to.require_auth()`, `close_start` by funder, `refund` after `refund_waiting_period` ledgers [P: read via `gh api`, no code copied] | Same primitive. Not an x402 binding. Our contract differs: one instance holds many channels, so a claim can cover many of them; delay is in seconds (x402 `withdrawDelay`), not ledgers; dynamic-pricing claims (`total_claimed <= signed max`); claims are relayable with a receiver-authorizer signature |
| `stellar/stellar-mpp-sdk` | none in API | 2026-10-26 | MPP charge and channel modes. Channel mode uses one-way-channel. Recent: #76 verify vouchers against stored `CommitmentKey`, #91 cumulative vouchers [P] | MPP, not x402. No x402 batch-settlement |
| `@stellar/mpp` 0.7.1 | | 2026-07-02 | npm package of the above [P] | same |
| `tempoxyz/mpp-specs` | NOASSERTION | 2026-11-02 | `specs/methods/stellar/draft-stellar-charge-00.md` only. Session methods exist for EVM, Solana, Hedera, Lightning, XRPL, Tempo. **No Stellar session draft** [P]. #387 adds a generic session intent | Gap on the MPP side too (not in scope) |

## Facilitators and vendors

| Repo / package | Licence | Last push | Overlap |
|---|---|---|---|
| `OpenZeppelin/relayer-plugin-x402-facilitator` | AGPL-3.0 | 2026-11-03 | Tree has no batch, channel or upto paths; README lists `ExactStellarScheme` only [P] |
| `Tallybook-Org/tallybook` | Apache-2.0 | 2026-10-21 | Bookkeeping and indexing for x402, MPP charge and MPP channels (`internal/indexer/channels.go`, `internal/stellar/channel.go`). Indexes one-way-channel events. Not a binding [P] |
| `Tallybook-Org/tallybook-contracts` | Apache-2.0 | 2026-11-01 | Registry and dispute contracts [S: description only] |
| `@rail402.dev/facilitator` 0.5.1 | | 2026-10-29 | Stellar x402 facilitator ("strict verification and idempotent settlement") [S: npm description] |
| `@codekaya/x402-upto-stellar` 0.1.0 | | 2026-10-20 | `upto` for Stellar (not in our scope) [S] |
| `@circle-fin/x402-batching` 4.0.0 | | 2026-10-22 | Circle Gateway batching, EVM [S] |

## GitHub repos created since 2026-01-01

| Repo | Created | Last push | Stars | Licence | Overlap |
|---|---|---|---|---|---|
| `Muhammed5500/Renn` (`rennpay`) | 2026-09-19 | 2026-09-20 | 0 | MIT | x402 `batch-settlement` on Stellar testnet. **Pooled vault**, operator co-signs every voucher, `upfront` flow, `settle_batch` nets positions. Has `docs/scheme_batch_settlement_stellar.md` (169 lines), which gives the same `max_entry_ttl` reason for raw ed25519 [P]. Different model, no upstream PR, inactive since the hackathon |
| `marcelosalloum/x402-stellar-channels` | 2026-03-17 | 2026-03-18 | 1 | none | PoC unidirectional channel for x402. Custom headers, ed25519 signed state, benchmark (20 calls 102 s vs 12 s) [P: README]. Predates the upstream batch-settlement spec. No licence, so ideas only |
| `ola196/aetheris-stellar-payments` | 2026-10-03 | 2026-10-05 | 0 | none | "stellar-channel" project-specific x402 v2-style scheme with escrow and cumulative ed25519 vouchers. Explicitly not the registered scheme [P: README] |
| `LumenRoute/lumenbazaar-contracts` | 2026-09-02 | 2026-10-27 | 6 | MIT | `upto` sessions [P: README]. Not batch-settlement |
| `winsznx/routedock` | 2026-04-08 | 2026-11-02 | 13 | MIT | Routes between x402 `exact`, MPP charge and MPP session. Says one-way-channel "is unaudited and has no safe integration path" [P: README] |
| `Handilusa/Ferrule` | 2026-04-04 | 2026-04-12 | 0 | MIT | MPP session channel demo [S: description] |

Searches used: `x402 stellar created:>2026-01-01` (308 repos; filtered on batch, channel, voucher, stream, session, deferred, cumulative), `batch-settlement stellar` (1 hit, unrelated: paul-motron/SwapIT), `x402 channel soroban` (5), `x402 voucher soroban` (1). npm: `x402 stellar`, `x402 batch-settlement`, `stellar payment channel`.

## Not searched or not possible

- Discord, Telegram and the SDF dev forum (login walls; G-OUTREACH).
- Private forks and branches of the #3341 author. If they are already drafting the binding, our draft becomes input to that work, not a competitor.
- crates.io: no x402-specific Rust crate search was run.

## Re-check, 2026-12-05 (XST-004)

Through `gh api`, read-only. Raw output is in `work/XST-004/logs/upstream-recheck.log` (local, gitignored).

- #3341 is open with one comment, by its author (2026-09-01), last updated 2026-09-01 [P]. The comment already cites `stellar-experimental/one-way-channel` and MPP channel mode as precedent.
- No Stellar binding: `specs/schemes/batch-settlement/` (on `main`, head `ab40a491` a few minutes later) holds the generic spec and the `_cloudflare`, `_evm` and `_svm` bindings; a PR search and a code search for `scheme_batch_settlement_stellar` returned 0 [P].
- The searches for items created after 2026-11-04 returned only #4210 and #4335 (both closed); the broader `is:pr batch-settlement stellar` search had 9 hits. Judged from titles, none is a Stellar binding [I].
- `one-way-channel` head is still `25dea1b`, no commit since 2026-11-04 [P]. `stellar-mpp-sdk` has three commits since then: signature verification rules (#97), closing channels with the latest commitment (#92) and an SDK bump (#102); judged from commit titles, none adds an x402 scheme [I].
- Repository searches: `batch-settlement stellar` returned 1, unrelated (`paul-motron/SwapIT`); `x402 stellar created:>2026-11-04` returned 21, none of whose name or description mentions batch, channel, voucher or session [I].
- From a 2026-11-27 pass, not re-read here [S]: batch-settlement binding drafts exist for XRPL (#2952, #4107), Cardano (#3580), Bitcoin (#3544), Concordium (#4456) and Hedera (#3466); the x402.org testnet facilitator advertised `batch-settlement` only on Base Sepolia.

Not re-checked since 2026-11-04: Renn and the other repositories listed above, npm packages, the facilitator table and `mpp-specs`.
