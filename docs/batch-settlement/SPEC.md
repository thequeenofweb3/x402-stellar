# SPEC: x402-batch-settlement (Stellar binding, reference implementation)

Normative for this project. The wire protocol is in `drafts/batch-settlement/scheme_batch_settlement_stellar.md` (draft-0). This file pins the interfaces of the code that implements it. A change to any byte layout below is a SPEC change: update the draft, the Rust tests, regenerate `fixtures/batch-settlement/vectors/encoding.json` (`UPDATE_VECTORS=1 cargo test`), and re-run the e2e.

## 1. Byte layouts (shared by Rust and TypeScript)

| Name | Bytes |
|---|---|
| `channelId` | `sha256("x402-batch-settlement:stellar:channel:v1" ‖ networkId ‖ xdr(contract) ‖ xdr(payer) ‖ payerAuthorizer ‖ xdr(receiver) ‖ receiverAuthorizer ‖ xdr(token) ‖ u64be(withdrawDelay) ‖ salt)` |
| voucher | `"x402-batch-settlement:stellar:voucher:v1" ‖ networkId ‖ xdr(contract) ‖ channelId ‖ i128be(maxClaimableAmount)` |
| claim | `"x402-batch-settlement:stellar:claim:v1" ‖ networkId ‖ xdr(contract) ‖ (channelId ‖ i128be(totalClaimed))*` |
| refund | `"x402-batch-settlement:stellar:refund:v1" ‖ networkId ‖ xdr(contract) ‖ channelId ‖ u64be(nonce) ‖ i128be(amount)` |

`networkId = sha256(passphrase)`. `xdr(a)` is the XDR of `ScVal::Address(a)`. All signatures are ed25519 over the raw bytes.

## 2. Contract `sik-x402-batch-settlement-channel` (soroban-sdk =25.3.2)

| Function | Auth | Behaviour |
|---|---|---|
| `__constructor(min_withdraw_delay: u64, max_withdraw_delay: u64)` | deployer | `0 < min <= max`, else `InvalidBounds` |
| `withdraw_delay_bounds() -> (u64, u64)` | none | |
| `channel_id(config) -> BytesN<32>` | none | §1 |
| `channel(channel_id) -> Option<Channel>` | none | |
| `voucher_message`, `refund_message`, `claim_message` | none | §1, for client cross-checks |
| `deposit(config, amount: i128) -> BytesN<32>` | `payer` | opens or tops up; `amount > 0`; delay within bounds |
| `claim(claims: Vec<VoucherClaim>, authorizer_signature: BytesN<64>) -> i128` | ed25519 `receiver_authorizer` over the claim message | rows share one authorizer (`AuthorizerMismatch`); stale rows are no-ops; `total_claimed <= max_claimable_amount` (`ClaimExceedsVoucher`) and `<= balance` (`CumulativeExceedsBalance`); voucher signature checked; one transfer per `(receiver, token)` |
| `refund(channel_id, amount, nonce: u64, signature) -> i128` | ed25519 `receiver_authorizer` over the refund message | `nonce == refund_nonce` (`RefundNonceMismatch`); nonce incremented; pays `min(amount, balance − total_claimed)` |
| `initiate_withdraw(channel_id) -> u64` | `payer` | records ledger timestamp; `WithdrawAlreadyRequested` if pending |
| `finalize_withdraw(channel_id) -> i128` | none | after `withdraw_delay` seconds; pays `balance − total_claimed`; sets `balance = total_claimed` |

Errors (`#[contracterror]`): 1 ChannelNotFound, 2 NonPositiveAmount, 3 WithdrawDelayOutOfRange, 4 CumulativeExceedsBalance, 5 RefundNonceMismatch, 6 WithdrawNotRequested, 7 WithdrawDelayNotElapsed, 8 WithdrawAlreadyRequested, 9 InvalidBounds, 10 EmptyClaims, 11 ClaimExceedsVoucher, 12 AuthorizerMismatch. A bad ed25519 signature traps the host (`ed25519_verify` panics).

Events (topics `["x402bs", <name>, channel_id]`): `deposited{amount, balance}`, `claimed{delta, total_claimed}`, `refunded{amount, nonce}`, `withdraw_requested{requested_at}`, `withdrawn{amount}`.

## 3. TypeScript package `@sik/x402-batch-settlement` (private)

| Module | Exports |
|---|---|
| `packages/scheme-batch-settlement/src/encoding.ts` | `channelId`, `voucherMessage`, `claimMessage`, `refundMessage`, `configScVal`, `claimRowScVal`, `i128be`, `u64be`, `signHex`, `verifyHex`, `networkIdFromPassphrase`, types `ChannelConfig`, `Domain`, `OnchainChannel` |
| `packages/scheme-batch-settlement/src/types.ts` | x402 v2 wire types, `E` (error codes), `SCHEME`, delay bounds |
| `packages/scheme-batch-settlement/src/client.ts` | `BatchSettlementClient` (`buildDeposit`, `buildVoucher`, `buildRefund`, `applyResponse`, `applyCorrective`), `makeConfig`, `signVoucher`, `depositAuthEntry`, `depositHostFunction` |
| `packages/scheme-batch-settlement/src/facilitator.ts` | `StellarBatchSettlementFacilitator` (`verify`, `settle`, `supported`, `checkDepositTransaction`), `Chain` interface, `scI128` |
| `packages/scheme-batch-settlement/src/server.ts` | `VoucherManager` (`precheck`, `commit`, `abort`, `claimPayload`, `markClaimed`, `charged`) |
| `packages/scheme-batch-settlement/src/chain.ts` | `RpcChain` (testnet `Chain`) |
| `packages/scheme-batch-settlement/src/rpc.ts` | testnet helpers; `sendAndWait` refuses any passphrase other than testnet |
| `packages/scheme-batch-settlement/src/http.ts` | `HEADER` (`PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE`, `PAYMENT-RESPONSE`), `encodeHeader`/`decodeHeader` (base64 JSON), `PaymentRequired`, `FacilitatorApi`, `facilitatorHandler` (POST `/verify`, `/settle` with body `{x402Version: 2, paymentPayload, paymentRequirements}`; GET `/supported` → `{kinds: [...]}`), `HttpFacilitatorClient`, `readJson`, `sendJson` |
| `packages/scheme-batch-settlement/src/paid-api.ts` | `PaidApi` (`handle`: GET `/api/primes?count=N` 1..100, priced `pricePerItem × N` capped at `requirements.amount`; POST `/api/refund` with a `refund` payload; `claimBatch`; `price`; `onEvent`), `firstPrimes`, type `ApiEvent` |
| `packages/scheme-batch-settlement/src/agent.ts` | `PayingAgent` (`call(url)`: answers a 402 with a deposit on the first call or after a refund, a voucher otherwise; adopts a corrective 402 only via `applyCorrective`; tops up on `cumulative_exceeds_balance`/`channel_not_found`; at most three paid attempts. `refund(url, req, amount?)`; `configFor`, `channelIdFor`), types `Exchange`, `CallResult` |

## 4. Paid API behaviour (resource server, self-managed vouchers)

1. No `PAYMENT-SIGNATURE`: `402`, `PAYMENT-REQUIRED` = `{x402Version: 2, resource, accepts: [requirements]}` (same JSON in the body).
2. Undecodable header or wrong payload type: `402` with `error` = `invalid_batch_settlement_stellar_payload` / `_payload_type`.
3. Facilitator `/verify` invalid: `402` with `error` = `invalidReason`.
4. `VoucherManager.precheck` mismatch: `402` with `error` = `invalid_batch_settlement_stellar_cumulative_amount_mismatch` and `accepts[0].extra.channelState` / `voucherState` (corrective). Busy channel: `402` with `..._channel_busy`.
5. Deposit: facilitator `/settle` first; failure releases the lock and answers `402`.
6. Handler runs; `commit(actual)`; `200` with `PAYMENT-RESPONSE` = the `SettleResponse` (`transaction` = deposit hash or `""`, `extra.chargedAmount`, `extra.channelState.chargedCumulativeAmount`).
7. Refund: precheck (`maxClaimableAmount` must equal the server watermark), claim what was earned if above on-chain `totalClaimed` (same settle), refund `amount` (default all unclaimed escrow) signed by the receiver authorizer; `200` with `PAYMENT-RESPONSE`.
8. `claimBatch`: one `claim` settle covering every channel with `charged > totalClaimed`, rows at the actual charge.

The demo process (`packages/scheme-batch-settlement/scripts/demo-lib.ts`) adds `/demo/state` (GET) and `/demo/call|claim|refund|refresh` (POST) for the web app, binds `127.0.0.1` only, and allows CORS only from `http://localhost:*` and `http://127.0.0.1:*`.

The mechanism is not yet wired into `@x402/core`'s `SchemeNetworkClient/Server/Facilitator` interfaces (XBS-011). The HTTP layer uses the v2 header names but has not been run against `@x402/core`'s own transport.
