<!-- SPDX-License-Identifier: Apache-2.0 -->
# Scoreboard specification

Status: section 1 drafted for XST-007a on 2026-12-07. Added the same day: level sources (1.3) after the user's rulings; allowed snapshots, quote minimum, report rows and suite version (1.5, 1.8, 1.9) after the 007a reviews. The user reviews it with the ticket. Sections 2-5 are placeholders filled by the later XST-007 sub-tickets.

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

`expected.http`, `expected.body` and `expected.chain` read only the HTTP status, parsed JSON fields and chain state (S6). `detail` and `note` text, `invalidMessage`, `errorMessage` and reason codes never feed a verdict: x402 v2 section 9 says message text is free-form, and the Stellar reason strings are not normative, so a different reason code is reported in `expected.notes`.

### 1.7 `security_rule`

Optional. Names the facilitator security rule (SR1-SR8, `ENGINEERING.md` section 6.4) that the record also checks. It does not change `profile`, `level` or `status`. A record may carry at most one value. How a failure on a tagged record is shown (`UNDER_DISCLOSURE`, S10) is defined in section 4.

### 1.8 Unscored records and report rows

A record is **unscored** when any of these holds:

1. it does not validate against `cases/schema.json`;
2. its file name is not `<id>.yaml`, or two records share an id;
3. `spec.snapshot` is not an allowed file for its profile after symlinks are resolved, `spec.quote` is not found in it, the quote fails the quote minimum, or `spec.quote_sha256` does not match (all in 1.5);
4. a `depends_on` id names no record;
5. its `status` is `tentative` or `deprecated`.

An unscored record is never run against the target and never yields `PASS`, `FAIL` or `WARN`.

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

**How an unscored row is shown in XST-007a.** Until the S3 states exist, results use the legacy states `pass | fail | skip`.
- An unscored row is `skip`, and its `detail` starts with `unscored: ` followed by the reason.
- A report passes only with no `fail` and no `skip`. So any unscored row makes `passed` false, the CLI exits non-zero and the mesh service does not accept the node.
- This is the cautious side: an unscored record can never produce a false PASS.
- XST-007b replaces this with the S3 states (section 2) and tests it through `runConformance`.

### 1.9 Suite version

`SPEC_VERSION` follows the rule at `packages/conformance/src/suite.ts:39-43`:
- **minor** when cases are added;
- **major** when a node that passed could start failing without changing its behaviour.

The 007a records are such a change: `supported.shape` now fails a node that omits the "Required" `extensions` field, a node that passed under 1.0.0. The suite version therefore becomes **2.0.0**, and the implementer changes the constant.

Records whose verdict rule changed in 2.0.0 carry `history.changed_in: ["2.0.0"]`. Only results from the same suite version are compared (S7).

The 2.0.0 verdict rules, the records' `expected` items, take effect with XST-007b, when the verdict code is brought in line with the records (contract ruling 13). Until then no conformance run is recorded, logged as evidence or shown anywhere.

## 2. Result states

Comes with XST-007b.

## 3. Target gate, User-Agent, budget and API key

Comes with XST-007c.

## 4. Security profile and the verify-only rule

Comes with XST-007e.

## 5. Run output

Comes with XST-007f.
