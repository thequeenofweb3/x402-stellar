# Scheme: `batch-settlement` on `Stellar`

> **DRAFT, not submitted.** Written for x402-foundation/x402#3341 by the Stellar Institutional Kit (`projects/x402-batch-settlement`). It follows the structure of `scheme_batch_settlement_evm.md` (v1.1) and borrows the SVM binding's ed25519 voucher choices. The reference contract and TypeScript are DEMO-ONLY, unaudited, and testnet only.

## Versions supported

- ❌ `v1`
- ✅ `v2`

## Supported Networks

CAIP-2, as in [`scheme_exact_stellar.md`](../exact/scheme_exact_stellar.md): `stellar:pubnet`, `stellar:testnet`.

## Summary

`batch-settlement` on Stellar is a **capital-backed** binding built on unidirectional payment channels held by a Soroban channel contract. The client deposits a SEP-41 token into a channel once. It then signs one off-chain **cumulative voucher** per request with a raw ed25519 key. The server checks each voucher with a local signature check. Later it claims the latest voucher of many channels in **one** contract call, which pays each `(receiver, token)` pair with a single token transfer.

Vouchers are **not** Soroban authorization entries. They are ed25519 signatures over a fixed byte layout, checked inside the contract with `env.crypto().ed25519_verify`, and they carry no expiry. This is the answer to #3341: an address-credential auth entry cannot be signed for more than `max_entry_ttl − 1` ledgers ahead. That limit was measured on testnet (Protocol 30, 2026-11-04): `max_entry_ttl = 3,110,400` ledgers, about 180 days at 5 s per ledger (see [Why vouchers are not auth entries](#why-vouchers-are-not-auth-entries)). As in the EVM and SVM bindings, the channel's own state bounds redemption: a payer-started withdrawal with a fixed delay, or a cooperative refund signed by the receiver side.

Dynamic pricing works as in EVM: the client signs a cumulative **ceiling**, and the server claims its **actual** cumulative charge, which is at most the ceiling.

Only self-managed voucher handling (`voucherManager: "server"`) is specified here. Facilitator-managed mode is future work.

---

## Channel Lifecycle

### Channel identity

```text
ChannelConfig {
  payer:              Address    // G... or C...; funds the channel, receives refunds/withdrawals
  payerAuthorizer:    BytesN<32> // raw ed25519 key that signs vouchers (wire: G... strkey)
  receiver:           Address    // payTo
  receiverAuthorizer: BytesN<32> // raw ed25519 key that signs claim batches and refunds (wire: G... strkey)
  token:              Address    // SEP-41 token contract (asset)
  withdrawDelay:      u64        // seconds, 900..2592000
  salt:               BytesN<32> // separates channels with equal parameters
}

channelId = sha256(
  "x402-batch-settlement:stellar:channel:v1"
  || networkId[32]                  // sha256(network passphrase)
  || xdr(ScVal::Address(channelContract))
  || xdr(ScVal::Address(payer)) || payerAuthorizer[32]
  || xdr(ScVal::Address(receiver)) || receiverAuthorizer[32]
  || xdr(ScVal::Address(token))
  || u64be(withdrawDelay) || salt[32] )
```

Addresses are written as the XDR of `ScVal::Address`, which is self-delimiting, so account and contract addresses cannot collide. The network id and contract address make the same config produce different ids on different networks and deployments.

### Open and top up

A channel is created by its first `deposit(config, amount)` and topped up by later calls with the same config. `deposit` requires `payer.require_auth()`. The payer signs one ordinary, **short-lived** address-credential auth entry, valid for `ceil(maxTimeoutSeconds / 5)` ledgers, exactly as in `exact`. The facilitator rebuilds the transaction with its own source account and pays the fee. Smart-wallet payers (`C...`) authorize through `__check_auth` like any other Soroban call.

### Requests and vouchers

The contract stores, per channel: `balance` (deposits minus refunds and withdrawals; includes amounts already claimed), `totalClaimed` (cumulative amount paid to the receiver), `withdrawRequestedAt` (unix seconds, `0` if none) and `refundNonce`.

For each request, the client signs `maxClaimableAmount = chargedCumulativeAmount + PaymentRequirements.amount`. Older vouchers are superseded by newer, higher ones.

### Claim

`claim(claims, authorizerSignature)` takes rows `{channelId, maxClaimableAmount, signature, totalClaimed}`. Every row's channel must share one `receiverAuthorizer`, whose ed25519 signature over the claim message authorizes the whole batch, so any account can relay it. For each row the contract:

1. skips the row if `totalClaimed <= channel.totalClaimed` (stale or replayed);
2. requires `totalClaimed <= maxClaimableAmount` and `totalClaimed <= balance`;
3. verifies the payer's voucher signature for `maxClaimableAmount` against the stored `payerAuthorizer`;
4. sets `channel.totalClaimed = totalClaimed`.

It then pays each `(receiver, token)` pair once. There is no separate `settle`: claimed funds leave the contract in the same call.

### Refund and withdrawal

- **Cooperative refund:** `refund(channelId, amount, nonce, signature)`, where `signature` is the `receiverAuthorizer`'s ed25519 signature over the refund message. It can be relayed. `nonce` must equal `refundNonce`, which is incremented **before** the amount is capped, so a refund that moves nothing still uses up its nonce. The refund pays `min(amount, balance − totalClaimed)` to `payer`. Partial refunds leave the channel usable.
- **Timed withdrawal (escape hatch):** the payer calls `initiate_withdraw(channelId)` (`payer.require_auth()`), which records the ledger close time. The server can still claim during the delay. Once `withdrawDelay` seconds of ledger time have passed, anyone may call `finalize_withdraw(channelId)`. It pays `balance − totalClaimed` to `payer` and sets `balance = totalClaimed`, after which any newer voucher is above balance and cannot be claimed.

### Storage lifetime

Channel state is one persistent contract-data entry. Every write extends its TTL to `max_ttl`. If a channel goes untouched for longer than that, the entry is **archived, not deleted**, and is restored the next time a transaction touches it (Protocol 23+), at a fee. Vouchers stay valid across archival because they contain no ledger number. This is the difference from auth entries: their nonce is a temporary entry, which is why their expiration is capped (next section).

---

## Why vouchers are not auth entries

An address-credential `SorobanAuthorizationEntry` carries `signatureExpirationLedger`. The host rejects the entry if that value is greater than `ledgerSeq + max_entry_ttl − 1`, with `Error(Auth, InvalidInput)` and the diagnostic `"signature expiration is too late"`. Measured on `stellar:testnet`, protocol 30, 2026-11-04 (script `packages/scheme-batch-settlement/scripts/spike.ts`, fixture `fixtures/batch-settlement/testnet/spike-auth-expiry.json`, both in this repository):

| Check | Result |
|---|---|
| `max_entry_ttl` (CONFIG_SETTING_STATE_ARCHIVAL) | 3,110,400 ledgers (180 days at 5 s) |
| Simulation, `expiration − simLatestLedger` ∈ {3110396 … 3110399} | accepted |
| Simulation, offset 3110400, 3110401, 3110499 | rejected: `signature expiration is too late`; the diagnostic shows the limit as `simLatestLedger + 3110399` |
| Real submission, expiration 8,656,106, landed in ledger 5,545,709 | `SUCCESS` (tx `4fb7e2ff…ab24`) |
| Real submission, expiration 8,656,130, landed in ledger 5,545,713 (3,110,417 ahead) | `FAILED`, `INVOKE_HOST_FUNCTION_TRAPPED` (tx `8454b2cf…41b0`) |

So a voucher built as an auth entry (for example with `require_auth_for_args`, as `upto` does) could not be signed for more than about 180 days ahead on testnet today. The limit comes from a network setting that governance can change. This draft makes vouchers ed25519 messages verified by the contract, so the limit does not apply. The same reasoning appears in #3341, in `stellar-experimental/one-way-channel`, and in Renn's pooled-vault design.

---

## 402 Response (PaymentRequirements)

```jsonc
{
  "scheme": "batch-settlement",
  "network": "stellar:testnet",
  "amount": "1000000",
  "asset": "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  "payTo": "GSERVERRECEIVER...",
  "maxTimeoutSeconds": 60,
  "extra": {
    "channelContract": "CCHANNELCONTRACT...",
    "receiverAuthorizer": "GRECEIVERAUTHORIZERKEY...",
    "withdrawDelay": 3600,
    "areFeesSponsored": true,
    "minDeposit": "50000000"
  }
}
```

| Field | Type | Required | Description |
|---|---|---|---|
| `extra.channelContract` | string | yes | Channel contract `C...`. Clients MUST refuse a contract that is not in a local allowlist. See open question Q1 |
| `extra.receiverAuthorizer` | string | yes | `G...` strkey of the ed25519 key that will sign claim batches and refunds. The server chooses it; it is hashed into `channelId` |
| `extra.withdrawDelay` | number | yes | Seconds, `900..2592000`, and `>= maxTimeoutSeconds` |
| `extra.areFeesSponsored` | boolean | no | As in `exact`; always `true` in this draft |
| `extra.minDeposit` | string | no | Same rules as EVM: a client hint; the facilitator MUST NOT enforce it |
| `extra.channelState`, `extra.voucherState` | object | corrective only | As in EVM |

The client maps `payTo → receiver`, `asset → token`, `extra.receiverAuthorizer → receiverAuthorizer`, `extra.withdrawDelay → withdrawDelay`, and fills in `payer`, `payerAuthorizer` and `salt`.

## Signed messages

All integers are big-endian. `contract` is `xdr(ScVal::Address(channelContract))`. All four domain tags are different, so a signature for one kind of message cannot be replayed as another, even when one key signs several kinds.

```text
voucher = "x402-batch-settlement:stellar:voucher:v1" || networkId[32] || contract || channelId[32] || i128be(maxClaimableAmount)
claim   = "x402-batch-settlement:stellar:claim:v1"   || networkId[32] || contract || (channelId[32] || i128be(totalClaimed))*   // rows in call order
refund  = "x402-batch-settlement:stellar:refund:v1"  || networkId[32] || contract || channelId[32] || u64be(nonce) || i128be(amount)
```

Signatures are plain ed25519 over these bytes (no pre-hash), 64 bytes, hex on the wire. A Stellar transaction signature covers a 32-byte hash. These messages are at least 112 bytes long and start with an ASCII tag, so an account key reused as `payerAuthorizer` cannot be tricked into signing a transaction. A dedicated session key is still RECOMMENDED.

## Client: Payment Construction

### Deposit Payload

```jsonc
{
  "x402Version": 2,
  "accepted": { "...": "..." },
  "payload": {
    "type": "deposit",
    "channelConfig": {
      "payer": "GCLIENT...",
      "payerAuthorizer": "GVOUCHERKEY...",
      "receiver": "GSERVERRECEIVER...",
      "receiverAuthorizer": "GRECEIVERAUTHORIZERKEY...",
      "token": "CDLZFC3S...",
      "withdrawDelay": 3600,
      "salt": "<64 hex>"
    },
    "voucher": { "channelId": "<64 hex>", "maxClaimableAmount": "1000000", "signature": "<128 hex>" },
    "deposit": {
      "amount": "50000000",
      "transaction": "<base64 TransactionEnvelope>"
    }
  }
}
```

`deposit.transaction` contains exactly one `invokeHostFunction` operation that calls `deposit(channelConfig, deposit.amount)` on `extra.channelContract`. It carries exactly one auth entry, which:

- uses address credentials for `channelConfig.payer` (CAP-71 v2 address credentials SHOULD be accepted once SDKs emit them);
- authorizes exactly the tree `deposit(config, amount) → token.transfer(payer, channelContract, amount)`;
- has `signatureExpirationLedger` in `(latest, latest + ceil(maxTimeoutSeconds / 5)]`.

The source account, sequence number and fee are placeholders; the facilitator replaces them.

### Voucher Payload

```jsonc
{ "type": "voucher", "channelConfig": { "...": "..." }, "voucher": { "channelId": "...", "maxClaimableAmount": "5000000", "signature": "..." } }
```

### Refund Payload

```jsonc
{ "type": "refund", "channelConfig": { "...": "..." }, "voucher": { "...": "zero-charge: maxClaimableAmount == chargedCumulativeAmount" }, "amount": "1500000" }
```

`amount` is optional; leave it out for a full refund.

## Server: State & Forwarding

The per-channel state and request processing are the same as EVM self-managed mode, with these Stellar specifics:

| State field | Description |
|---|---|
| `channelConfig` | Full config |
| `chargedCumulativeAmount` | Actual accumulated charge |
| `signedMaxClaimable`, `signature` | Latest client voucher |
| `balance`, `totalClaimed`, `withdrawRequestedAt`, `refundNonce` | Mirrored from chain (`channel(channelId)` view call) |

Processing: (1) `/verify` deposit and refund payloads; vouchers may be checked locally when mirrored state is fresh. Check `maxClaimableAmount == chargedCumulativeAmount + amount` (refund: `== chargedCumulativeAmount`); on mismatch, return a corrective 402. (2) Run the handler. (3) On success, `chargedCumulativeAmount += actual` with `actual <= amount`. (4) On failure, leave state unchanged. Serialize requests per channel.

### Payment Response Contract

As in EVM. Voucher-only: `transaction: ""`, `amount: ""`, `extra.chargedAmount`, `extra.channelState`, and `extra.commitmentId = "<channelId>:<maxClaimableAmount>"` (the generic spec requires a commitment identifier). Deposit: `transaction` is the deposit transaction hash and `amount` is the deposited amount. Refund: `transaction` is the refund transaction hash and `amount` is the refunded amount.

## Facilitator Interface

### POST /verify

Returns `{ isValid, payer, extra: { channelId, balance, totalClaimed, withdrawRequestedAt, refundNonce } }` read from the contract.

### POST /settle

| `payload.type` | Author | Effect |
|---|---|---|
| `deposit` | client | Re-verify, rebuild with facilitator source, simulate (enforce auth), sign, submit |
| `claim` | server | `claim(rows, claimAuthorizerSignature)`; `amount` = total paid out |
| `refund` | server | Optional `claim` of the outstanding voucher (its own `claimAuthorizerSignature`), then `refund(channelId, amount, refundNonce, refundAuthorizerSignature)`. These are two transactions today, because a Soroban transaction holds one host function (open question Q3) |
| `finalizeWithdraw` | anyone | `finalize_withdraw(channelId)` crank |

Server-authored payloads:

```jsonc
{ "type": "claim",
  "claims": [ { "voucher": { "channelId": "...", "maxClaimableAmount": "5000000", "signature": "..." }, "totalClaimed": "4200000" } ],
  "claimAuthorizerSignature": "<128 hex>" }

{ "type": "refund", "channelConfig": { "...": "..." }, "voucher": { "...": "..." },
  "amount": "1500000", "refundNonce": "0", "refundAuthorizerSignature": "<128 hex>",
  "claim": { "totalClaimed": "4200000", "claimAuthorizerSignature": "<128 hex>" } }

{ "type": "finalizeWithdraw", "channelId": "<64 hex>" }
```

`/settle` MUST NOT rely on an earlier `/verify`. If a submission lands but cannot be confirmed, the facilitator MAY return `settlement_pending` with the transaction hash.

### GET /supported

```jsonc
{ "kinds": [ { "x402Version": 2, "scheme": "batch-settlement", "network": "stellar:testnet",
               "extra": { "channelContract": "C...", "areFeesSponsored": true } } ],
  "signers": { "stellar:*": [ "G...facilitator source account" ] } }
```

### Verification Rules

A facilitator MUST enforce:

1. `x402Version == 2`; `scheme` and `network` match on both sides; `extra.channelContract` is the facilitator's contract.
2. `requirements.amount` is a non-negative base-10 integer; `withdrawDelay` is in `900..2592000`; `0 < maxTimeoutSeconds <= withdrawDelay`.
3. **Config binding:** `token == asset`, `receiver == payTo`, `receiverAuthorizer == extra.receiverAuthorizer`, `withdrawDelay == extra.withdrawDelay`.
4. **Channel id:** `channelId(channelConfig)` equals `voucher.channelId`.
5. **Voucher signature:** ed25519 by `payerAuthorizer` over the voucher message.
6. **Channel existence** (voucher, refund): the on-chain channel exists with `balance > 0`.
7. **Ceiling:** `maxClaimableAmount <= balance` (`balance + deposit.amount` for deposit).
8. **Floor:** voucher and deposit: `maxClaimableAmount > totalClaimed` **and** `>= totalClaimed + requirements.amount`. Refund: `>= totalClaimed`.
9. **Deposit transaction:** the structure, auth tree and expiration window described under Deposit Payload. Simulation in enforce mode must succeed before submission.
10. **Refund:** `refundAuthorizerSignature` verifies against `receiverAuthorizer` over the refund message; `refundNonce` equals the on-chain nonce; `amount > 0`.
11. **Claim:** `totalClaimed <= maxClaimableAmount` per row. The contract re-checks every signature.

## Claim Strategy

The server claims at its own pace (periodic, threshold, or when it sees a `withdraw_requested` event). Each `withdraw_requested` event starts a `withdrawDelay` window. The server MUST claim within that window or lose the unclaimed charges, which is the same risk as in EVM. One `claim` call can cover many channels that share a `receiverAuthorizer`. Measured per-row cost is in the appendix.

## Client Verification Rules

These are identical to EVM. `PAYMENT-RESPONSE.extra` is untrusted. The client advances its local watermark by `chargedAmount` only if `chargedAmount <= amount` and, when present, `channelState.chargedCumulativeAmount == previous + chargedAmount`. After losing state, the client reads `channel(channelId)` and restarts from `totalClaimed`. A corrective 402 is adopted only if `voucherState.signature` verifies against the client's own `payerAuthorizer`.

## Error Codes

`invalid_batch_settlement_stellar_` + one of: `scheme`, `network_mismatch`, `payload_type`, `payload`, `channel_contract_mismatch`, `channel_id_mismatch`, `token_mismatch`, `receiver_mismatch`, `receiver_authorizer_mismatch`, `withdraw_delay_mismatch`, `withdraw_delay_out_of_range`, `voucher_signature`, `channel_not_found`, `channel_state_read_failed`, `channel_busy`, `cumulative_exceeds_balance`, `cumulative_below_claimed`, `cumulative_amount_mismatch`, `deposit_transaction`, `deposit_auth_expiration`, `deposit_simulation_failed`, `transaction_failed`, `refund_amount_invalid`, `refund_authorizer_signature`, `refund_nonce_mismatch`, `claim_payload`, `claim_authorizer_signature`. Plus `settlement_pending`.

## Security and Trust

1. **Capital risk:** the client risks at most its latest signed ceiling. The receiver side picks `totalClaimed` up to that ceiling. Claiming above the actual charge is a breach of trust, not of the protocol, as in EVM.
2. **Claims need receiver-side consent:** a claim batch needs the `receiverAuthorizer` signature. Otherwise a third party could claim the full signed ceiling and overcharge the payer by `amount − actual` on the last request.
3. **Replay:** vouchers are cumulative, and rows at or below `totalClaimed` are no-ops (replaying a whole batch was checked on testnet and moved 0). Refunds carry a nonce. The four domain tags are distinct. Network id and contract address are in every message.
4. **Escape hatch:** `withdrawDelay` (15 min to 30 days) bounds how long funds can be held. During the delay the server can still claim, so a payer cannot withdraw to dodge a valid voucher.
5. **Voucher expiry by depletion:** vouchers carry no expiry. `finalize_withdraw` and full refunds close the claim window by draining unclaimed escrow.
6. **Auth-entry lifetime:** the only Soroban auth entries are short-lived ones (`deposit`, `initiate_withdraw`), signed at request time, far below the `max_entry_ttl` ceiling.
7. **Contract trust:** no canonical deployment exists yet, so clients MUST allowlist `channelContract`. The reference contract is unaudited.
8. **Smart-wallet payers:** a `C...` payer can deposit, but vouchers must be signed by a raw ed25519 `payerAuthorizer`. Passkey (secp256r1) voucher signers are out of scope; they could use `secp256r1_verify` later.

## Appendix: network requirements (generic spec)

| Requirement | Stellar binding |
|---|---|
| Commitment format | ed25519 cumulative voucher over the voucher message above |
| Verification rules | Rules 1–11 |
| Storage behavior | Server stores the latest voucher per channel; `commitmentId = channelId:maxClaimableAmount` |
| Double-spend prevention | On-chain `totalClaimed` watermark; `balance` ceiling; per-channel serialization off chain |
| Commitment expiry | None per voucher; claim window closes when escrow is drained (`finalize_withdraw`, refund) |
| Redemption | Server-triggered `claim` batch, relayable by anyone with the `receiverAuthorizer` signature |
| Trust model | Capital-backed; the seller is guaranteed up to the signed ceiling if it claims before a withdrawal finalizes |

## Appendix: measured costs (stellar:testnet, protocol 30, 2026-11-04, reference contract)

| Call | Instructions | Write bytes | Min resource fee (stroops) |
|---|---|---|---|
| `claim`, 1 row | 2,858,607 | 1,084 | 14,646 |
| `claim`, 6 rows | 8,925,121 | 4,664 | 31,285 |
| each extra row | ≈ +1.21M | ≈ +716 | ≈ +3,330 |
| `refund` | 1,832,319 | 1,084 | 13,865 |
| `deposit`, new channel | 2,030,719 | 1,160 | 2,079,421 |

With the testnet per-transaction limits, write bytes (132,096) cap a claim at about 183 rows [estimate: linear extrapolation from 6 points]. A deposit's fee is dominated by rent: the reference contract extends the channel entry's TTL to `max_ttl` on every write, which costs about 0.2 XLM per new channel (about 30 XLM for the first deposit, which also extends the instance). Implementations SHOULD extend by a smaller amount and rely on restore for idle channels. Clients SHOULD choose `maxTimeoutSeconds` large enough that the deposit auth entry (`ceil(maxTimeoutSeconds / 5)` ledgers) survives submission delays; 30 s failed once under network retries in testing, 120 s passed.

## Open questions for maintainers

- **Q1 Canonical deployment.** EVM and SVM use one canonical contract or program per network. Who deploys and owns a canonical Stellar channel contract? Should `extra.channelContract` stay as an allowlisted field until then?
- **Q2 Reuse one-way-channel?** SDF's `stellar-experimental/one-way-channel` is one contract per channel, ledger-count delays, and `settle` gated on `to.require_auth()`. This draft assumes one contract with many channels so claims can be batched, and a relayable claim signature. Is a factory per channel acceptable to maintainers instead?
- **Q3 Claim-then-refund atomicity.** One host function per transaction means two transactions. Should the contract expose `claim_and_refund`?
- **Q4 Facilitator-managed mode** (EVM v1.1): wanted for Stellar now, or later?

## Reference implementation (DEMO-ONLY, testnet only)

`projects/x402-batch-settlement` in the Stellar Institutional Kit contains: the Soroban contract `sik-x402-batch-settlement-channel` (soroban-sdk 25.3.2), TypeScript encoders cross-checked against Rust-generated vectors, a client, a facilitator mechanism with the rules above, a server voucher manager, and a testnet e2e. Not audited. Not for value.

## Version History

| Version | Date | Changes |
|---|---|---|
| draft-0 | 2026-11-04 | Initial draft |
