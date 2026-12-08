<!-- SPDX-License-Identifier: Apache-2.0 -->
# Scoreboard specification

Status: section 1 drafted for XST-007a on 2026-12-07. Added the same day: level sources (1.3) after the user's rulings; allowed snapshots, quote minimum, report rows and suite version (1.5, 1.8, 1.9) after the 007a reviews. Section 2 drafted for XST-007b on 2026-12-07, with small changes to 1.5, 1.6, 1.8 and 1.9, and approved by the user the same day (`work/XST-007/CONTRACT.md` item 17). On 2026-12-08 the `suite.ts` line citations in 1.9, 2.5, 2.7 and 2.8 were replaced by symbol names. Sections 3-5 are placeholders filled by the later XST-007 sub-tickets.

Scope: the conformance runner in `packages/conformance` and the records it runs. Testnet only, demo only, unaudited. Rules referenced here (S1-S13, SR1-SR8, P1-P8) are in `ENGINEERING.md` section 6.

## 1. Case records (rule S1)

### 1.1 Where records live

- One YAML file per case in `packages/conformance/cases/`. The file name is the record `id` followed by `.yaml`.
- Every record is validated against `packages/conformance/cases/schema.json`, written in JSON Schema **draft-07** (`$schema: http://json-schema.org/draft-07/schema#`) and checked with `ajv` 8 using its default (draft-07) class.
- The 29 cases that existed before XST-007 keep their ids (`supported.shape`, `verify.rejects.wrong-amount`, ...), because those ids appear in recorded evidence. New records use the appendix C form, `XS-<AREA>-<NNN>`; security records use `XS-SEC-SR<n>-<NN>`. An id is never reused; a change of meaning gets a new id (S7).

### 1.2 Fields

"Req." means the schema rejects a record without the field. Unknown top-level fields are rejected too.

| Field | Req. | Type and values | Meaning |
|---|---|---|---|
| `id` | yes | string: a legacy id (lowercase words joined by `.` or `-`) or `XS-...` | Stable case id; equals the file name without `.yaml` |
| `title` | yes | string | One line, what the case checks |
| `status` | yes | `active` \| `tentative` \| `deprecated` | See 1.4 |
| `profile` | yes | `core` \| `optional` \| `resilience` \| `security` \| `mesh` | See 1.4 |
| `spec` | yes | object | Where the requirement comes from; see below |
| `spec.doc` | yes | string | Repository and path of the document quoted, e.g. `x402-foundation/x402 specs/schemes/exact/scheme_exact_stellar.md` |
| `spec.commit` | yes | 40 lowercase hex characters | Commit of the repository named in `spec.doc` at which the quote was taken. For x402 documents this is the pin `90e3913076b8c5a4681ca80f3658ea0c13af1bee` |
| `spec.section` | yes | string | Heading path of the quoted clause in that document |
| `spec.level` | yes | `MUST` \| `SHOULD` \| `MAY` \| `NONE` | The level the record is scored at; see 1.3 |
| `spec.level_source` | yes | `keyword` \| `required-field` \| `endpoint-purpose` \| `none` | Where the level comes from; see 1.3 |
| `spec.quote` | yes | non-empty string | The clause, verbatim; see 1.5 |
| `spec.quote_sha256` | yes | 64 lowercase hex characters | Hash of `spec.quote`; see 1.5 |
| `spec.snapshot` | yes | repository-relative path, from a fixed set per profile | The local file the quote must be found in; see 1.5 |
| `spec.scheme_doc` | no | string | `specs/schemes/exact/scheme_exact_stellar.md@<commit>` when the case belongs to the Stellar `exact` scheme |
| `applies_if` | yes | object, at least one key | When the case applies; if false the result is `NOT_APPLICABLE` (section 2). Keys: `always: true`; `supported_kind: { x402Version, scheme, network }`, met when `GET /supported` lists that kind; `surface: x402-facilitator \| relay-mesh`, met when the run selected that surface |
| `depends_on` | no | list of record ids | Cases whose outcome this case reuses (a settled payment, a `settlement_ref`). Each id must name an existing record. If a dependency did not produce what is needed, the case cannot be assessed (section 2) |
| `preconditions` | no | list of strings | Other conditions the runner must meet before the case can be assessed |
| `inputs` | no | object, `randomize: [..]` | Inputs randomised per run (filled in by XST-007f) |
| `request` | yes | one step, or a list of steps | A step is `{ method: GET \| POST, path, body?, mutation? }`. `path` starts with `/`. `body` describes the body; `mutation` is the one thing changed from a valid request |
| `expected` | yes | object with at least one of `http`, `body`, `chain` | What decides the verdict; see 1.6 |
| `expected.http` | no | `{ status }` or `{ status_in: [..] }` or `{ status_below }` | HTTP status condition. Allowed only when a snapshot clause states it (1.3). At the pin no x402 clause, and no line of `docs/relay-mesh/conformance.md`, states an HTTP status, so no current record carries one |
| `expected.body` | no | list of strings | Conditions on parsed JSON fields |
| `expected.chain` | no | list of strings | Conditions on Stellar testnet state, read through RPC |
| `expected.notes` | no | list of strings | Observations that never feed a verdict |
| `expected.reference_reasons` | no | list of strings | Reason codes our reference implementation returns; a different or missing code is a note, never a verdict |
| `side_effects` | yes | `{ moves_testnet_funds: bool, facilitator_pays_fee: bool, max_cost_xlm? }` | What an honest target does when the case runs |
| `flake_policy` | yes | `{ attempts: int >= 1, spacing_seconds?, fail_if?, note? }` | Retry rule. In M7 every record has `attempts: 1`; the 2-of-3 rule (S5) comes with M8 |
| `evidence` | yes | non-empty list of strings | What the run records for this case (e.g. `request_sha256`, `response_status`, `response_body`, `tx_hash`, `ledger`, `rpc_endpoint`) |
| `history` | yes | `{ added_in, changed_in: [..], deprecated_in: string \| null }` | Suite versions |
| `sabotage_mock` | yes | `packages/conformance/test/mocks/sabotage/<id>.ts` | The mock broken in exactly one way that this case must catch (S2). The file is written by XST-007d |
| `disputes` | yes | list | Dispute records (S11, M8). Empty in M7 |
| `security_rule` | no | `SR1` ... `SR8` | See 1.7 |

### 1.3 Level and where it comes from

Every record says where its level comes from in `spec.level_source`. There are four sources:

| `level_source` | `level` | When | What the quote must hold (schema-enforced) |
|---|---|---|---|
| `keyword` | `MUST`, `SHOULD` or `MAY`, as written | The quote contains the keyword governing the checked behaviour (`MUST NOT` counts as `MUST`, `SHOULD NOT` as `SHOULD`) | The word `MUST`, `SHOULD` or `MAY` matching `level` |
| `required-field` | `MUST` | The record checks that a field is present (and of its type), and the quote is that field's row in a spec field table marked "Required". User ruling, 2026-12-07 (XST-007 contract, answer 11): a field marked "Required" counts as `MUST`, so a missing field is `FAIL` | A table cell reading `Required` |
| `endpoint-purpose` | `MUST` | The record checks that a facilitator endpoint does, for a valid request, what the spec says the endpoint is for; the quote is the sentence stating that purpose. User ruling, 2026-12-07 (answer 12), for `verify.accepts-valid` (`/verify`) and `settle.settles-valid` (`/settle`) only; any other use needs the user's approval | Nothing beyond 1.5 |
| `none` | `NONE` | The quote carries no keyword and neither ruling applies | Nothing beyond 1.5 |

Rules:

- `required-field` and `endpoint-purpose` both score as `MUST`.
- No record may claim `MUST` (or `SHOULD`, `MAY`) from `keyword` unless the quote holds that word.
- The level is never raised or lowered by any other interpretation. If the record checks something the quote does not say, the check is moved to `expected.notes`, or the record gets another clause.
- One exception, from the `required-field` ruling: any record may check that a response parses with its "Required" fields, and what a "Required" field's own table row defines (for example `transaction` is `""` when nothing was broadcast, x402 v2 5.3.2). The verdict item names that section.
- A field the spec marks "Optional" is never a verdict item: its absence is not a miss.
- HTTP status conditions follow the same rule. `expected.http` is allowed only when a snapshot clause states the status; otherwise the status goes to `expected.notes`.
- The pinned spec does not cite RFC 2119. The two non-keyword sources rest on the user's rulings, not on RFC 2119.

### 1.4 Status and profile

`status`:

- `active`: run and scored.
- `tentative`: listed, never scored. Used when no clause can be found for what the case checks; the record says why in a comment. The 30-day tentative period for new cases (S7) comes with M8.
- `deprecated`: not run; kept so its id is never reused.

`profile` (a scoring class, not the runner's `--profile` switch):

| Profile | Allowed `spec.level` | A miss is |
|---|---|---|
| `core` | `MUST` only (schema-enforced), from any of the three non-`none` sources | `FAIL` |
| `optional` | `SHOULD` or `MAY` only (schema-enforced) | `WARN` |
| `resilience` | any | defined when the first such record is added |
| `security` | any | defined in section 4 (XST-007e) |
| `mesh` | any | `FAIL`. These records test our own Relay Mesh API under `/x402/v1`, defined in `docs/relay-mesh/conformance.md`, not x402. They are never part of an x402 result |

A record with level `NONE` must be profile `mesh` or status `tentative` (schema-enforced). An x402 clause with no keyword and no ruling gives no ground to score.

Runner selection: `--profile x402` runs every record whose `profile` is not `mesh`; `--profile mesh` runs all records. This keeps the output of `pnpm conformance --list --profile mesh` equal to the full record set.

### 1.5 Snapshot, quote and hash

**Allowed snapshots.** `spec.snapshot` must name one of these files:

| Record profile | Allowed `spec.snapshot` | Also required |
|---|---|---|
| `core`, `optional`, `resilience`, `security` (x402 records) | `docs/scoreboard/spec-snapshot/x402-specification-v2.md` or `docs/scoreboard/spec-snapshot/scheme_exact_stellar.md` | `spec.commit` is the pin `90e3913076b8c5a4681ca80f3658ea0c13af1bee` |
| `mesh` | `docs/relay-mesh/conformance.md` | none |

- The schema enforces the path strings and the pin.
- The loader then resolves symlinks. It takes `realpath` of the repository root and of the root joined with `spec.snapshot`, following every symlink. The resolved snapshot must be a regular file and must equal the resolved root joined with the record's own `spec.snapshot` path. A symlink that leads to a different file, even another allowed one, fails.
- A snapshot that resolves anywhere else makes the record unscored: the record's own YAML, another document, or a path outside the repository.
- Paper-cited security records (XST-007e) extend this set only with the user's approval.
- Known limit (security review N3, XST-007b): the loader checks the path, then reads it. A file swapped in between by someone who can write to the repository during a run is not detected. That person could edit the snapshot or the record directly. `scripts/check.sh` checks the two snapshot copies against `docs/scoreboard/spec-snapshot/SHA256SUMS`.

**Quote.**
- `spec.quote` is copied character for character from `spec.snapshot`. The parsed string must occur as a contiguous substring of that file read as UTF-8 with LF line breaks. The quote may start after a list marker (`- `) or end before the rest of a line, but nothing inside the quoted span is changed: Markdown backticks, asterisks, table pipes and padding stay. A quote may span several consecutive lines; the lines are joined by a single LF, as in the file.
- In YAML the quote is written as a literal block scalar with the strip chomping indicator (`quote: |-`), so the parsed value has no trailing newline and needs no escaping.

**Quote minimum.** A quote holds whole lines or whole sentences, so a bare keyword or a fragment cannot score. A quote must:

1. **start at a boundary.** In the snapshot it starts at one of:
   - the start of a line;
   - the first character after a line's indentation and at most one list marker (`- `, `* `, `+ ` or digits followed by `. `);
   - the first character after a sentence end inside a line, i.e. after `.`, `!` or `?` followed by one space.
2. **end at a boundary.** It ends at the end of a line, or its last character is `.`, `!` or `?` and the next snapshot character is a space.
3. contain at least five whitespace-separated words;
4. contain no Markdown heading: no line of the quote starts with `#` after its indentation.

How it is checked:
- The loader checks 1 and 2: for each index at which the quote occurs in the snapshot, it tests the characters just before and just after that occurrence. The quote meets the rule if at least one occurrence passes both.
- The schema checks 3 and 4.
- A quote that fails any of the four makes the record unscored.

**Hash.**
- `spec.quote_sha256` is the lowercase hexadecimal SHA-256 of the UTF-8 bytes of the **parsed** `spec.quote` value, exactly as parsed: no trailing newline added, no whitespace trimmed, no Unicode normalisation.
  - Shell: `printf '%s' "$quote" | sha256sum`, with `$quote` holding the parsed value.
  - Node: `createHash("sha256").update(quote, "utf8").digest("hex")`.
- A hash proves the quote matches the snapshot. It does not show that upstream has not changed since the pin.

### 1.6 What a verdict may read

`expected.http`, `expected.body` and `expected.chain` read only the HTTP status, parsed JSON fields and chain state (S6). `detail` and `note` text, `invalidMessage`, `errorMessage` and reason codes never feed a verdict: x402 v2 section 9 says message text is free-form, and the Stellar reason strings are not normative, so a different reason code is reported in `expected.notes`. One exception, in 2.6: the code `settlement_pending`, which x402 v2 section 9 defines, can only turn a would-be `FAIL` into `CANNOT_ASSESS`, never into `PASS`. Section 2.8 says exactly how each verdict item is read.

### 1.7 `security_rule`

Optional. Names the facilitator security rule (SR1-SR8, `ENGINEERING.md` section 6.4) that the record also checks. It does not change `profile`, `level` or `status`. A record may carry at most one value. How a failure on a tagged record is shown (`UNDER_DISCLOSURE`, S10) is defined in section 4.

### 1.8 Unscored records and report rows

A record is **unscored** when any of these holds:

1. it does not validate against `cases/schema.json`;
2. its file name is not `<id>.yaml`, or two records share an id;
3. `spec.snapshot` is not an allowed file for its profile after symlinks are resolved, `spec.quote` is not found in it, the quote fails the quote minimum, or `spec.quote_sha256` does not match (all in 1.5);
4. a `depends_on` id names no record;
5. its `status` is `tentative` or `deprecated`;
6. its file in `cases/` is a symbolic link, or is not a regular file. The loader checks this with `lstat` before it reads the file, and never parses such a file (security review N4, XST-007b). Reason: git stores a symlink as a link, so a reviewed diff would not show the content the loader reads.

An unscored record is never run against the target and never yields `PASS`, `FAIL` or `WARN`.

A record whose `depends_on` names an unscored record is itself scored. Its dependency is not met, so it is `CANNOT_ASSESS` (2.4; security review F8).

**Which rows a report has.** The cases coded in `packages/conformance/src/suite.ts` decide the rows, so no coded case can drop out of a report silently.

- **Coded cases.** A run with `--profile x402` has one row for every case coded with suite profile `x402`. A run with `--profile mesh` has one row for every coded case. Each row is present whatever the state of its record.
- **When a coded case is scored.** Only when it has a record that is valid and `active`, and whose `profile` agrees with the code: `mesh` for a mesh-coded case, any other profile for an x402-coded case.
- **When it is not.** Otherwise its row is unscored, with one of these reasons:
  - no record;
  - record invalid, with the first error;
  - record tentative;
  - record deprecated;
  - record profile `<p>` does not match the suite profile `<q>`.
- **A record with no coded case** is listed as unscored ("no code for this record"). It is listed only in reports whose selection (1.4) includes its profile. If its profile cannot be read, it is listed in every report.

Two consequences:
- An unscored record appears only in reports for its own profile: a mesh record never adds a row to an x402 report.
- A coded case never disappears, whether its record is deleted, deprecated or relabelled.

**How an unscored row is shown.** Its state is `CANNOT_ASSESS` with `scored: false`, and its `detail` starts with `unscored: ` followed by the reason (2.2). In the legacy view (2.9) it is `skip`, so any unscored row makes `passed` false, the CLI exits non-zero and the mesh service does not accept the node. This is the cautious side: an unscored record can never produce a false PASS. XST-007b tests it through `runConformance`.

### 1.9 Suite version

`SPEC_VERSION` follows the rule in the comment above `SPEC_VERSION` in `packages/conformance/src/suite.ts`:
- **minor** when cases are added;
- **major** when a node that passed could start failing without changing its behaviour.

The 007a records are such a change: `supported.shape` now fails a node that omits the "Required" `extensions` field, a node that passed under 1.0.0. The suite version therefore becomes **2.0.0**, and the implementer changes the constant.

Records whose verdict rule changed in 2.0.0 carry `history.changed_in: ["2.0.0"]`. Only results from the same suite version are compared (S7).

The 2.0.0 verdict rules, the records' `expected` items, take effect when step 007b4 lands and the verdict code follows the records (2.10; contract ruling 13). Until then no conformance run is recorded, logged as evidence or shown anywhere. The record edits made with XST-007b belong to 2.0.0, which no recorded run has used yet, so the suite version stays 2.0.0.

## 2. Result states (rules S3, S4, S6)

Drafted for XST-007b. Names of report fields in this section (`state`, `scored`, `checks`, `unknownOutcome`, `void`, `voidReason`, `control`, `states`) are ours, proposed here; they are not x402 names.

### 2.1 The nine states

Every report row has exactly one `state`:

| State | When |
|---|---|
| `PASS` | The case ran and every verdict item of its record was met (2.8) |
| `FAIL` | A verdict item was missed, on a `core` record (level `MUST`) or a `mesh` record |
| `WARN` | A verdict item was missed, on an `optional` record (level `SHOULD` or `MAY`) |
| `NOT_APPLICABLE` | The record's `applies_if` is false for this target and run (2.3) |
| `CANNOT_ASSESS` | The case could not be judged, and the reason is not a miss: the row is unscored, the target refused with 401 or 403, `applies_if` could not be evaluated, a dependency or precondition was not met, `--no-settle` was set, or a settlement outcome is unknown (2.2-2.6). `detail` gives the reason |
| `INFRA_ERROR` | Our side failed, or the target sent no HTTP response: the run is void, an RPC read or payment build failed, or a request got no response (2.5, 2.7) |
| `RATE_LIMITED` | The target answered HTTP 429 to a request of the case (2.5) |
| `UNDER_REVIEW` | The record has a dispute (2.2) |
| `UNDER_DISCLOSURE` | A security failure kept private. Set only by section 4 (XST-007e); nothing in this section sets it |

- `PASS`, `FAIL` and `WARN` are verdicts. Only a scored row whose case ran can have one.
- A `resilience` record does not exist yet; the first one defines its miss state (1.4). A `security` record's miss state is defined in section 4.
- No row is ever dropped. "Skipped" and "unreachable" rows stay in the report with their state and reason (S3).

### 2.2 How a row's state is decided

For each row, the runner applies the first rule below that holds. Rules 1-7 send nothing to the target for that case.

1. **The run is void** (2.7): `INFRA_ERROR`, `detail` = `run void: <voidReason>`.
2. **The row is unscored** (1.8): `CANNOT_ASSESS`, `scored: false`, `detail` = `unscored: <reason>`. Every other row has `scored: true`.
3. **The record's `disputes` list is not empty:** `UNDER_REVIEW`. In M7 no record has a dispute, and such a case is not run. How disputed cases are run and counted comes with M8 (S11).
4. **`applies_if` is false** (2.3): `NOT_APPLICABLE`. When `applies_if` cannot be evaluated, the row takes the state given in 2.3.
5. **`--no-settle` is set and the record has `side_effects.moves_testnet_funds: true`:** `CANNOT_ASSESS`, `detail` = `not run: --no-settle`.
6. **A `depends_on` id is not met** (2.4): `CANNOT_ASSESS`, `detail` = `dependency not met: <id> (<its state, or its unscored reason>)`.
7. **A precondition the runner can check before sending is not met** (2.4): `CANNOT_ASSESS`, `detail` = `precondition not met: <the record's precondition text>`.
8. **Otherwise the case runs.** Its state comes from 2.5, 2.6 and 2.8.

### 2.3 `applies_if`

Every key in `applies_if` must hold (logical AND).

- `always: true` always holds.
- `surface: x402-facilitator` holds in every run. `surface: relay-mesh` holds in a `--profile mesh` run. A `--profile x402` run never selects a `mesh` record (1.4).
- `supported_kind: { x402Version, scheme, network }` holds when both are true:
  - the run's network equals `network`;
  - the `kinds` array of the run's discovery response has an element whose `x402Version` (a JSON number), `scheme` and `network` (JSON strings) equal the three values exactly.

**Discovery response.** The runner sends `GET /supported` once, before any other request to the target, whatever the state of the `supported.shape` record. `supported.shape` is judged on that same response; no second `GET /supported` is sent.

**When `applies_if` cannot be evaluated.** A row that needs the discovery response takes:
- `INFRA_ERROR` when the discovery request got no HTTP response;
- `RATE_LIMITED` when it got 429;
- `CANNOT_ASSESS` when it got 401 or 403;
- otherwise, when the body is not a JSON object with a `kinds` array: `CANNOT_ASSESS`, `detail` = `applies_if not evaluable: /supported has no kinds array`.

**Signers.** The facilitator's signers are the string elements of the arrays listed in the discovery response's `signers` object under the run's network or `stellar:*`. They are read whatever the state of `supported.shape`. They feed preconditions and notes only, never a verdict.

### 2.4 Dependencies and preconditions

- A `depends_on` id is **met** when that case ran earlier in this run and its state is `PASS`.
- It is **not met** in every other case. That includes: any other state; a dependency whose record is unscored (security review F8); a dependency placed later in suite order.
- From a met dependency, the runner keeps only what the dependent needs:
  - from `settle.settles-valid`, the payload it settled;
  - from `mesh.settle.confirms`, the `settlement_ref` it used and the time it sent its settle request.
- `preconditions` are checked as soon as the runner can:
  - A precondition about state known before sending (for example "at least one signer listed") is checked before the case's first request, under rule 7 of 2.2.
  - A precondition about a response (for example `verify.is-read-only` step 1) is checked when that response arrives. If it is not met, the case is `CANNOT_ASSESS`, `detail` = `precondition not met: <text>`, and no later step of the case is sent.

### 2.5 Failures that are not a miss

While a case runs, the earliest of failures 1-4 to happen ends it, and nothing more is sent for that case. Failure 5 does not end it.

1. **Our side fails before the case's first request to the target.** Examples: an RPC read, building or signing the test payment, a payer account that cannot pay. State `INFRA_ERROR`, `detail` = `before first target request: <step>`. The target received nothing for this case.
2. **A request to the target gets no HTTP response.** This covers DNS, connection and TLS failures, a reset, and no response within the request timeout. State `INFRA_ERROR`, `detail` = `no response from target: <METHOD> <path>`. Contract answer 6: an unreachable target is never blamed on the target.
   - Read-only requests (`GET`, and `POST` to a path ending in `/verify`) are retried up to two more times, 1 s and then 2 s apart, before this state is given, as `ctx.call` in `runConformance` (`suite.ts`) does today.
   - A settle request (`POST` to a path ending in `/settle`) is sent once and never retried (P1, P2). See 2.6.
   - The runner tells a missing response apart by the error's type (the request promise rejected, or the timeout signal fired), never by message text.
3. **The target answers 429.** State `RATE_LIMITED`. The request is not retried. What happens to the cases not yet sent is section 3 (XST-007c).
4. **The target answers 401 or 403.** State `CANNOT_ASSESS`, `detail` = `target refused: HTTP <status>`.
5. **Our side fails after a response.** For example, an RPC read for a chain item fails. The items it prevented are "not evaluated" (2.8); the other items are still evaluated.

A value taken from the target's response is checked by the runner before it goes to RPC. A `transaction` or `soroban_tx_hash` that is not 64 hexadecimal characters names no transaction: its chain item is unmet, and no RPC call is made. The runner lowercases a valid hash before the call. So a response cannot turn a miss into `INFRA_ERROR`.

Every item check accepts any JSON value without throwing. A check that throws is a suite bug: its item is "not evaluated".

### 2.6 Settlement outcome unknown (P1, P3)

A settle request whose outcome is unknown is never `FAIL`. It is never sent again, and its payment is never re-signed. The outcome is unknown in two cases:

1. **No HTTP response** to the settle request: `INFRA_ERROR` (2.5).
2. **`settlement_pending`.** This applies only to a record whose body items include `success == true` (today `settle.settles-valid`). The response parses as SettleResponse (2.8), `success` is `false`, and `errorReason` is `settlement_pending`. State `CANNOT_ASSESS`, `detail` = `settlement outcome unknown: settlement_pending`. x402 v2 section 9 (`x402-specification-v2.md:612`) says of this code: "Facilitators MAY return this **non-terminal** code — the transaction may still confirm on chain." This is the one place a reason code is read (1.6).

In both cases, the runner then reads the chain once and records the result in the row's `unknownOutcome`:

| Field | Value |
|---|---|
| `cause` | `no-response` or `settlement_pending` |
| `nonceConsumed` | `true` or `false`: whether the payer's authorization nonce of the payment sent is consumed. `null` if the RPC read failed |
| `checkedAtLedger` | latest ledger when the nonce was read, or `null` |
| `expirationLedger` | the expiration ledger of the payment's authorization entry. After it, a missing nonce proves nothing (P3) |
| `transaction` | the hash in a `settlement_pending` response, or `null` |
| `transactionStatus` | `getTransaction`'s status for that hash, or `null` |

`unknownOutcome` is evidence for a person to read. It never changes the state. A case with an unknown outcome does not meet any dependency (2.4).

A record whose body items expect `success == false` (`settle.rejects-invalid`, `settle.rejects-replay`) judges a `settlement_pending` response by its items, like any other response.

### 2.7 Control run (S4)

The run goes in this order: RPC health check, then the control run, then the target. If the health check or the control run fails, the run is **void**.

- **RPC health check.** The runner makes three `getLatestLedger` calls on the run's RPC, the health samples `runConformance` (`suite.ts`) already takes. Each must return an answer; the RPC client's own retries on transport errors still apply. If any call fails, the run is void, `voidReason` = `rpc health check failed`.
- **Control run.** The same runner, run with `--profile x402` against `control.target`: our reference node, started on loopback with throwaway testnet keys (contract answer 5). It uses the run's payer, payTo, asset, amount, network, RPC and `--no-settle` setting. Headers meant for the target, such as an API key, are never sent to the control.
- **The control run is valid** when it is not void and both hold:
  - every scored row is `PASS` or `WARN`, or is `CANNOT_ASSESS` only because of `--no-settle` (directly, or through `depends_on`);
  - at least one row is `PASS`.
- If the control run is not valid, the run is void, `voidReason` = `control run not valid: <id of the earliest bad row> <its state>`.
- **A void run** sends no request to the target at all, discovery included. Every row of the report is `INFRA_ERROR` with `detail` = `run void: <voidReason>`, and `void` is `true`. A payer that is not funded is caught here, because the control run uses the same payer.
- The control's own report is kept in the target report's `control` field.
- **A run without a control** (no `control.target` given) has `control: null`. Nothing is voided on that account, but such a report is not a scoreboard result. It is never recorded as XST-007 evidence or shown on a scoreboard. (User ruling, `work/XST-007/CONTRACT.md` item 18, 2026-12-07.)

### 2.8 Verdict items

- A record's verdict items are its `expected.http`, `expected.body` and `expected.chain` entries, in that order. Nothing else can produce `PASS`, `FAIL` or `WARN`. `expected.notes`, `expected.reference_reasons` and every other observation go to the row's `note` only.
- Each item is **met**, **unmet** or **not evaluated**. The row lists every item in `checks`, in record order: `{ kind: "http" | "body" | "chain", item: <the record's text, verbatim>, met: true | false | null }`.
- The state follows from the items:
  - any item unmet: `FAIL` (`core` or `mesh` record) or `WARN` (`optional` record), even if another item was not evaluated;
  - else, any item not evaluated: `INFRA_ERROR`, `detail` = `not evaluated: <item>`;
  - else `PASS`.
- `detail` of a `FAIL` or `WARN` row names the earliest unmet item.
- Items read only the HTTP status (only an `expected.http` item may), the parsed JSON fields of the target's responses, and Stellar testnet state read through RPC. They never read `detail`, `note`, `invalidMessage`, `errorMessage` or a reason code (1.6). A target that changes only its message text gets the same states (S6).
- The HTTP status is read in three places only: `expected.http` items, 401/403 and 429 (2.5). No record carries `expected.http` at the pin (1.2), so elsewhere a status is a note.

What the shared item texts mean:

| Item text | Met when |
|---|---|
| `parses as VerifyResponse (x402 v2 5.4.2)` | The body is a JSON object and `isValid` is a JSON boolean. That is the only field 5.4.2 marks "Required". The Optional fields (`invalidReason`, `invalidMessage`, `payer`, `extensions`, `extra`) are not checked, present or absent, whatever their type (1.3) |
| `parses as SettleResponse (x402 v2 5.3.2)` | The body is a JSON object, `success` is a boolean, and `transaction` and `network` are strings: the "Required" fields of 5.3.2. The Optional fields (`errorReason`, `errorMessage`, `payer`, `amount`, `extensions`) are not checked |
| `kinds is an array`, `extensions is an array` | The field is a JSON array. Its elements are not checked |
| `signers is an object` | The field is a JSON object (not an array, not `null`). Its values are not checked |
| `parses as the mesh ... response ...`, and `mesh.health.shape`'s field item | The body passes the matching schema in `packages/protocol/src/schemas.ts` (`meshVerifyResponseSchema`, `meshSettleResponseSchema`, `meshHealthResponseSchema`). Those schemas implement the shapes in `docs/relay-mesh/conformance.md`, our own API |
| An item starting `step N:` | It reads the response to the record's Nth request step |
| A chain item naming `getTransaction(<hash>)` | `getTransaction` reports `SUCCESS`, polled up to 10 more times, 1 s apart, while `NOT_FOUND` (as `assertSettledOnChain` in `suite.ts`). A hash that is not 64 hex characters is unmet (2.5) |
| `... nonce ... is consumed` / `is not consumed` | The ledger entry for the payer's authorization nonce of that payment exists / does not exist (`isAuthorizationConsumed`) |

A body that is not JSON parses as nothing, so every body item on it is unmet.

### 2.9 Report fields and the legacy view

New fields on each row (`CaseResult`): `state`, `scored`, `checks` (from step 007b4), `unknownOutcome` (only when 2.6 applies). Kept unchanged: `id`, `title`, `requirement`, `status`, `detail`, `note`, `durationMs`.

New fields on the report (`ConformanceReport`): `void`, `voidReason` (`null` unless void), `control` (the control's report, or `null`), `states` (a count for each of the nine states). Kept unchanged: `specVersion`, `target`, `profile`, `network`, `startedAt`, `finishedAt`, `passed`, `counts`, `cases`, `transactions`, `conditions`.

**Legacy view.** `status` and `counts` keep their `pass | fail | skip` values, so `packages/mesh` and `scripts/relay-mesh/e2e.ts` run unchanged:

| `state` | legacy `status` |
|---|---|
| `PASS`, `WARN` | `pass` |
| `FAIL` | `fail` |
| `NOT_APPLICABLE`, `CANNOT_ASSESS`, `INFRA_ERROR`, `RATE_LIMITED`, `UNDER_REVIEW`, `UNDER_DISCLOSURE` | `skip` |

- `detail` holds the reason for every state except `PASS`. Section 4 decides what an `UNDER_DISCLOSURE` row's `detail` and `note` may hold.
- `counts` counts the legacy `status` values.
- **`passed`** is true when the run is not void, `counts.fail` is 0 and `counts.skip` is 0. In other words, every row is `PASS` or `WARN`. This is the 007a rule (1.8), kept on the cautious side: the mesh service admits a node on `passed`, so a node whose every case is `NOT_APPLICABLE` (it lists no Stellar testnet kind) must not pass.
- One change the mesh service and `e2e.ts` will see: an RPC failure at the start no longer throws. It returns a void report with `passed: false`.

**Counting (used from M8, S13).** N is the number of `PASS` rows. M is the number of scored rows whose state is not `NOT_APPLICABLE` or `UNDER_REVIEW`. So `INFRA_ERROR`, `CANNOT_ASSESS` and `RATE_LIMITED` rows count in M but never in N. A void run has no N or M.

### 2.10 Verdicts follow the records (contract ruling 13)

Every case's verdict follows exactly its record's verdict items:
- every item is checked and listed in `checks`;
- no check that the record lists as a note, or does not list at all, can change `PASS`, `FAIL` or `WARN`. Such checks may add to `note`.

The item-by-item comparison of the records with `suite.ts` is in `work/XST-007/SPEC-007b-notes.md`. This takes effect with step 007b4. Until then no conformance run is recorded, logged as evidence or shown anywhere (1.9).

### 2.11 Command line

- `--control <url>` names the control target (2.7).
- Each row prints its `state`. The summary prints a count for each state. A void run prints `RUN VOID: <voidReason>`. A run without a control prints `no control run: not a scoreboard result`.
- Exit codes are unchanged: 0 when `passed`, 1 otherwise, 2 for a usage or setup error (for example `payTo` equal to the payer), which produces no report.

## 3. Target gate, User-Agent, budget and API key

Comes with XST-007c.

## 4. Security profile and the verify-only rule

Comes with XST-007e.

## 5. Run output

Comes with XST-007f.
