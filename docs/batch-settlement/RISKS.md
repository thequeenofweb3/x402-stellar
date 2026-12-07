# Risks, gates, open questions

## Gates touched

| Gate | How this project stays inside it |
|---|---|
| G-NOVELTY | No "first"/"novel" claim anywhere. `PRIOR-ART.md` lists one-way-channel, Renn, the marcelosalloum PoC, Aetheris and Tallybook |
| G-OUTREACH | The #3341 comment, the binding spec and the PR text sit in `drafts/batch-settlement/`. Nothing posted, no PR opened |
| G-VALUE | Testnet only. `packages/scheme-batch-settlement/src/rpc.ts` refuses non-testnet passphrases. No mainnet deployment. The contract is unaudited |
| G-CRYPTO | No hand-written crypto: ed25519 is the Soroban host function in the contract, and `@stellar/stellar-sdk` (tweetnacl) off chain. `ed25519-dalek` is used in Rust tests only. The contract and package are labelled DEMO-ONLY. Cross-language vectors exist, but they come from our own two implementations, not an independent third one |
| G-SECRETS | Keys are generated at runtime into `.cache/*.json` (mode 600, gitignored). Fixtures hold public keys and transaction hashes only. `packages/scheme-batch-settlement/scripts/lint.ts` rejects anything shaped like a secret seed |
| G-LICENCE | one-way-channel (Apache-2.0) and Renn (MIT) were read for ideas only; no code copied. Nothing to add to `NOTICE` |
| G-ZK / G-LEGAL | Not touched (no privacy claims, no pooled or relayer design) |

## Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| The #3341 author or SDF writes the binding first | Medium-high | Our draft becomes input, not the PR | The comment offers help and data rather than claiming the work. The measured numbers stay useful either way |
| Maintainers prefer reusing one-way-channel unchanged | Medium | The contract design (multi-channel, claim signature) is not adopted | The spec keeps the contract interface narrow. Q2 asks the question directly |
| No canonical Stellar deployment, and nobody owns one | High | Clients must allowlist contracts; harder to integrate than EVM/SVM | `extra.channelContract` + allowlist rule. Raised as Q1 |
| `max_entry_ttl` changes by network vote | Low | The measured 180-day number goes stale | The binding does not depend on it (vouchers are not auth entries). The number is cited with its date and ledger |
| Claim batch hits per-transaction limits | Medium | Fewer channels per claim than hoped | Measured per row (see `SPIKE-01.md` §3). Facilitators can split batches |
| Archived channel entry adds a restore fee at claim time | Low | Slightly higher cost for long-idle channels | TTL extended to `max_ttl` on every write. Restoring is automatic on Protocol 23+ |
| Claim then refund are two transactions | Medium | A failure between them leaves the voucher claimed but the refund not done (no loss: the refund can be retried with the same nonce) | Q3 proposes `claim_and_refund` |
| Deposit auth entry expires before landing | Medium | Deposit fails on chain (`signature has expired`); a fee is charged to the facilitator | Seen once in testing with `maxTimeoutSeconds = 30` (6 ledgers) on a flaky link. The spec now advises a larger window. Same exposure as upstream #3168 |
| Rent cost of TTL = `max_ttl` | High (measured) | About 0.2 XLM per new channel, about 30 XLM for the first deposit | XBS-017: extend by a smaller amount and rely on restore |
| Contract bug | Unknown | Loss of testnet funds only | DEMO-ONLY. An audit is required before any value (G-VALUE) |
| Live demo process exposed beyond localhost | Low (binds 127.0.0.1, CORS and Origin/Host guard for local origins only) | Anyone reaching it could spend the throwaway testnet XLM | Testnet only; keys are runtime throwaway keys in `.cache/`; hosting it needs the steps in `DEPLOY.md` §4 |
| Cross-origin POST to the local demo server (found in audit 2026-11-08) | Fixed | A web page open in the operator's browser could have spent testnet XLM from the throwaway accounts | `demo-lib.ts` now rejects non-local `Origin`, non-loopback `Host` and non-JSON writes on `/demo/*` and `/facilitator/*`. `/facilitator/settle` is still unauthenticated (localhost, testnet only); authenticate it before hosting |
| Stale payer voucher after a cooperative refund and top-up of the same channel (code reading, not run on chain) | Low | `claim` checks only `total_claimed <= voucher max` and `<= balance`. The channel id and voucher message carry no refund epoch, so an earlier voucher whose ceiling is above the post-refund watermark can be redeemed against escrow added by a later top-up. The receiver could take up to the old signed ceiling, not only what it charged. Bounded by what the payer already signed; same trust model as the EVM scheme | Agents that refund should open a new channel (new salt) for the next deposit instead of topping up the same one. A refund-epoch field in the voucher message would close it but changes the byte encoding and the deployed contract (XBS-028). The current demo tops up the same channel after a refund, so it shows this exposure. Added 2026-12-05 (code reading, not run): the same applies after `finalize_withdraw`, which sets `balance = total_claimed`; a later top-up of the same channel makes an older voucher claimable again, so XBS-028 must cover both paths |
| Contract instance TTL extended only on `deposit` (code reading) | Low | A long-idle contract with live channels could have its instance entry archived, blocking claims until a restore | Extend the instance TTL in `claim` and `refund` as well; needs a new wasm and redeploy, so it is deferred with XBS-016/XBS-017 (XBS-029) |
| Demo restart loses unclaimed charges | High (in memory) | Testnet XLM the server earned is not claimed | Stated in the web app and DEMO.md; XBS-026 adds persistence |
| Server forgets to claim before `finalize_withdraw` | Medium | Server loses unclaimed charges | Same as EVM. The spec says to watch `withdraw_requested` events |

## Open questions

1. Q1 Canonical deployment owner (SDF? x402 foundation?).
2. Q2 one-way-channel reuse versus one multi-channel contract.
3. Q3 `claim_and_refund` in one call.
4. Q4 Facilitator-managed mode now or later.
5. Should `payerAuthorizer` allow secp256r1 (passkeys) through `secp256r1_verify`? Out of scope in draft-0.
6. Mainnet `max_entry_ttl` was not read (mainnet reads are allowed; not done in this session).
