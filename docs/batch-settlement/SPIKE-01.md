# Spike 01: #3341's host-limit claim, checked on testnet

XBS-002 (brief ticket SLC-p090-01). Run 2026-11-04 against `https://soroban-testnet.stellar.org`, protocol 30. Scripts: `packages/scheme-batch-settlement/scripts/spike.ts`, `packages/scheme-batch-settlement/scripts/e2e.ts`. Fixtures: `fixtures/batch-settlement/testnet/spike-auth-expiry.json`, `fixtures/batch-settlement/testnet/e2e-run.json`. All numbers below are [P: measured] unless tagged otherwise.

## 1. Maximum `signatureExpirationLedger` for an address-credential auth entry

Method: a native-XLM SAC `transfer(payer, source, 1)` with the payer in address credentials (the transaction source is a different account). The auth entry was taken from a `record` simulation, signed with `authorizeEntry` at `latestLedger + max_entry_ttl + δ`, and simulated again in `enforce` mode.

| Network setting | Value |
|---|---|
| `max_entry_ttl` (`CONFIG_SETTING_STATE_ARCHIVAL`) | **3,110,400** ledgers |
| `min_persistent_ttl` / `min_temporary_ttl` | 120,960 / 720 |
| `tx_max_instructions` | 400,000,000 |
| `tx_max_disk_read_entries` / `tx_max_write_ledger_entries` | 200 / 200 |
| latest ledger at start | 5,545,696 |

| `simLatestLedger` | `signatureExpirationLedger` | offset | Result |
|---|---|---|---|
| 5,545,700 | 8,656,096 | 3,110,396 | accepted |
| 5,545,701 | 8,656,098 | 3,110,397 | accepted |
| 5,545,702 | 8,656,100 | 3,110,398 | accepted |
| 5,545,703 | 8,656,102 | 3,110,399 | accepted |
| 5,545,704 | 8,656,104 | 3,110,400 | `Error(Auth, InvalidInput)` "signature expiration is too late", diagnostic data `[payer, 8656103, 8656104]` |
| 5,545,705 | 8,656,106 | 3,110,401 | rejected (limit 8,656,104) |
| 5,545,706 | 8,656,205 | 3,110,499 | rejected (limit 8,656,105) |

So the limit is `ledgerSeq + max_entry_ttl − 1`, with `ledgerSeq = simLatestLedger` here. This matches #3341's reading of `rs-soroban-env` (`max_live_until_ledger_checked`). **The largest useful window is 3,110,399 ledgers, about 180 days at 5 s per ledger** [E: 5 s is the target close time, not measured here].

On chain:

| Submission | Expiration | Signed at | Landed | Ahead of landing ledger | Result |
|---|---|---|---|---|---|
| At the largest accepted offset | 8,656,106 | 5,545,707 | 5,545,709 | 3,110,397 | `SUCCESS`, tx `4fb7e2fff71569e3e7b9f7105c299d89b0690a9cc98d821fc21fe755b7c6ab24` |
| Past the ceiling (resources taken from a valid simulation of the same nonce) | 8,656,130 | 5,545,710 | 5,545,713 | 3,110,417 | `FAILED`, `invokeHostFunctionResult` code −2 (`TRAPPED`), fee charged 8,622 stroops, tx `8454b2cf3c606eb2ba289c1d3d6427245eeb9dc39a04562eeedb16a4804541b0` |

**Verdict: #3341's claim is reproduced.** The window is a network setting (`max_entry_ttl`) that a validator vote can change. Mainnet was not read (XBS-009).

Why the cap exists [I: from the reading in #3341, not re-read here]: the host stores the consumed nonce as a temporary entry that must live until the signature expires, so expiration cannot exceed the longest TTL an entry may have.

## 2. Can a cumulative voucher be an ed25519 commitment verified by the contract?

Yes. `channel/contracts/channel` verifies `env.crypto().ed25519_verify(payer_authorizer, voucher_message, sig)`, where the message is `domain ‖ networkId ‖ xdr(contract) ‖ channelId ‖ i128be(maxClaimableAmount)` with no ledger field.

- Unit test `voucher_has_no_ledger_expiry`: a voucher signed at ledger 1,000 is claimed after the ledger moves forward 2,900,000 (and the timestamp 14.5M s). The channel entry's TTL had been extended to `max_ttl` at deposit, so it was still live.
- Testnet (`packages/scheme-batch-settlement/scripts/e2e.ts`, 2026-11-04 17:10-17:23 UTC, contract `CCRRZ7A3FMSJX46HDHWIKP6IIBLCXSXNFQZNVC3HHNMZRHG3JROEDP5E`, wasm sha256 `a49bb422…8537`): the deployed contract's `channel_id` and `voucher_message` matched the TS encoder byte for byte. One `claim` over two channels redeemed vouchers by `ed25519_verify` and paid the actual charges of 5,350,000 stroops against signed ceilings of 6,100,000 (tx `7bb7406413459604a304e071eedd7a1caff5ba1c302babd82b1b65657befc324`). Replaying the same batch paid 0 (tx `b8f6818f…3f4d`). A cooperative refund returned 28,300,000 (nonce 0 → 1, tx `7fad1ee9…9728`). `finalize_withdraw` was refused before the 120 s delay; a claim inside the delay paid 600,000 (tx `bcdb674a…ccdf8`). After the delay, finalize returned 45,750,000 (tx `f2a9d74d…f4ee`), and a newer voucher's claim was then refused (escrow drained). On testnet the voucher-to-claim gap was minutes, not months; the long gap is covered only by the unit test.

Persistent entries have the same 180-day TTL ceiling, but an archived persistent entry can be restored, while an expired auth entry cannot be fixed. A channel left idle past its TTL needs a restore when it is next claimed. Vouchers signed before archival stay valid. The restore itself was not tested (XBS-016).

## 3. Costs (simulation, testnet)

Submitted calls (simulation-derived resources; `fixtures/batch-settlement/testnet/e2e-run.json` `submittedCosts`):

| Call | Instructions | Write bytes | RW entries | Min resource fee (stroops) |
|---|---|---|---|---|
| first `deposit` (also extends instance TTL to `max_ttl`) | 2,008,934 | 1,160 | 4 | **303,509,316** |
| later `deposit` opening a new channel | 2,030,719 | 1,160 | 4 | 2,079,421 |
| `claim`, 2 rows | 4,062,105 | 1,800 | 4 | 17,971 |
| `claim` replay (no-op) | 1,975,099 | 0 | 0 | 8,585 |
| `refund` | 1,832,319 | 1,084 | 3 | 13,865 |
| `claim`, 1 row | 2,858,607 | 1,084 | 3 | 14,646 |
| `finalize_withdraw` | 1,021,108 | 1,084 | 3 | 13,354 |

Claim batch scaling (simulated, 6 channels with a shared receiver authorizer):

| Rows | Instructions | Write bytes | RW entries | Min resource fee |
|---|---|---|---|---|
| 1 | 2,858,607 | 1,084 | 3 | 14,646 |
| 2 | 4,060,375 | 1,800 | 4 | 17,971 |
| 3 | 5,271,860 | 2,516 | 5 | 21,297 |
| 4 | 6,487,139 | 3,232 | 6 | 24,627 |
| 5 | 7,698,972 | 3,948 | 7 | 27,953 |
| 6 | 8,925,121 | 4,664 | 8 | 31,285 |

Each extra row adds about 1.21M instructions, 716 write bytes, 1 read-write entry and 3,330 stroops of resource fee. Against the testnet per-transaction limits (400M instructions, 200 write entries, 132,096 write bytes), write bytes run out first, at about **183 rows** per claim [E: linear extrapolation from 6 measured points; transaction size limit and event size not checked].

**Finding: rent dominates.** Extending TTL to `max_ttl` on every write is what makes the first deposit cost about 30 XLM (instance and code rent for 180 days) and every new channel about 0.2 XLM. Draft-0 keeps that choice for simplicity, but a production binding should extend by a smaller, configurable amount and rely on restore (Protocol 23+) for idle channels (XBS-017).

**Finding: deposit auth window.** An e2e run with `maxTimeoutSeconds = 30` (6 ledgers) failed on chain with `"signature has expired"` (tx `87889ea84791905c85761b307021753ef9f7a5d129540114b38ee5b1fdf1bf21`, ledger 5,557,699): connection retries on a flaky link delayed submission past 6 ledgers. The run passed with 120 s (24 ledgers). This is the same exposure upstream #3168 reports for `exact`.
