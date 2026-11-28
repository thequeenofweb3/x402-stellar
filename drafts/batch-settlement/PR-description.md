<!-- DRAFT PR text for x402-foundation/x402. Not opened (G-OUTREACH). Open only after the #3341 thread shows maintainers want it and the issue author is not already writing it. -->

# docs(specs): add batch-settlement binding for Stellar

Closes #3341 (spec only).

## What

Adds `specs/schemes/batch-settlement/scheme_batch_settlement_stellar.md`, a capital-backed channel binding for Stellar (Soroban):

- Cumulative ed25519 vouchers, verified in the channel contract with `env.crypto().ed25519_verify`. They are not Soroban auth entries, so the `max_entry_ttl` ceiling on `signatureExpirationLedger` that #3341 describes does not apply. The spec includes a testnet measurement of that ceiling (3,110,400 ledgers; rejection reproduced in simulation and on chain).
- No voucher expiry. Redemption is bounded by `withdrawDelay` (timed withdrawal) and cooperative refunds, as in EVM §Security 4 and SVM's `expiresAt = 0`.
- EVM wire vocabulary: `channelConfig`, `receiverAuthorizer`, `withdrawDelay`, `deposit`/`voucher`/`refund` payloads, corrective 402, client verification rules, `invalid_batch_settlement_stellar_*` errors.
- Stellar specifics: the deposit is a sponsored `invokeHostFunction` with a short-lived payer auth entry (same pattern as `exact`), claim batches signed by the receiver authorizer, claim and payout in one call (no separate `settle`).

## Not in this PR

- No TypeScript mechanism and no contract. A reference contract, TS client, facilitator and testnet e2e exist (unaudited, DEMO-ONLY) and can follow in a separate PR if maintainers want them.
- Facilitator-managed mode.

## Open questions

1. Canonical Stellar channel contract deployment and owner (EVM/SVM have one).
2. one-way-channel (one contract per channel) vs. one multi-channel contract.

## Checklist

- [ ] Spec only; markdown lint passes
- [ ] Field mapping from EVM/SVM in the description or an appendix
