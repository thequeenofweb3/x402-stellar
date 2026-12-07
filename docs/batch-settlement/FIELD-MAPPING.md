# EVM and SVM `batch-settlement` fields mapped to Stellar

XBS-003 (brief ticket SLC-p090-02). Sources [P]: `scheme_batch_settlement_evm.md` (v1.1, 2026-10-06) and `scheme_batch_settlement_svm.md`, both read at x402 `main` `58e667ff` on 2026-11-04 via `gh api` contents. The Stellar column is the draft in `drafts/batch-settlement/scheme_batch_settlement_stellar.md`, implemented in `channel/contracts/channel` and `packages/scheme-batch-settlement/src/`. "N/A" means the field has no Stellar meaning, and the reason is given.

## 1. `PaymentRequirements`

| Field | EVM | SVM | Stellar draft |
|---|---|---|---|
| `scheme` | `batch-settlement` | same | same |
| `network` | CAIP-2 `eip155:<id>` | `solana:<genesis>` | `stellar:pubnet` / `stellar:testnet` (CAIP-2, as in `scheme_exact_stellar.md`) |
| `amount` | per-request ceiling, atomic | same | same (i128 range; decimal string) |
| `asset` | ERC-20 address | SPL/Token-2022 mint | SEP-41 token contract `C...` (a SAC for classic assets). Same scope as `exact` |
| `payTo` | `ChannelConfig.receiver` | sole distribution recipient | `ChannelConfig.receiver`, any `G...`/`C...` address |
| `maxTimeoutSeconds` | HTTP window | same; MUST be `<= withdrawDelay` | same rule. Also bounds the deposit auth entry: `ceil(maxTimeoutSeconds / 5)` ledgers, as in `exact` |
| `extra.receiverAuthorizer` | EOA/contract, EIP-712 claim+refund signer | ed25519 key bound by open-tx memo | **ed25519 key (`G...` strkey) inside `channelConfig`, hashed into `channelId`.** Signs claim batches and refunds. No memo binding needed, because the contract stores it |
| `extra.withdrawDelay` | seconds, 900..2592000 | seconds, same range, `>= maxTimeoutSeconds` | seconds, same range and rule. The contract measures it with ledger close time (`env.ledger().timestamp()`), not ledger count |
| `extra.assetTransferMethod` | `eip3009` / `permit2` | N/A (one method) | N/A. One method: `deposit(config, amount)` with the payer's Soroban auth entry |
| `extra.name`, `extra.version` | EIP-712 token domain | N/A | N/A. Domain separation comes from the network id and contract address in every signed message |
| `extra.minDeposit` | optional | optional | optional, same semantics (client hint; facilitator MUST NOT enforce) |
| `extra.voucherManager` | `server` / `facilitator` | N/A | optional, `server` only in this draft. Facilitator-managed mode is ticket XBS-013 |
| `extra.refundAuthorizer` | facilitator-managed only | N/A | N/A in this draft (the refund key is the `receiverAuthorizer` inside `channelConfig`) |
| `extra.feePayer` | N/A | sponsor, channel `payee`/`rent_payer` | N/A. The facilitator rebuilds the deposit transaction with its own source account, as `exact` does (`areFeesSponsored: true`). No rent role: channel state is a contract-data entry that the contract pays rent on through TTL extension, funded by the transaction fee |
| `extra.tokenProgram` | N/A | Token/Token-2022 | N/A (SEP-41 interface only) |
| `extra.channelContract` | N/A (canonical CREATE2 address `0x4020...0003`) | N/A (canonical program id, MUST NOT be negotiated) | **New field.** No canonical deployment exists yet. The 402 carries `channelContract`, and the client MUST check it against a local allowlist. Once a canonical deployment exists, it becomes a per-network SDK constant and the field becomes informational (open question Q1 in the draft) |
| `extra.areFeesSponsored` | N/A | N/A | as in `exact` (always `true`) |
| `extra.paymentFlow`, `recentBlockhash`, `recentSlot`, `memo`, `maxIdleSecs`, `transactionVersions`, `maxClaimChannels`, `maxSettleChannels`, `voucherSigner`, `operator` | N/A | SVM-specific | N/A, except `maxClaimChannels`, which may be added once the batch measurement is final (see `SPIKE-01.md` §3) |
| `extra.channelState`, `extra.voucherState` | corrective 402 only | same | same |

## 2. `ChannelConfig`

| Field | EVM | SVM | Stellar draft (contract field) |
|---|---|---|---|
| `payer` | `address` | `Channel.payer` | `payer: Address` (`G...` or `C...`; smart wallets authorize `deposit` through `__check_auth`) |
| `payerAuthorizer` | EOA, or 0 for EIP-1271 | `Channel.authorized_signer` (ed25519) | `payer_authorizer: BytesN<32>`, raw ed25519 key, wire form `G...` strkey. **There is no "0 means verify via payer" mode**: Soroban `require_auth` would bring back the expiration ceiling (§5) |
| `receiver` | `address` | distribution recipient | `receiver: Address` |
| `receiverAuthorizer` | `address` | off-program (memo-bound) | `receiver_authorizer: BytesN<32>` |
| `token` | `address` | `Channel.mint` | `token: Address` |
| `withdrawDelay` | `uint40` seconds | `Channel.grace_period` | `withdraw_delay: u64` seconds |
| `salt` | `bytes32` | decimal `u64` | `salt: BytesN<32>`, 64 hex chars |
| `openSlot` | N/A | PDA seed | N/A |
| `voucherSigner` | N/A | `client`/`server` | N/A (client mode only) |
| `channelId` | `EIP712Hash(ChannelConfig)` bound to chainId and contract | PDA | `sha256("x402-batch-settlement:stellar:channel:v1" ‖ networkId ‖ xdr(contract) ‖ xdr(payer) ‖ payerAuthorizer ‖ xdr(receiver) ‖ receiverAuthorizer ‖ xdr(token) ‖ u64be(withdrawDelay) ‖ salt)` |

## 3. Voucher

| Field | EVM | SVM | Stellar draft |
|---|---|---|---|
| `channelId` | `bytes32` | PDA base58 | 64 hex chars |
| `maxClaimableAmount` | `uint128` | `u64` (`cumulative_amount`) | `i128` (SEP-41 amount type), must be `>= 0` |
| `expiresAt` | none ("Vouchers carry no expiry field") | present, MUST be `0` | **none**. No field and no ledger number anywhere in the signed bytes |
| signed bytes | EIP-712 `Voucher` typed data | `0x56 0x01 ‖ channelId ‖ u64le ‖ i64le` (50 B) | `"x402-batch-settlement:stellar:voucher:v1" ‖ networkId ‖ xdr(contract) ‖ channelId ‖ i128be` (160 B with a contract address) |
| `signature` | 65 B ECDSA, or EIP-1271 | base58 ed25519 | 128 hex chars, ed25519, verified on chain with `env.crypto().ed25519_verify` |

## 4. Payload variants

| `payload.type` | EVM | SVM | Stellar draft |
|---|---|---|---|
| `deposit` | `channelConfig`, `voucher`, `deposit{amount, authorization{erc3009/permit2}}` | `channelConfig`, `voucher`, `deposit{amount, transaction}` | `channelConfig`, `voucher`, `deposit{amount, transaction}`: base64 envelope with one `invokeHostFunction` calling `deposit(config, amount)` on `channelContract`, carrying exactly one address-credential auth entry for `payer`. Its authorized tree is `deposit → token.transfer(payer, contract, amount)`, and `signatureExpirationLedger <= latest + ceil(maxTimeoutSeconds/5)` |
| `voucher` | same | same | same |
| `refund` | zero-charge voucher plus optional `amount` | zero-charge voucher, no `amount` (closes the channel) | zero-charge voucher plus optional `amount` (EVM semantics: partial refunds allowed, channel stays usable) |
| `authorization` | N/A | server-mode bearer proof | N/A |
| server-authored `claim` | `claims[{voucher{channel,maxClaimableAmount}, signature, totalClaimed}]`, `claimAuthorizerSignature` | `claims[]` | `claims[{voucher, totalClaimed}]`, `claimAuthorizerSignature` (ed25519 by `receiverAuthorizer` over `"...:claim:v1" ‖ networkId ‖ xdr(contract) ‖ (channelId ‖ i128be(totalClaimed))*`) |
| server-authored `settle` | sweep claimed funds to `receiver` | `distribute` | **N/A, merged into `claim`**: the contract pays each `(receiver, token)` pair once per claim call. No claimed-but-unsettled state |
| server-authored `refund` | `refundNonce`, `claims`, `refundAuthorizerSignature`, `claimAuthorizerSignature` | `CloseAuthorization` | `amount`, `refundNonce`, `refundAuthorizerSignature` over `"...:refund:v1" ‖ networkId ‖ xdr(contract) ‖ channelId ‖ u64be(nonce) ‖ i128be(amount)`, plus optional `claim{totalClaimed, claimAuthorizerSignature}` |
| `finalizeWithdraw` | payer calls `finalizeWithdraw` | `withdraw_payer` / sealed `distribute` | permissionless `finalize_withdraw(channelId)`, offered as a facilitator crank |

## 5. Channel state and lifecycle

| Concept | EVM | SVM | Stellar draft |
|---|---|---|---|
| `balance` | deposits − withdrawals − refunds | `Channel.deposit` | same as EVM (`Channel.balance`, includes claimed amounts) |
| `totalClaimed` | claimed (not yet swept) | `Channel.settled` | `Channel.total_claimed` (already paid out) |
| `withdrawRequestedAt` | unix seconds | `closure_started_at` | unix seconds from ledger close time, 0 if none |
| `refundNonce` | `uint256` | N/A | `u64` |
| `chargedCumulativeAmount` | off-chain, voucher manager | same | same |
| open | implicit on first deposit | `open` | implicit on first `deposit` |
| top-up | deposit | `top_up` | `deposit` again (same config) |
| timed withdrawal | `initiateWithdraw(amount)` / `finalizeWithdraw` | `request_close` + grace | `initiate_withdraw` (payer auth, no amount: full) / `finalize_withdraw` (permissionless). Claims stay possible during the delay |
| cooperative refund | `refund` / `refundWithSignature` | `settle_and_seal` | `refund(channelId, amount, nonce, sig)`, relayable |
| replay protection | cumulative + refund nonce + distinct type hashes | cumulative watermark + distinct domains | cumulative watermark (rows at or below `total_claimed` are no-ops), refund nonce, four distinct domain tags, network id + contract address in every message |
| voucher expiry | escrow depletion | `expiresAt = 0`, grace period | escrow depletion: after `finalize_withdraw`, `balance == total_claimed`, so any newer voucher is above balance |
| storage expiry | N/A | rent | channel entry is persistent contract data with TTL extended to `max_ttl` on every write. If it lapses, the entry is archived, not deleted, and is restored on the next touch (Protocol 23+). Vouchers stay valid because they carry no ledger number |

## 6. Errors

`invalid_batch_settlement_evm_*` and `invalid_batch_settlement_svm_*` map to `invalid_batch_settlement_stellar_*` with the same suffix where the check exists (`channel_id_mismatch`, `receiver_mismatch`, `token_mismatch`, `receiver_authorizer_mismatch`, `withdraw_delay_mismatch`, `withdraw_delay_out_of_range`, `voucher_signature`, `channel_not_found`, `channel_state_read_failed`, `cumulative_exceeds_balance`, `cumulative_below_claimed`, `cumulative_amount_mismatch`, `refund_amount_invalid`, `refund_authorizer_signature`, `channel_busy`). Stellar-only codes: `channel_contract_mismatch`, `deposit_transaction`, `deposit_auth_expiration`, `deposit_simulation_failed`, `claim_authorizer_signature`, `refund_nonce_mismatch`. EVM-only codes for ERC-3009, Permit2 and EIP-2612 are N/A. The full list is in `packages/scheme-batch-settlement/src/types.ts` (`E`).
