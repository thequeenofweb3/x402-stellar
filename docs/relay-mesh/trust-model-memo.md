# Trust model of an x402 payment proof on Stellar

**Answers:** PRD §6.3 item 1, §16 questions 1 and 5, and the first Phase 0 kill criterion.
**Date:** 2026-10-06, revised 2026-10-07 (payer shapes and the multisig admin exercised on testnet; the verification and settlement round trips in section 2 updated). **Spec versions read:** x402 protocol v2; `@x402/stellar` 2.28.0.

## Verdict

A facilitator for the `exact` scheme on Stellar is a **verify-and-relay** party.
The payer signs one thing: an authorization for one specific token transfer.
Nothing in that signature refers to the facilitator or to the transaction that
will carry it. Any facilitator can therefore submit it, and no facilitator can
change where the money goes or how much moves. The network itself lets the
authorization execute at most once.

**The kill criterion does not fire.** Verification needs no authority at all
(it is decoding, signature checking and a read-only simulation). Settlement
needs only a funded Stellar account to pay the network fee. A second,
independent facilitator can be built without any change to the protocol, and
this repository contains one that settles real payments on testnet.

A malicious or broken facilitator can: refuse, delay, lie about the outcome to
whoever called it, and choose which of several pending payments lands first. It
cannot: forge a payment, replay one, redirect one, change its amount, or take
custody of funds.

The rest of this memo gives the evidence, the exact limits, and the places
where the answer is weaker than it sounds.

## Sources

Primary sources fetched and read for this memo:

| Ref | Source |
|---|---|
| [S1] | x402 core spec v2: `specs/x402-specification-v2.md`, `x402-foundation/x402` repository, `main` |
| [S2] | Stellar `exact` scheme: `specs/schemes/exact/scheme_exact_stellar.md`, same repository |
| [S3] | HTTP transport: `specs/transports-v2/http.md`, same repository |
| [S4] | Reference implementation: npm `@x402/stellar` 2.28.0, facilitator and client code (`dist/esm/exact/facilitator/index.mjs` and client chunk) |
| [S5] | Reference facilitator client: npm `@x402/core` 2.28.0, `HTTPFacilitatorClient` |
| [S6] | CAP-0046-11, Soroban authorization framework: `core/cap-0046-11.md`, `stellar/stellar-protocol` |
| [S7] | OpenZeppelin `relayer-plugin-x402-facilitator` README |
| [S8] | developers.stellar.org, "Built on Stellar x402 Facilitator" |
| [S9] | `specs/schemes/batch-settlement/scheme_batch_settlement.md`, `x402-foundation/x402` |

Checked by running code against Stellar testnet (see README for the hashes):

| Ref | What was observed |
|---|---|
| [T1] | A payload built by the official `@x402/stellar` client is verified and settled by this repository's independent facilitator, through the official `HTTPFacilitatorClient` |
| [T2] | After settlement the payer's nonce entry exists on the ledger; after `/verify` alone it does not |
| [T3] | Settling or verifying the same payload again fails, on the same node and on a different node |
| [T4] | Two facilitators with different keys settle payments from the same payer interchangeably |
| [T5] | A payer's unmodified signed entries are accepted when the transfer is called from inside a router contract: three payments settled in one transaction |
| [T6] | With every node of this repository down, OpenZeppelin's hosted testnet facilitator (`channels.openzeppelin.com/x402/testnet`) settled a payment from the same payer (outage drill 5) |

Not verified, stated here so nobody relies on it:

- The **source code of the OpenZeppelin plugin** was not read, only its README
  [S7] and the Stellar docs describing it [S8]. The only observation used
  here is [T6]: it settled a payment from the same payer. The analysis below
  does not depend on its internals.
- **Contract accounts (C addresses) and multisig payers** were not tested. The
  spec allows them [S2]; the analysis below holds for them by construction of
  the authorization framework [S6], but no payment from one was run.
- **`sorobanCredentialsAddressV2` (CAP-71)**. [S2] requires facilitators to
  accept it. This implementation decodes and accepts it and leaves the
  signature check to simulation. CAP-71 itself was not read, and no V2-signed
  payment was run, because simulation on testnet still returns the legacy arm.
- **MPP.** The PRD ties Phase 3 to the maturity of the Machine Payments
  Protocol. Nothing in the x402 `exact` scheme on Stellar depends on MPP: [S2]
  and [S4] do not mention it. MPP's roadmap and owner (PRD §16 question 4) are
  not a question code can answer and were not investigated.

## 1. What the payer signs

The client builds a Soroban contract call `transfer(from, to, amount)` on the
token contract and signs **the authorization entry for that call, not a
transaction** [S2, flow steps 3 to 5; S4 client `signAuthEntries`].

The signed bytes are the SHA-256 of this structure [S6, "Soroban Authorization
Signature Payload"]:

```
HashIDPreimage::ENVELOPE_TYPE_SOROBAN_AUTHORIZATION {
  networkID                   SHA-256 of the network passphrase
  nonce                       int64 chosen by the client's simulation
  signatureExpirationLedger   last ledger at which the signature is valid
  invocation                  { contract: <token>, function: "transfer",
                                args: [from, to, amount], subInvocations: [] }
}
```

`packages/stellar/src/auth.ts` rebuilds this preimage and checks the Ed25519
signature against it; the unit tests show the same signature failing under a
different network id.

Bound by the signature: the network, the token contract, the function, the
payer, the recipient, the amount, a nonce, and an expiry.

**Not** bound by the signature: the transaction's source account, sequence
number, fee, memo, time bounds, or which facilitator submits it. [S6] says so
directly: "The specification described above is not associated with transaction
in any way. This allows decoupling transaction source from the Soroban
operation actors."

What travels on the wire is a full transaction envelope in base64 XDR
(`payload.transaction`) with the signed entry attached [S2]. The envelope is a
container. Its source is a placeholder account and it carries no transaction
signature; the facilitator discards everything except the host function and
the authorization entries.

## 2. What a facilitator does with it

**Verify** [S2 "Facilitator Verification Rules"; S4 `_verify`]: decode the XDR;
check there is exactly one `invokeHostFunction` operation calling `transfer`
on `requirements.asset` with `to == payTo` and `amount == requirements.amount`;
check the authorization entry uses address credentials, has no
sub-invocations, is signed, and expires no later than
`currentLedger + ceil(maxTimeoutSeconds / ledgerSeconds)`; simulate against
current ledger state and require success and exactly one `transfer` event with
the expected values. All of this is read-only. `/verify` MUST NOT commit state
[S1 §7.1].

**Settle** [S2 "Settlement Logic"; S4 `settle`]: verify again from scratch,
then build a new transaction whose source is the facilitator's own account,
copy in the host function and the payer's authorization entries unchanged, set
fee and Soroban resources from the settle-time simulation, sign the
transaction with the facilitator's key, submit, and poll.

The facilitator's key signs for exactly two things: spending the facilitator's
own sequence number and paying the network fee from the facilitator's own
balance. It never signs anything on the payer's behalf. `areFeesSponsored` is
always true in the current spec [S2].

Funds move directly from payer to `payTo` inside the token contract. They do
not pass through the facilitator. **There is no custodial step, not even a
brief one** (PRD §6.3 item 6, §9).

## 3. What a facilitator can and cannot do

| Attempt | Outcome | Why |
|---|---|---|
| Change the recipient or amount | Fails | The arguments are inside the signed preimage [S6]. A changed call does not match the entry; the token's `require_auth` traps. Conformance case `verify.rejects.tampered-arguments` covers the mirror image |
| Use the authorization for a different call | No-op | "Frontrunning someone else's authorization entry becomes a no-op, unless exactly the same operation is performed" [S6] |
| Settle the same payment twice | Second fails | Nonce, section 4 |
| Settle it on another network | Fails | `networkID` is in the preimage |
| Settle after the payer's deadline | Fails | The host rejects a signature whose expiration ledger has passed [S6] |
| Forge a payment from scratch | Fails | Needs the payer's key |
| Take custody of the funds | Impossible | The transfer is payer to recipient; the facilitator is neither |
| Refuse or delay (censor) | **Succeeds** | Nothing forces a facilitator to submit. This is the risk the federation exists to remove |
| Tell the resource server "settled" when it did not, or the reverse | **Succeeds** against a server that does not check | The response is an unsigned HTTP body. A lie is detectable (the hash either exists on-chain with the right transfer or it does not) but only by a caller that looks |
| Say a valid payment is invalid | **Succeeds** against a single-facilitator client | Indistinguishable from censorship. The gateway's second-opinion check exists for this |
| Reorder payments | Succeeds, limited value | The facilitator chooses what it submits first. Each payment is independent, so the only effect is which of two competing payments from an underfunded payer succeeds |
| Hold a signed payment and submit it later | Succeeds, until expiry | The proof is a bearer instrument for its lifetime, about 60 seconds by default. A facilitator that receives a proof at `/verify` can settle it even if the resource server never calls `/settle`. The payer authorized exactly this transfer, so nothing is stolen, but the payer can be charged for a request the server then fails to serve. The window is bounded by `maxTimeoutSeconds` |
| Spend the payer's XLM on fees | Impossible | The payer signs no transaction |
| Be made to spend its own funds | Possible if it verifies carelessly | Section 5 |

The two "succeeds" rows about lying are why a resource server should treat a
facilitator as an availability dependency and not as an oracle. This
repository's conformance suite checks settlement claims against the chain
itself (transaction status, source account, and the consumed nonce), and so
can anyone else.

## 4. Replay and expiry

**Replay protection is enforced by the network, not by facilitators** [S6
"Nonce Consumption"]. When an authorization entry is used, the host writes a
ledger entry:

- contract data owned by the payer's address,
- key `SCV_LEDGER_KEY_NONCE(nonce)`,
- durability temporary,
- live until `signatureExpirationLedger`.

If the entry already exists, authentication fails. The write is part of the
same transaction as the transfer, so it is atomic: the nonce is consumed if
and only if the transfer happened. After the expiration ledger the entry is
gone, and so is the signature's validity, so the nonce cannot be replayed then
either.

Consequences this design relies on:

1. **Failover is safe.** If a gateway sends the same proof to node A and then
   to node B, at most one transfer can ever happen. Retrying a settlement on
   another facilitator cannot double-charge. Observed [T3, T4].
2. **A facilitator needs no replay database.** `/settle` re-simulates; a used
   authorization fails simulation. The reference implementation keeps no state
   between requests [S4], and neither does this one for correctness (it keeps
   in-flight bookkeeping only to avoid paying a fee for a transaction it knows
   will fail).
3. **"Already settled" is observable by anyone.** A node can read the nonce
   entry (`getLedgerEntries`) and tell a caller that a proof has been used.
   This is how the gateway recovers when a node settles on-chain and dies
   before answering: the next node reports the authorization consumed and
   locates the transfer, and the gateway returns that receipt instead of an
   error. The gateway only does this when one of its own attempts in the same
   call went unanswered. Otherwise a consumed authorization is treated as a
   replay and refused, because accepting it would let one payment buy a
   resource twice.

   The lookup works only while the nonce entry is live, that is until the
   signature expiration ledger, roughly `maxTimeoutSeconds` after signing.
   Recovery after that point is not possible by this route.

**Expiry** is a ledger number, not a timestamp [S2]. The client sets it to
`currentLedger + ceil(maxTimeoutSeconds / estimatedLedgerSeconds)`, with the
estimate taken from the network (the reference client averages the last 20
ledger close times from Horizon and rounds up) and 5 seconds as the fallback.
The facilitator recomputes the bound and rejects anything further out; the
reference adds 2 ledgers of tolerance for estimate skew [S4], and so does this
implementation. With the default 60 seconds this is 10 to 12 ledgers.

There is no "not before": a proof is valid from the moment it is signed.

## 5. The facilitator's own exposure

The risk in [S2] marked with warning signs is to the **facilitator**, not the
payer: because the facilitator sponsors fees, a crafted payload could try to
make it sponsor something other than a plain transfer, or name the
facilitator's own account in a role where its transaction signature would
authorize a movement of its own funds. Hence the "Facilitator Safety" rules:
the client-supplied transaction and operation source must not be the
facilitator; the facilitator must not be `from`; the facilitator must not
appear in any authorization entry; simulation must show exactly one balance
change.

This implementation enforces all of them and adds a fee ceiling
(`maxTransactionFeeStroops`, default 50,000 stroops, from [S2]). The residual
exposure of an operator is the fee for transactions that fail after
submission, for example when two facilitators race on the same proof. That is
a griefing cost of well under a cent per attempt, which is one reason nodes
should be able to require API keys (supported here, as in [S7]).

## 6. Multi-transfer batching (PRD §16 question 5)

**The freshness model permits it, with a constraint.** Two separate questions.

*Does waiting to batch risk expiring a proof?* Only if the wait is comparable
to the proof's lifetime. A proof lives about 60 seconds; the batching window
here is 250 ms by default, and a payment with fewer than 4 ledgers left skips
the queue. Batching by delay on the order of a ledger is safe. Batching on the
order of the timeout is not.

*Can several payments share one transaction?* Not directly: a Soroban
transaction carries exactly one `InvokeHostFunction` operation, so N transfers
cannot be N operations. They can be one call to a contract that makes N
`transfer` calls. This works with **unmodified** payer authorizations, because
an entry's root invocation is matched against the frame that calls
`require_auth`, not against the top of the transaction [S6 matching
algorithm]. `contracts/batch-router` is that contract: it holds nothing and
has no privileges; its unit test asserts the authorization the payer must
supply is rooted at the token's `transfer`. Observed on testnet [T5].

What batching buys is throughput more than fees. The network keeps one pending
Soroban transaction per source account, so a facilitator with one key settles
one payment per ledger without batching. Per-payment resource fees are not
shared.

Costs and limits, all handled in `packages/facilitator`:

- The batch is atomic: one bad payment fails all of them and consumes no
  nonce. The node simulates the batch first, requires its events to be exactly
  the verified transfers, and falls back to individual settlement if the batch
  cannot be formed or fails on-chain.
- It departs from the letter of [S2] step 11 ("rebuilds the transaction...
  preserving all operations"): the operation submitted is a router call, not
  the client's `transfer` call. The payer's authorization is honored exactly
  and the resulting transfer events are identical, but a strict reading of the
  spec does not describe this. Batching is therefore **off unless an operator
  configures a router contract**, and it is not part of the conformance spec.
- The router adds a contract a payer never saw to the call path. It cannot
  affect the payer (the authorization pins the transfer), but an operator must
  trust the router it deploys, since a different contract at that address
  would be sponsored by the operator's fees.

The x402 `batch-settlement` scheme [S9] is a different thing: deferred
settlement against a commitment. It has no Stellar binding in the spec
repository (the Stellar file does not exist as of this memo), and it is not
what the PRD describes. Not implemented.

## 7. Is this safe for an open, unvetted node set (Phase 3 gate)?

For theft, forgery and replay: yes, by the argument above. Those properties
come from the token contract and the Soroban host and do not depend on who
runs a facilitator. That is the property the PRD's Phase 3 gate asks for: a
malicious node "cannot forge, replay, or steal funds, only, at worst, refuse to
relay".

Three qualifications a reviewer should weigh before treating the gate as
cleared:

1. **This memo has not been independently reviewed.** The gate requires that
   it be. It is one implementer's reading of the sources listed, backed by
   testnet runs.
2. **The lying-facilitator rows in section 3.** In an open set, a resource
   server must verify settlement claims on-chain or use a gateway that does. A
   false "settled" costs the merchant a served request, not the payer money.
3. **Proofs are bearer instruments for about a minute.** In an open set, every
   node a proof is shown to can settle it. With verify-then-serve-then-settle
   ordering, a node that sees a proof at `/verify` can settle it regardless of
   what the resource server decides afterward. Showing a proof to more nodes
   (second opinions, failover) widens the set of parties who could do that.
   The payer's loss is bounded by the one payment it signed.

**The admin is a multisig, and that was tested.** The registry's `admin` is a
classic account with three signers of weight 1 and every threshold at 2. The
contract knows nothing about this: it calls `require_auth` on the address and
the host's built-in account contract counts signer weights against the
account's medium threshold [S6]. Observed on testnet [T9]: an admin `slash`
whose authorization entry carried one of the three signatures was refused in
simulation (`Error(Auth, InvalidAction)`) and, submitted anyway, failed
on-chain and left no slash record; the same entry with a second signature
succeeded. `resolve_dispute` was then authorized by a different pair. What
this does and does not buy: no single key can slash or reverse a slash, but
any two can, the three keys in this repository sit in one file on one machine,
and the judgment calls below are still made by people.

Slashing has a structural limit worth stating plainly. A contract on Stellar
cannot inspect other transactions, so "incorrect verification" and "false
answer to a censorship challenge" cannot be proven to the contract; they are
decided by the registry's admin on off-chain evidence. Only two things are
objective on-chain: an unanswered challenge, and the passage of time. The
registry in `contracts/registry` is built accordingly, and its permissionless
slashing path covers only the unanswered challenge.

Sybil resistance is not solved by stake alone and is not solved here. The
gateway's stake weighting is sub-linear and capped so a large bond cannot buy
the whole route, and reputation gates it, but one operator running many
well-behaved nodes under different names is not prevented by anything in this
repository.

## 8. Design decisions that follow

| Decision | Follows from |
|---|---|
| The gateway retries settlement on another node after a timeout | Section 4: the nonce makes it safe |
| The gateway treats "authorization consumed" as success only after its own unanswered attempt | Section 4, point 3: otherwise it is a replay |
| A rejection is confirmed with a second node before it is believed | Section 3: a false rejection is free to produce |
| `/x402/v1/settle` handles are single-use | The same replay argument, one level up |
| The conformance suite checks the chain, not the response | Section 3: responses are unsigned |
| Nodes run the offline checks before any RPC call | Section 5: bound the cost an unauthenticated caller can impose |
| Multi-transfer batching is opt-in and outside conformance | Section 6 |
| The registry holds operator bonds only | Section 2: there are no user funds for a facilitator to hold |
