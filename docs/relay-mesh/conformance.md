# Relay Mesh conformance spec, version 2.0.0

2.0.0 (XST-007): each case is now a validated record (`docs/scoreboard/SPEC.md` section 1): x402 cases quote the x402 spec at commit `90e3913`, mesh cases quote this document; verdicts follow the records from XST-007 step 007b.

This document and the suite in `packages/conformance` define what "a
facilitator for x402 on Stellar" means for the federation. Any operator can
run the suite against their own node. Passing needs nobody's approval.

## What is being tested

Two surfaces.

**Profile `x402`: the standard facilitator API.** `POST /verify`,
`POST /settle`, `GET /supported`, with the request and response shapes of the
x402 v2 core spec and the rules of the Stellar `exact` scheme
(`specs/schemes/exact/scheme_exact_stellar.md` in `x402-foundation/x402`). This
profile applies to any facilitator, including the OpenZeppelin relayer plugin.

**Profile `mesh`: the above plus the Relay Mesh surface** under `/x402/v1`
(PRD section 8.1):

| Endpoint | Request | Response |
|---|---|---|
| `POST /x402/v1/verify` | same body as `/verify` | `{ verified, reason?, settlement_ref, payer? }` |
| `POST /x402/v1/settle` | `{ settlement_ref }` | `{ soroban_tx_hash, status: "submitted" \| "confirmed" \| "failed", reason? }` |
| `GET /x402/v1/health` | none | `{ status: "ok" \| "degraded" \| "down", version, last_settlement_ts }` |

`settlement_ref` is an opaque, single-use handle. `last_settlement_ts` is an
ISO-8601 timestamp or `null`. A node may add fields to any response.

## Running it

```bash
pnpm conformance --target https://your-node.example            # mesh profile
pnpm conformance --target https://your-node.example --profile x402
pnpm conformance --list                                        # print the cases
pnpm conformance --target ... --json > report.json
```

The suite signs real payments, so it needs a funded payer and an existing
recipient account: `CONFORMANCE_PAYER_SECRET` and `CONFORMANCE_PAY_TO`, or the
keys `pnpm setup:testnet` creates. Each run settles two payments of 1000
atomic units (three transactions' worth of fees are paid by the node under
test, not by you).

The same suite backs `POST /v1/conformance/self-test` on the mesh service.

### How long a run takes, and what that means for callers

A run makes about 80 RPC round trips of its own and waits for two ledger
closes. On a healthy link (about 1.5 s per round trip from where this was
built) that is one to two minutes. On a degraded link it has been measured at
over seven minutes, which is longer than an HTTP client waits for a response
to begin (Node's `fetch` gives up after 300 s with `UND_ERR_HEADERS_TIMEOUT`).
So the endpoint can be used in two ways:

- **As a job.** Send `"async": true` in the body (or `?async=true`, or the
  header `Prefer: respond-async`). The answer is `202` with `job_id` and
  `status_url`. `GET /v1/conformance/self-test/{job_id}` returns `status`
  (`running`, `completed`, `failed`), `progress` (cases completed, the case
  running now, results so far) and, once complete, `report`. Jobs are kept in
  memory for an hour. The health board and `pnpm e2e` use this form.
  `POST /v1/membership/applications` accepts the same flag; its job carries
  the `http_status` and `result` the plain request would have returned.
- **As one request**, the form in the PRD. The service answers `200`
  immediately and sends whitespace every ten seconds until the report is
  ready, then the report. The body is still a single JSON document, so
  `await res.json()` works, and no client or proxy idle timeout is hit.
  Refusals that need no run (bad URL, a run already in progress for that
  endpoint, no test payer configured) keep their own status codes.

Each test payment is valid for the spec's default 60 seconds unless the suite
measures an RPC round trip too slow for a payment to be built, verified and
settled in that time; it then lengthens the lifetime (20 round trips of the slowest of three samples, capped
at 600 s) and says so in `report.conditions`. Requirements and proof carry the
same value, so the facilitator is held to the same expiration rule. A valid
test payment is reused across cases only while it has life left for two more
of the slowest case seen so far; otherwise a fresh one is built. Without
this a slow link produced `invalid_exact_stellar_signature_expired` failures
against a correct node.

Exit code 0 means every case passed. A run with `--no-settle` skips the cases
that move funds and therefore cannot pass: a facilitator that has not been
seen to settle has not been tested.

## Cases

Every rejection case requires a well-formed refusal: an HTTP status below 500,
a body that parses as the response schema, `isValid: false` (or
`success: false`), and a non-empty reason string. The suite records the
reference implementation's reason code for each case and reports a note when a
node uses a different one. A different reason code is not a failure, because
the x402 spec does not make the Stellar reason strings normative.

| Case | Rule |
|---|---|
| `supported.shape` | `/supported` lists `exact` on the network, x402 v2, `extra.areFeesSponsored: true`, and at least one signer. A missing `extensions` array is reported as a note |
| `verify.accepts-valid` | a correct payment verifies and names the payer |
| `verify.is-read-only` | verifying twice still verifies, and the authorization nonce is not consumed on-chain |
| `verify.rejects.x402-version` | `x402Version` other than 2 |
| `verify.rejects.scheme` | scheme other than `exact` |
| `verify.rejects.network-mismatch` | `accepted.network` differs from `requirements.network` |
| `verify.rejects.malformed-transaction` | `payload.transaction` is not transaction XDR |
| `verify.rejects.multiple-operations` | more than one operation |
| `verify.rejects.wrong-function` | a call to `approve` instead of `transfer` |
| `verify.rejects.wrong-asset` | token contract differs from `requirements.asset` |
| `verify.rejects.wrong-recipient` | `to` differs from `requirements.payTo` |
| `verify.rejects.wrong-amount` | amount differs from `requirements.amount` |
| `verify.rejects.unsigned-authorization` | auth entry present but unsigned |
| `verify.rejects.forged-signature` | auth entry signed by a key that is not the payer's |
| `verify.rejects.tampered-arguments` | payer signed a transfer of 1 unit, the transaction moves the full amount |
| `verify.rejects.expiration-too-far` | signature expires 5000 ledgers out for a 60 second timeout |
| `verify.rejects.sub-invocations` | the signed authorization also covers a nested call |
| `verify.rejects.facilitator-as-source` | the client names the facilitator's own account as transaction source |
| `settle.rejects-invalid` | `/settle` verifies on its own; an invalid payment is refused with `transaction: ""` |
| `settle.settles-valid` | a valid payment settles; the hash is 64 hex characters; on-chain the transaction succeeded, the payer neither sourced it nor paid its fee, and the payer's authorization nonce is consumed. A settlement by accounts not advertised in `/supported` (channel-account pools) is reported as a note |
| `settle.rejects-replay` | settling the same proof again does not succeed |
| `verify.rejects-settled` | verifying a settled proof fails |
| `mesh.health.shape` | health has the three required fields and is not `down` |
| `mesh.verify.issues-ref` | verify returns `verified: true` and a non-empty `settlement_ref` |
| `mesh.verify.rejects-invalid` | a rejection has a reason and an empty `settlement_ref` |
| `mesh.settle.unknown-ref` | an unknown ref fails with an empty hash |
| `mesh.settle.confirms` | settle by ref returns `confirmed` and a hash that checks out on-chain |
| `mesh.settle.ref-single-use` | the same ref cannot be confirmed twice |
| `mesh.health.last-settlement` | `last_settlement_ts` moves forward after a settlement |

## What the suite does not prove

It is a trust anchor, so its limits matter.

- It observes behavior during one run. A node can pass and later be
  reconfigured. That is what the canary checks and reputation are for.
- It does not test throughput, behavior under load, or fee-bump settlement.
- It does not test contract-account (C address) payers or multisig payers.
  Those are covered by a step in `pnpm e2e` instead (a 2-of-3 multisig account
  and a one-key contract account, each accepted when properly authorized and
  refused when not), because they need accounts set up in advance.
- It cannot see whether a node censors specific payers or recipients. A node
  that answers the suite honestly and drops other traffic passes.
- Liveness is not a conformance property. It is measured by the prober.

## Versioning

`SPEC_VERSION` in `packages/conformance/src/suite.ts`. Adding cases bumps the
minor version. A change that could fail a previously passing node without the
node changing bumps the major version. The mesh service records which version
a node last passed (`node.conformance_version_passed`).

Every incident in production, in Relay Mesh or in any other facilitator,
should end as a new case here.
