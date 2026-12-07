# Architecture

## Pieces

```text
client (BatchSettlementClient)          resource server (VoucherManager)          facilitator (StellarBatchSettlementFacilitator)
  signs vouchers (ed25519)  ──voucher──▶  precheck cumulative, lock channel  ──/verify──▶  stateless checks + channel(id) read
  signs deposit auth entry                 run handler, commit actual charge                 deposit: rebuild tx, simulate(enforce), submit
                                           claimPayload(): rows + RA signature ──/settle──▶  claim / refund / finalizeWithdraw
                                                                                                │ Chain (RpcChain on testnet)
                                                                                                ▼
                                                            Soroban contract sik-x402-batch-settlement-channel
                                                            one instance, many channels keyed by channelId
```

## Decisions

| # | Decision | Why |
|---|---|---|
| D1 | Vouchers are ed25519 messages checked with `env.crypto().ed25519_verify`, not auth entries | Auth entries cannot be signed more than `max_entry_ttl − 1` ledgers ahead (measured: 3,110,399 on testnet, protocol 30). Same choice as the SVM binding and one-way-channel |
| D2 | One contract instance holds many channels | Lets one `claim` call redeem many channels and pay each receiver once. one-way-channel uses one contract per channel, so it cannot batch across channels without a router |
| D3 | `claim` rows carry `total_claimed <= max_claimable_amount` and need a `receiver_authorizer` batch signature | Dynamic pricing (EVM semantics). Without receiver-side consent, anyone could claim the full ceiling |
| D4 | No separate `settle`; claim pays out immediately | On Stellar a SEP-41 transfer per receiver is cheap enough, and keeping no claimed-but-unsettled state removes a whole state class |
| D5 | `withdraw_delay` in seconds of ledger close time | Matches the x402 `withdrawDelay` wire field exactly; no conversion from seconds to ledgers |
| D6 | Channel state is persistent storage; TTL extended to `max_ttl` on each write | Archived entries can be restored, so a long-idle channel is not lost. Vouchers carry no ledger number |
| D7 | Facilitator rebuilds the deposit transaction with its own source (as `exact` does) | Fee sponsorship. The client signs only a short-lived auth entry. The auth tree is built without simulation, so the client needs only the latest ledger |
| D8 | Chain access behind a `Chain` interface | The unit tests run offline with a fake; `RpcChain` is the testnet implementation |
| D9 | `extra.channelContract` plus a client allowlist | No canonical deployment exists (open question Q1) |

## Data flow for one paid request (self-managed)

1. Client: `buildVoucher` signs `charged + amount`.
2. Server: `/verify` (or a local check), then `VoucherManager.precheck` (equality with the watermark, per-channel lock). On mismatch it returns a corrective 402.
3. Handler runs. `commit(actual)` advances the watermark and returns the PAYMENT-RESPONSE.
4. Client: `applyResponse` advances its own watermark only if the response is consistent.
5. Later: `claimPayload` gives the rows (`totalClaimed = charged`) plus one receiver-authorizer signature, and `/settle {type: claim}` sends one transaction.

## HTTP layer and demo (2026-11-08)

```text
agent (PayingAgent) ──GET /api/primes──▶ paid API (PaidApi) ──POST /facilitator/verify|settle──▶ facilitator (facilitatorHandler)
        ◀──402 PAYMENT-REQUIRED──                                                                        │ RpcChain (testnet)
        ──GET + PAYMENT-SIGNATURE──▶   precheck, handler, commit                                         ▼
        ◀──200 PAYMENT-RESPONSE──      claimBatch() / refund ──────────────────────────────────▶ channel contract
```

| # | Decision | Why |
|---|---|---|
| D10 | The paid API talks to the facilitator over HTTP even in the one-process demo | Keeps the three x402 roles separable; a hosted facilitator is a URL change |
| D11 | The metered route returns primes and charges per prime, capped at the ceiling | Deterministic work with a visible size, so dynamic pricing is easy to see; no external data to fake |
| D12 | Demo keys live in `.cache/batch-settlement/demo-keys.json` (gitignored, mode 600) and the demo reuses the recorded 2026-11-04 deployment when it is still readable | No key in the repo; avoids the 30 XLM first-deposit rent of a fresh contract on every run |
| D13 | The web app reads the local demo process, never a mock; without it the live tab says the process is not running | Mock data presented as live is ruled out by the kit's design rules |

## Not in this version

Facilitator-managed vouchers, smart-wallet voucher signers (secp256r1), persistence for the voucher manager (XBS-026), `@x402/core` wiring, a combined `claim_and_refund`, a mainnet deployment (gate G-VALUE).
