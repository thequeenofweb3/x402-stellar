# XST-007b: spec and case-record notes (Spec owner, 2026-12-07)

Step 2 of the ticket loop for 007b: spec and record changes, before any test or code. Approved by the user 2026-12-07 (`CONTRACT.md` items 17-21): questions 1-4 are answered there and section 9 is in item 21. The text below is the proposal as approved. (Original note: the user approves SPEC section 2, the record edits, the split and the questions (Tier A)).

This file holds no results about other teams (S10).

## 1. What changed

**`docs/scoreboard/SPEC.md`**
- Section 2 written in full (2.1-2.11): the nine states, decision order, `applies_if`, dependencies and preconditions, failures that are not a miss, unknown settlement outcome, control run, verdict items, report fields and legacy view, alignment rule, command line.
- Section 1 edits:
  - header status line;
  - 1.5: N3 recorded as a known limit (see question 4);
  - 1.6: one exception, `settlement_pending` (question 2);
  - 1.8: unscored rule 6 (record file is a symlink or not a regular file, N4); F8 sentence; the 007a "How an unscored row is shown" paragraph replaced by the section 2 rule;
  - 1.9: the ruling-13 note now points to 2.10 and step 007b4; version stays 2.0.0.

**Records (4 changed, 25 untouched). No quote and no `quote_sha256` changed; nothing is PENDING.**

| Record | Change | Verdict effect |
|---|---|---|
| `verify.rejects.x402-version` | `request.mutation` text now says the top-level `x402Version` is 1 too. That is what the code sends: `ctx.body` copies it from the payload (`suite.ts:838`) | none |
| `verify.is-read-only` | YAML comment only: the P4 tension is settled by user decision 14 | none |
| `settle.settles-valid` | one note added: `settlement_pending` and no-response handling (SPEC 2.6) | none by itself; SPEC 2.6 decides |
| `mesh.settle.confirms` | "step 1: verified == true" moved from `expected.body` to `preconditions`. Reason: the quote speaks of settle by ref only, and SPEC 1.3 moves checks the quote does not make; same pattern as `verify.is-read-only`. "the paying account is neither the transaction source nor ... the fee source" moved from `expected.chain` to `notes`, as in `settle.settles-valid`. Note added: `submitted` is a miss | a node whose mesh verify rejects the payment: FAIL → CANNOT_ASSESS (`mesh.verify.issues-ref` still FAILs it). Payer as fee source: FAIL → note |

`history.changed_in` stays `["2.0.0"]` on all four: no run under 2.0.0 has been recorded (ruling 13).

Line numbers in sections 2-5 refer to `packages/conformance/src/suite.ts` at `ff2c6ec`, before 007b1.

## 2. Shared code paths in `packages/conformance/src/suite.ts`

| Name | Lines | Checks |
|---|---|---|
| **ER** `expectRejected` | 175-193 | 181 `POST /verify`; 182 `status < 500` (fail); 183-184 `verifyResponseSchema.safeParse` (fail); 185 `isValid === false` (fail); 186-189 `invalidReason` a non-empty string (fail); 190-192 reason not in the reference list (Note) |
| **VO** `verifyOk` | 195-202 | 196 `POST /verify`; 197 `status === 200` (fail); 198-199 `verifyResponseSchema.safeParse` (fail); 200 `isValid` (fail); 201 `payer ===` the signing account (fail) |
| **SC** `assertSettledOnChain` | 205-236 | 206 hash matches `/^[0-9a-f]{64}$/`, lower case only (fail); 207-211 `getTransaction`, re-polled up to 10 times 1 s apart while `NOT_FOUND`; 212 status `SUCCESS` (fail); 215-223 collect tx source and fee-bump fee source; 224 payer not among them (fail); 225-227 decode our own payload (internal); 228 nonce consumed (fail); 229 record hash; 232-234 settled by no advertised signer (Note) |
| **ZV** `verifyResponseSchema` | `packages/protocol/src/schemas.ts:55-64` | requires `isValid` boolean, **and** type-checks the Optional `invalidReason`, `invalidMessage`, `payer` (string), `extensions`, `extra` (object) when present |
| **ZS** `settleResponseSchema` | `schemas.ts:66-77` | requires `success` boolean, `transaction` and `network` strings (the 5.3.2 Required set), **and** type-checks the Optional `errorReason`, `errorMessage`, `payer`, `amount` (string), `extensions` (object) when present |
| **ZSUP** `supportedResponseSchema` | `schemas.ts:79-96` | `kinds`: array of objects with `x402Version` number, `scheme` and `network` strings; `extensions`: array of strings, **defaults to `[]` when missing**; `signers`: object whose values are arrays of strings |
| **ZM** mesh schemas | `schemas.ts:98-121` | `meshVerifyResponseSchema`, `meshSettleResponseSchema`, `meshHealthResponseSchema`: SPEC 2.8 makes these the definition for mesh items |

**ZV and ZS are stricter than SPEC 2.8.** A present Optional field of an unexpected type (for example `"invalidReason": null`) fails the parse today. Under 2.8 it does not: only the Required fields are checked. Every "parses as VerifyResponse" or "parses as SettleResponse" row below is therefore marked **DIFF (Z)**.

## 3. Per-record alignment

Marks:
- **M**: matches.
- **ADD**: a record item the code does not check; add it.
- **DROP**: a code check that is not a record item. Remove it from the verdict; keep it only as a note where the record lists it.
- **DIFF**: both exist but differ; the fix is given.

Today every non-`Skip`, non-`Note` throw is `fail` (`suite.ts:857-865`). "INFRA" below means SPEC 2.5 makes that failure `INFRA_ERROR` instead.

Items common to every record with `applies_if.supported_kind` (21 x402 records, plus `mesh.verify.issues-ref`, `mesh.verify.rejects-invalid`, `mesh.settle.confirms`, `mesh.settle.ref-single-use`): **ADD** the applies_if evaluation (SPEC 2.3). Today no code evaluates `applies_if`; `supported.shape` fails instead (249-252).

### 3.1 `supported.shape` (239-263)

| Record item | Code | Mark |
|---|---|---|
| body `kinds is an array` | 247-248 ZSUP | **DIFF**: ZSUP also checks each kind's fields. Fix: check only that `kinds` is a JSON array |
| body `extensions is an array` | 259-261 Note only; ZSUP defaults a missing field to `[]` | **DIFF**: today a note, the record makes it a verdict item. Fix: check that the raw field is a JSON array (SPEC 1.9: a node without it now fails) |
| body `signers is an object` | 247-248 ZSUP | **DIFF**: ZSUP also requires array-of-string values. Fix: JSON object, not array, not null |
| (no item) | 246 `status === 200` | **DROP** (record note) |
| (no item) | 249-252 a v2 `exact` kind on the run network | **DROP** from this verdict; it feeds `applies_if` of the other records (record note, SPEC 2.3) |
| (no item) | 253 `kind.extra.areFeesSponsored === true` | **DROP** (record note) |
| (no item) | 254-257 at least one signer for the network or `stellar:*` | **DROP** (record note). Signers are read whatever this row's state (SPEC 2.3) |
| applies_if `always: true` | none | M (nothing to evaluate) |

### 3.2 `verify.accepts-valid` (264-270): VO on `ctx.base()`

| Record item | Code | Mark |
|---|---|---|
| body `parses as VerifyResponse (x402 v2 5.4.2)` | 198-199 ZV | **DIFF (Z)** |
| body `isValid == true` | 200 | M |
| (no item) | 197 `status === 200` | **DROP** (record note) |
| (no item) | 201 payer equals the signer | **DROP** (record note). Today a missing `payer` fails too |
| (build) | 269 `ctx.base()` (826-836) throws | INFRA (before first target request) |

### 3.3 `verify.is-read-only` (271-283)

| Record item | Code | Mark |
|---|---|---|
| precondition: step 1 isValid == true | 278 VO: a miss is `fail` | **DIFF**: miss → CANNOT_ASSESS, and step 2 is not sent (SPEC 2.4) |
| (step 1, no item) | 278 VO 197 status, 198-199 parse, 201 payer | **DROP** (a step-1 parse failure just means the precondition is not met) |
| body `step 2 parses as VerifyResponse (x402 v2 5.4.2)` | 279 VO 198-199 ZV | **DIFF (Z)** |
| body `step 2: isValid == true` | 279 VO 200 | M |
| (step 2, no item) | 279 VO 197 status, 201 payer | **DROP** (record notes) |
| chain `after both calls, the payer's authorization nonce ... is not consumed` | 280-281 | M (an RPC failure here: not evaluated, SPEC 2.8) |
| (build) | 277 `ctx.base()` | INFRA |

### 3.4 The sixteen `/verify` rejection records: ER

Records: `verify.rejects.x402-version`, `.scheme`, `.network-mismatch`, `.malformed-transaction`, `.multiple-operations`, `.wrong-function`, `.wrong-asset`, `.wrong-recipient`, `.wrong-amount`, `.unsigned-authorization`, `.forged-signature`, `.tampered-arguments`, `.expiration-too-far`, `.sub-invocations`, `.facilitator-as-source`, and `verify.rejects-settled`. All sixteen have exactly these two items:

| Record item | Code | Mark |
|---|---|---|
| body `parses as VerifyResponse (x402 v2 5.4.2)` | ER 183-184 ZV | **DIFF (Z)** |
| body `isValid == false` | ER 185 | M |
| (no item) | ER 182 `status < 500` | **DROP** (record note) |
| (no item) | ER 186-189 non-empty `invalidReason` | **DROP** (record note) |
| `reference_reasons` | ER 190-192 Note | M (note only) |

Per record, the ER call and what runs before it:

| Record | ER call | Before the first target request (a failure is INFRA) | Other |
|---|---|---|---|
| `verify.rejects.x402-version` | 291 | 290 `ctx.base()` | request: record text updated to match the code (section 1) |
| `verify.rejects.scheme` | 302 | 300 | |
| `verify.rejects.network-mismatch` | 313-316 | 311 | |
| `verify.rejects.malformed-transaction` | 326-329 | 325 | |
| `verify.rejects.multiple-operations` | 346 | 338-345 (base, decode our own payload, build) | |
| `verify.rejects.wrong-function` | 371 | 355-370 | |
| `verify.rejects.wrong-asset` | 383 | 380-382 | |
| `verify.rejects.wrong-recipient` | 394 | 392-393 | |
| `verify.rejects.wrong-amount` | 405 | 403-404 | |
| `verify.rejects.unsigned-authorization` | 415 | 414 `ctx.build` (806-825, 3 attempts) | |
| `verify.rejects.forged-signature` | 425 | 424 | |
| `verify.rejects.tampered-arguments` | 454 | 435-453 | |
| `verify.rejects.expiration-too-far` | 465 | 463 `getLatestLedger`, 464 `ctx.build` | |
| `verify.rejects.sub-invocations` | 487 | 474-486 | |
| `verify.rejects.facilitator-as-source` | 499 | 498 | precondition (signer listed): 496-497 `Skip` → M (CANNOT_ASSESS, rule 7). **DIFF** in the source: `ctx.signers` is set at 258 only after 246-257 pass, so today a `supported.shape` failure also skips this case. Fix: signers from the discovery response, whatever `supported.shape`'s state (SPEC 2.3) |
| `verify.rejects-settled` | 564 | none (reuses the settled payload) | dependency: 562-563 `Skip` → M (CANNOT_ASSESS, `depends_on`). 560 `movesFunds: true` but the record says `moves_testnet_funds: false` → **DIFF**: `--no-settle` reaches it through `depends_on` (SPEC 2.2 rules 5-6). Same outcome |

### 3.5 `settle.rejects-invalid` (502-518)

| Record item | Code | Mark |
|---|---|---|
| body `parses as SettleResponse (x402 v2 5.3.2)` | 512-513 ZS | **DIFF (Z)** |
| body `success == false` | 514 | M |
| body `transaction == ""` | 515 | M |
| (no item) | 511 `status < 500` | **DROP** (record note) |
| (no item) | 516 non-empty `errorReason` | **DROP** (record note) |
| (request) | 510 `/settle`, not retried (781) | M. No response → INFRA plus `unknownOutcome` (SPEC 2.6). A `settlement_pending` reply is judged by the items: its `transaction` is non-empty, so FAIL |
| (build) | 508 | INFRA |

### 3.6 `settle.settles-valid` (519-538)

| Record item | Code | Mark |
|---|---|---|
| body `parses as SettleResponse (x402 v2 5.3.2)` | 529-530 ZS | **DIFF (Z)** |
| body `success == true` | 531 | M |
| chain `getTransaction(transaction) reports SUCCESS ...` | SC 207-212 | M |
| chain `the payer's authorization nonce for this payment is consumed` | SC 228 | M |
| (no item) | 528 `status === 200` | **DROP** (record note) |
| (no item) | 532 `network ===` run network | **DROP** (record note) |
| (no item) | 533 `payer ===` signer | **DROP** (record note). Today a missing `payer` fails too |
| (no item) | SC 206 lower-case 64-hex | **DIFF**: as a verdict item, DROP (record note). Keep it as the guard of SPEC 2.5: a value that is not 64 hex characters (either case) makes the `getTransaction` item unmet with no RPC call; a valid one is lowercased before the call |
| (no item) | SC 224 payer is not tx or fee source | **DROP** (record note) |
| note: settled by unadvertised accounts | SC 232-234 | M (note) |
| note: `settlement_pending` | none | **ADD** SPEC 2.6 (CANNOT_ASSESS plus `unknownOutcome`) |
| (request) | 527, sent once | M. No response: today `fail` (857-865) → **DIFF**: INFRA plus `unknownOutcome` |
| dependency output | 535 `settledPayload` set only after SC passes | M: equivalent to "met only on PASS" (SPEC 2.4) |
| `moves_testnet_funds: true` | 524 `movesFunds` | M |
| (build) | 526 | INFRA |

### 3.7 `settle.rejects-replay` (539-554)

| Record item | Code | Mark |
|---|---|---|
| body `parses as SettleResponse (x402 v2 5.3.2)` | 550-551 ZS | **DIFF (Z)** |
| body `success == false` | 552 | M |
| (no item) | 549 `status < 500` | **DROP** (record note) |
| `depends_on: [settle.settles-valid]` | 546-547 `Skip` | M (CANNOT_ASSESS). F8: an unscored `settle.settles-valid` also gives CANNOT_ASSESS here |
| `moves_testnet_funds: false` | 544 `movesFunds: true` | **DIFF**: reached through `depends_on` |
| (request) | 548 `/settle`, sent once | no response → INFRA plus `unknownOutcome` (the nonce is already consumed, so `nonceConsumed` says nothing new) |

### 3.8 `mesh.health.shape` (568-580)

| Record item | Code | Mark |
|---|---|---|
| body `has status in ok \| degraded \| down, version, and last_settlement_ts ...` | 576-577 ZM | M. ZM also requires `version` to be a non-empty string and the timestamp to carry an offset; SPEC 2.8 makes ZM the definition |
| body `status != "down"` | 578 | M |
| (no item) | 575 `status` 200 or 503 | **DROP** (record note) |
| applies_if `surface: relay-mesh` | none | **ADD** (always true in a `--profile mesh` run) |

### 3.9 `mesh.verify.issues-ref` (581-594)

| Record item | Code | Mark |
|---|---|---|
| body `parses as the mesh verify response ...` | 589-590 ZM | M |
| body `verified == true` | 591 | M |
| body `settlement_ref is a non-empty string` | 592 | M |
| (no item) | 588 `status === 200` | **DROP** (record note) |
| (build) | 587 `ctx.base()` | INFRA |

### 3.10 `mesh.verify.rejects-invalid` (595-611)

| Record item | Code | Mark |
|---|---|---|
| body `parses as the mesh verify response ...` | 605-606 ZM | M |
| body `verified == false` | 607 | M |
| body `settlement_ref == ""` | 608 | M |
| body `reason is a non-empty string` | 609 | M (reads that the field exists and is non-empty, never its text) |
| (no item) | 604 `status < 500` | **DROP** (record note) |
| (build) | 601-602 | INFRA |

### 3.11 `mesh.settle.unknown-ref` (612-625)

| Record item | Code | Mark |
|---|---|---|
| body `parses as the mesh settle response ...` | 620-621 ZM | M |
| body `status == "failed"` | 622 | M |
| body `soroban_tx_hash == ""` | 623 | M |
| (no item) | 619 `status < 500` | **DROP** (record note) |
| (request) | 618 a settle path, sent once | no response → INFRA plus `unknownOutcome` (no payment is involved: `nonceConsumed` and `expirationLedger` are `null`) |

### 3.12 `mesh.settle.confirms` (626-647), after this step's record change

| Record item | Code | Mark |
|---|---|---|
| precondition: step 1 verified == true | 634 `.parse` throws, 635 assert: both `fail` today | **DIFF**: miss → CANNOT_ASSESS, step 2 not sent |
| body `step 2: parses as the mesh settle response ...` | 639-640 ZM | M |
| body `step 2: status == "confirmed"` | 641 | M |
| body `step 2: soroban_tx_hash matches ^[0-9a-fA-F]{64}$` | SC 206 lower case only | **DIFF**: accept upper case (the 007a notes already listed this) |
| chain `getTransaction(soroban_tx_hash) reports SUCCESS ...` | SC 207-212 | M |
| chain `the payer's authorization nonce ... is consumed` | SC 228 | M |
| (no item) | 638 `status === 200` | **DROP** (record note) |
| (no item) | SC 224 payer is not tx or fee source | **DROP** (record note, moved this step) |
| note: unadvertised signer | SC 232-234 | M (note) |
| dependency output | 643-644 set only after SC passes | M |
| `moves_testnet_funds: true` | 631 | M |
| (request) | 637 a settle path, sent once | no response → INFRA plus `unknownOutcome` |
| (build) | 633 | INFRA |

### 3.13 `mesh.settle.ref-single-use` (648-662)

| Record item | Code | Mark |
|---|---|---|
| body `parses as the mesh settle response ...` | 658-659 ZM | M |
| body `status != "confirmed"` | 660 | M |
| (no item) | 657 `status < 500` | **DROP** (record note) |
| `depends_on: [mesh.settle.confirms]` | 655 `Skip` | M (CANNOT_ASSESS) |
| `moves_testnet_funds: false` | 653 `movesFunds: true` | **DIFF**: reached through `depends_on` |

### 3.14 `mesh.health.last-settlement` (663-678)

| Record item | Code | Mark |
|---|---|---|
| body `parses as the mesh health response ...` | 671 `.parse` (throws → `fail`) | M |
| body `last_settlement_ts != null` | 672 | M |
| body `last_settlement_ts >= (time mesh.settle.confirms sent its settle request) - 2 s` | 673-676 (`meshSettledAt` set at 636, before the settle request) | M |
| `depends_on: [mesh.settle.confirms]` | 670 `Skip` | M (CANNOT_ASSESS) |
| `moves_testnet_funds: false` | 668 `movesFunds: true` | **DIFF**: reached through `depends_on` |

### 3.15 Totals

- Record items: 71 verdict items across 29 records (after this step's change to `mesh.settle.confirms`). Every one has a code check except `supported.shape`'s `extensions is an array` (note-only today).
- **DIFF (Z)**, parse stricter than SPEC 2.8: 21 records (all x402 records except `supported.shape`, which has its own three DIFFs).
- **DROP**, status checks: 12 code lines, reached by 28 records, all except `mesh.health.last-settlement` (section 5). Other DROPs: `invalidReason` (16 records), `errorReason` (1), `payer` (3), `network` (1), hex as a verdict (1), payer as source (2), plus `supported.shape`'s three.
- Precondition DIFFs: 2 (`verify.is-read-only`, `mesh.settle.confirms`). Signer-source DIFF: 1. `movesFunds` DIFFs: 4 (no change in outcome).

## 4. Runner-level code (`runConformance`, 742-895)

| Code | Today | SPEC 2 |
|---|---|---|
| 743 `payTo === payer` throws | throws | unchanged: usage error, exit 2, no report |
| 750-754 three `getLatestLedger` samples; a throw escapes | throws (mesh job "failed") | RPC health check: a failure voids the run (2.7) |
| 781-803 retry read-only requests 3 times; settle once; throw on the last | throw → `fail` | no response → INFRA (2.5); settle → 2.6 |
| 784 global `fetch` | | `deps.fetch` (007b1) |
| 746 `rpcServer(network)` | | `deps.rpc` (007b1) |
| 806-825 `build` 3 attempts; 826-836 `base` | throw → `fail` | INFRA when before the case's first target request |
| 844 `loadRecords(CASES_DIR)` per run; 733 per `listCases` call | | loaded once per process (F9, 007b1) |
| 850-853 `movesFunds && settle === false` → `skip` | | record `side_effects.moves_testnet_funds` → CANNOT_ASSESS; dependants through `depends_on` |
| 857-865 `Skip` → skip, `Note` → note, other → fail | | SPEC 2.2, 2.5, 2.8 |
| 874-877 unscored rows | `skip` | CANNOT_ASSESS, `scored: false`; legacy `skip` |
| 879-889 `counts`, `passed` | | same formula plus "not void" (2.9) |
| none | | ADD: discovery `GET /supported` once (2.3), control run (2.7), 401/403, 429, `unknownOutcome`, `disputes` → UNDER_REVIEW |

## 5. HTTP status checked where no record has `expected.http` (spec review F4, F7)

No record carries `expected.http`. These are every status check in `suite.ts`; all become notes, with no effect on the verdict:

| Line | Check | Records |
|---|---|---|
| 182 (ER) | `< 500` | the 16 records of 3.4 |
| 197 (VO) | `=== 200` | `verify.accepts-valid`; `verify.is-read-only` (twice, 278 and 279) |
| 246 | `=== 200` | `supported.shape` |
| 511 | `< 500` | `settle.rejects-invalid` |
| 528 | `=== 200` | `settle.settles-valid` |
| 549 | `< 500` | `settle.rejects-replay` |
| 575 | `200 or 503` | `mesh.health.shape` |
| 588 | `=== 200` | `mesh.verify.issues-ref` |
| 604 | `< 500` | `mesh.verify.rejects-invalid` |
| 619 | `< 500` | `mesh.settle.unknown-ref` |
| 638 | `=== 200` | `mesh.settle.confirms` (step 2) |
| 657 | `< 500` | `mesh.settle.ref-single-use` |

Not checked today, and not to be added: 634 (`mesh.settle.confirms` step 1) and 671 (`mesh.health.last-settlement`).

After 007b, the status is read only for 401/403 (CANNOT_ASSESS) and 429 (RATE_LIMITED), SPEC 2.5.

## 6. Proposed split of 007b

Each step is one Red/Green/Review loop of about 100 changed lines of non-data code. Structural and behavioural changes stay apart (ENGINEERING section 4, step 4).

### 007b1: structural (no verdict change)

Files: `packages/conformance/src/suite.ts`, `packages/conformance/test/states.test.ts`.

- `runConformance(opts, deps?)`. Field names are proposals:
  - `deps.fetch` carries every target request;
  - `deps.rpc` replaces `rpcServer(network)` for every RPC call, including those made inside `buildExactPayment` and `isAuthorizationConsumed`;
  - `deps.records` replaces loading records from disk;
  - `deps.build` (optional) replaces `buildExactPayment`.
- Why `deps.build`: `buildExactPayment` also calls Horizon with the global `fetch` for the ledger-time estimate (`packages/stellar/src/network.ts:180-222`; it falls back to 5 s on any error). It also needs a simulation answer that carries an auth entry. A test that stays offline needs either `deps.build` or a stubbed global `fetch` plus a full simulation fake. Changing `packages/stellar` is out of scope.
- **F9 lands here:** records from the default directory are loaded once per process. `listCases` and `runConformance` without `deps.records` reuse them.

Acceptance:
- `sha256sum -c work/XST-007/tests.lock` passes, and `records.test.ts` and `records-review.test.ts` pass unchanged.
- With `deps` given and `globalThis.fetch` stubbed to throw, a run returns a report, and the stub was never called (test).
- No verdict change: the diff touches no `assert`, `Skip` or `Note` line (review check). The legacy `status` of each row equals the pre-change value for the same fake target (test against a fixed fake).
- F9: the default record set is the same object on every call; two `listCases` calls and one run do not reload it (test, by object identity).

### 007b2: states

Files: `packages/conformance/src/states.ts` (new), `suite.ts`, `test/states.test.ts`. Also `src/index.ts` (one export line), as a scope amendment.

Covers SPEC 2.1-2.5, 2.8 (the state rule only; per-item checks come in 007b4) and 2.9. **F8 lands here.**

Acceptance (all tests, through `runConformance` with fakes):
- `ResultState` has exactly the nine S3 values, and every row has exactly one (type plus test).
- The legacy mapping table of SPEC 2.9 holds for each state. `passed` follows 2.9. `packages/mesh` and `scripts/relay-mesh/e2e.ts` are unchanged and typecheck (`bash scripts/check.sh`).
- Unscored rows: CANNOT_ASSESS, `scored: false`; never PASS, FAIL or WARN.
- One `GET /supported` per run. A fake target listing no `stellar:testnet` exact kind gives NOT_APPLICABLE for the 21 records with `supported_kind`, and those records send nothing.
- 401 and 403: CANNOT_ASSESS with the reason. 429: RATE_LIMITED for that case. The rule for later cases is 007c.
- `--no-settle`: `settle.settles-valid` and `mesh.settle.confirms` are CANNOT_ASSESS (`not run: --no-settle`); their four dependants are CANNOT_ASSESS (`dependency not met`); no `/settle` with a valid payload is sent.
- **F8:** with `settle.settles-valid` tentative (via `deps.records`), `settle.rejects-replay` and `verify.rejects-settled` are CANNOT_ASSESS, the reason names `settle.settles-valid`, and they send no request.
- Precondition: with no signer listed, `verify.rejects.facilitator-as-source` is CANNOT_ASSESS and sends nothing.
- Our side fails before the first target request (`deps.build` or `deps.rpc` throws): INFRA_ERROR, and the case sent 0 requests.
- No response on `/verify`: three attempts, then INFRA_ERROR.
- A record with a non-empty `disputes` list: UNDER_REVIEW, no request.
- S6: a fake that changes only `invalidMessage`, `errorMessage`, mesh `reason` text and the error text gets the same states.

If this step goes well over 100 lines, split it after the `applies_if` and dependency parts.

### 007b3: control run, unknown settlement, command line

Files: `suite.ts`, `states.ts`, `cli.ts`, `test/states.test.ts`. If question 4 is approved, also `src/records.ts` and `test/loader.test.ts` for **N4**.

Acceptance (tests):
- RPC health fails: `void: true`, every row INFRA_ERROR (`run void: rpc health check failed`), and the target received 0 requests (count on `deps.fetch` by origin).
- The control fake fails one case: void, `voidReason` names that row, 0 target requests. A valid control: the target run goes ahead.
- A canary header in `opts.headers` never reaches the control.
- `--no-settle` control: still valid.
- No control given: `control: null`, not void.
- `/settle` with no response: INFRA_ERROR, sent exactly once, `unknownOutcome.nonceConsumed` equals the fake chain's answer, never FAIL, dependants not met.
- `settlement_pending` on `settle.settles-valid`: CANNOT_ASSESS plus `unknownOutcome`. The same reply with a non-empty `transaction` on `settle.rejects-invalid`: FAIL.
- CLI: `--control`, state tags, `RUN VOID` line, `no control run` line; exit codes 0, 1, 2.
- **N4:** a symlinked `*.yaml` in a temporary cases directory, pointing either inside or outside that directory, is unscored ("record file is not a regular file"), and its content is never parsed (the test points it at a file that would fail YAML parsing and checks the error is the symlink one).
- **N3:** no code (question 4). SPEC 1.5 records the limit.

### 007b4: alignment

Files: `suite.ts`, `test/states.test.ts`, `docs/relay-mesh/conformance.md` (pointer; see question 4 for the stale paragraph).

Every DIFF, DROP and ADD in sections 3-5 above. Each row gets `checks` (SPEC 2.8).

Acceptance (tests):
- For each of the 29 records, `checks[].item` equals the record's `expected.http` (if any), `body` and `chain` entries, verbatim and in order.
- For each record and each of its items, a fake that breaks only that item gives FAIL, and `detail` names that item.
- For each DROP in sections 3-5, a fake that changes only that observation keeps the state, and the change appears in `note` where the record lists it. These observations are: status code, `invalidReason` missing or different, `errorReason` missing, `payer` missing or different, `network` different, upper-case hash, payer as fee source, `areFeesSponsored` missing, no signer, an Optional field of another type (for example `"invalidReason": null`).
- `supported.shape` without `extensions`: FAIL. With `extensions: []`: PASS.
- A `transaction` that is not 64 hex characters: the `getTransaction` item is unmet and the fake RPC gets no `getTransaction` call.
- The run against the honest fake reaches PASS on every row, so `e2e.ts` stays green once the testnet run happens (that run is 007g evidence, not a 007b test).

Carried items:

| Item | Step | Acceptance |
|---|---|---|
| F8 `depends_on` on unscored ids (REVIEW-sec) | 007b2 | dependant CANNOT_ASSESS naming the dependency, no request (test) |
| F9 records re-read per `listCases` (REVIEW-sec) | 007b1 | same object on every call (test) |
| N3 check-then-read (REVIEW-sec-2) | none (question 4) | SPEC 1.5 known limit; listed in "cannot catch" |
| N4 symlinked record file (REVIEW-sec-2) | 007b3 (needs `records.ts`) | unscored, never parsed (test) |
| F4/F7 status and code-only checks (REVIEW-spec-2) | 007b4 | sections 3 and 5 tests |

## 7. Proposed scope amendments (the user approves)

1. `packages/conformance/src/index.ts` (007b2): one line, `export * from "./states.ts"`.
2. `packages/conformance/src/records.ts` and a new `packages/conformance/test/loader.test.ts` (007b3, N4). The locked record tests cannot take the new test.
3. `docs/relay-mesh/conformance.md` beyond a pointer (007b4). Lines 82-93 and the x402 rows 97-118 describe 1.0.0 rules: "an HTTP status below 500 ... and a non-empty reason string", "names the payer", "the hash is 64 hex characters", and so on. After 007b4 they are wrong. Proposal: replace them with a pointer to the records and SPEC section 2. The mesh rows 119-125 stay byte-identical, because the seven mesh records quote them.

## 8. Questions for the user

1. **Runs without a control.** `packages/mesh` (self-test, membership) and `e2e.ts` call `runConformance` with no control node. S4 says a control run comes first.
   - Proposed: the library allows a run without a control (`control: null`, SPEC 2.7). Such a report is never a scoreboard result, never XST-007 evidence and never shown on a scoreboard. The CLI says so on screen. 007f's third-party mode requires a control.
   - The alternative, requiring a control in every run, changes `packages/mesh` and `e2e.ts`. That needs a re-contract.
2. **`settlement_pending`.** x402 v2 section 9 lets a facilitator answer `/settle` with this non-terminal code; "the transaction may still confirm on chain".
   - Proposed: for `settle.settles-valid` this gives CANNOT_ASSESS with the chain read recorded, not FAIL (SPEC 2.6). It is the one place a reason code is read (SPEC 1.6), and it can only prevent a FAIL.
   - Without it, a facilitator using a code the spec allows would get FAIL.
3. **"Unreachable" (answer 6), made exact.**
   - Proposed: unreachable means no HTTP response at all, a `/settle` timeout included. That gives INFRA_ERROR plus the nonce record.
   - Any HTTP response is judged by the record. A 502 or 503 page from a proxy in front of the target, whose body does not parse, is FAIL on a MUST record. Reason: the records make status a note (007a, F4). Reading 5xx as "unreachable" would loosen every record. The 2-of-3 rule (S5, M8) handles one-off proxy errors.
4. **Scope amendments and N3.**
   - Approve the three amendments in section 7.
   - Proposed for N3: no code. The swap needs write access to the repository during a run, and that access already allows editing the snapshot or the record directly. SPEC 1.5 records the limit.
   - Also proposed: N4 is fixed, because a committed symlink would make reviewers read a link while the loader reads unreviewed content.

## 9. What these checks cannot catch (007b additions; added to the contract as item 21)

- **Suite bugs.** A check that throws while judging a response gives INFRA_ERROR, which can hide a FAIL. INFRA_ERROR counts in M but never in N (SPEC 2.9), so it cannot raise a score, but it can hide a miss.
- **Hash identity.** `settle.settles-valid` checks that the returned hash is a successful transaction and that our nonce is consumed. It does not check that this hash is the transaction that consumed the nonce. A facilitator that settles correctly but returns another successful hash passes.
- **Hang, then settle.** A facilitator that never answers `/settle` but settles anyway is INFRA_ERROR, not FAIL. Only the `unknownOutcome` record shows it, to a person.
- **Proxy errors.** A 5xx page from infrastructure in front of the target is FAIL for that case (question 3).
- **Chain lag.** A hash still `NOT_FOUND` after about 10 s of polling is FAIL. A slow RPC can cause this; S5 (M8) is the remedy.
- **Optional field types.** They are not checked (SPEC 2.8). A facilitator returning `"invalidReason": 42` is not FAIL.
- **`/supported` honesty.** A facilitator that lists no Stellar testnet kind gets NOT_APPLICABLE on 21 records, not FAIL. Only `passed` (false) and the counts show it.
- **No control.** Runs without a control (mesh service, `e2e.ts`) are not S4 runs (question 1).
- **Control health is checked once.** The control and RPC check prove health at the start only; this is already in the contract.

## 10. Not decided here (for the Lead)

- **Who starts the control node.** Answer 5 says the runner starts our reference node on loopback. 007c forbids `packages/conformance/src` from importing `@relay-mesh/facilitator`, so starting it must happen outside that package: a child process or a script. No sub-ticket lists that file yet. 007b takes a URL (`--control`).
- **The 007c gate and the control.** The 007c gate must let the loopback control through: either listed in `scoreboard/targets.yaml` as ours, or exempt as loopback (the 007c contract already proposes a loopback exemption for the mesh service).
- **`WARN` maps to legacy `pass`.** No `optional` record exists in M7, so this has no effect yet. I chose `pass` so that `passed` and `counts` stay consistent; the alternative is `skip`.
- **Out of scope; seen while reading:**
  - `packages/mesh/public/board.js:337` prints "CONFORMANT" / "NOT CONFORMANT", which is close to the banned "compliant". Board wording is out of scope for XST-007.
  - `ENGINEERING.md:116`, the reworded P4 row, has lost its table cells (`| P4 | ...`). The user edits that file by hand.
