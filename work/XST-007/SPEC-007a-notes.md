# XST-007a: spec and case-record notes (Spec owner, 2026-12-07)

Files: `docs/scoreboard/SPEC.md` (section 1; sections 2-5 are placeholders), `packages/conformance/cases/schema.json` (JSON Schema draft-07), 29 records `packages/conformance/cases/<id>.yaml`.

This file holds no results about other teams (S10); they are kept in `.cache/scoreboard/private/`.

## 1. Hashes

- The Lead filled all 29 hashes, including the two re-quoted after rulings 11 and 12 (`verify.accepts-valid`, `settle.settles-valid`), and checked them independently.
- After the 007a reviews, one record quoted a changed clause, `settle.rejects-invalid`. Its hash was reset to `PENDING`, and the Lead has since refilled it. No hash is pending now.
  - The quote now keeps the `NOTE: ` label, so it starts right after the list marker, as the quote minimum in SPEC 1.5 requires.
  - New quote: "NOTE: `/settle` MUST perform full verification independently and MUST NOT assume prior verification." This is verbatim at `scheme_exact_stellar.md:35`.
- No other quote or hash was touched.

Refill: run the same command as before, from the repository root. It replaces only the `PENDING` lines and throws an error on any file without exactly one.

```bash
set -o pipefail
cd packages/conformance && node --input-type=module -e '
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { parse } from "yaml";
for (const f of readdirSync("cases").filter((f) => f.endsWith(".yaml"))) {
  const p = "cases/" + f, t = readFileSync(p, "utf8");
  if (!t.includes("quote_sha256: PENDING")) continue;
  const q = parse(t).spec.quote;
  const h = createHash("sha256").update(q, "utf8").digest("hex");
  if (t.split("quote_sha256: PENDING").length !== 2) throw new Error(p);
  writeFileSync(p, t.replace("quote_sha256: PENDING", "quote_sha256: " + h));
  console.log(h, f);
}'
```

`check-claims` and `check-links` were re-run by the Lead on 2026-12-07 after the last spec edits: both exit 0.

## 2. Quote and level rules (SPEC sections 1.3 and 1.5)

Quote and hash (unchanged):
- The quote is a contiguous substring of `spec.snapshot`, stored as `|-`.
- `quote_sha256` is the lowercase hex SHA-256 of the UTF-8 bytes of the parsed value. Nothing is added, trimmed or normalised.

Level: every record carries `spec.level_source`, which the schema requires and checks.

| `level_source` | Scores as | Schema check |
|---|---|---|
| `keyword` | the keyword the quote holds | the quote must contain the word matching `level` (`MUST`, `SHOULD` or `MAY`) |
| `required-field` | `MUST` | the quote must contain a `Required` table cell (user ruling 11) |
| `endpoint-purpose` | `MUST` | none beyond the quote rule; allowed for `verify.accepts-valid` and `settle.settles-valid` only (user ruling 12); any other use needs the user |
| `none` | level `NONE` | only for profile `mesh` or status `tentative` |

Other schema rules:
- `core` requires level `MUST`.
- `optional` now allows only `SHOULD` or `MAY`; the old rule that forced `NONE` to `optional` is gone.

Section 1.3 also allows one exception. Any record may check that a response parses with its "Required" fields, and what a "Required" field's own row defines. Example: `transaction == ""` in `settle.rejects-invalid`, from x402 v2 5.3.2.

Rules added after the 007a reviews (SPEC 1.5, 1.8, 1.9):

- **Allowed snapshots (review F1).**
  - x402 profiles may use only the two files in `docs/scoreboard/spec-snapshot/`, and their `spec.commit` must be the pin.
  - `mesh` records may use only `docs/relay-mesh/conformance.md`.
  - The schema enforces the strings and the pin.
  - The loader resolves the root and the snapshot with `realpath`. The result must be a regular file equal to the resolved root joined with an allowed path.
- **Quote minimum (review F1),** so a bare keyword cannot score:
  1. start at a line start, after indentation plus at most one list marker, or after a sentence end ("`.`/`!`/`?` + space");
  2. end at a line end, or on a sentence end followed by a space;
  3. at least five words;
  4. no Markdown heading line.

  The loader checks 1 and 2, testing the characters around each occurrence; the schema checks 3 and 4. All 29 current quotes meet the rule (checked by hand against the snapshot lines). `settle.rejects-invalid` met it only after its quote was widened.
- **Report rows (spec F2, F3; sec F7).**
  - The coded cases in suite.ts decide the rows. Each coded case in the run's selection gets exactly one row, whatever its record's state.
  - It is scored only with a valid, `active` record whose profile agrees with the code. Otherwise the row is unscored, with a reason: no record, invalid, tentative, deprecated, or profile mismatch.
  - A record with no coded case appears only in reports whose selection includes its profile, or in every report if its profile is unreadable.
  - In 007a an unscored row is `skip` with `detail` starting `unscored: `, so `passed` is false. 007b replaces this with the S3 states.
- **`expected.http` (spec F4).** Allowed only when a snapshot clause states the status.
- **Suite version (spec F5).**
  - The rule at `packages/conformance/src/suite.ts:39-43` makes this a major change, because `supported.shape` can now fail a node that passed under 1.0.0. SPEC 1.9 says `SPEC_VERSION` becomes **2.0.0**; the implementer changes the constant.
  - 28 records whose verdict rule changed carry `history.changed_in: ["2.0.0"]`: the 22 x402 records and the 6 mesh records whose HTTP condition moved to notes (`mesh.settle.confirms` also accepts upper-case hex). `mesh.health.last-settlement` is unchanged.

## 3. Records

| id | profile | level | source | security_rule | clause (snapshot) |
|---|---|---|---|---|---|
| supported.shape | core | MUST | required-field | | v2 7.3.1 field table (3 rows) |
| verify.accepts-valid | core | MUST | endpoint-purpose | | v2 7.1 purpose sentence |
| verify.is-read-only | core | MUST | keyword | | v2 7.1 |
| verify.rejects.x402-version | core | MUST | keyword | | exact rule 1 |
| verify.rejects.scheme | core | MUST | keyword | | exact rule 1 |
| verify.rejects.network-mismatch | core | MUST | keyword | | exact rule 1 |
| verify.rejects.malformed-transaction | core | MUST | keyword | | exact rule 2 (1 operation) |
| verify.rejects.multiple-operations | core | MUST | keyword | SR8 | exact rule 2 |
| verify.rejects.wrong-function | core | MUST | keyword | | exact rule 2 |
| verify.rejects.wrong-asset | core | MUST | keyword | SR1 | exact rule 2 |
| verify.rejects.wrong-recipient | core | MUST | keyword | SR1 | exact rule 2 |
| verify.rejects.wrong-amount | core | MUST | keyword | SR1 | exact rule 2 |
| verify.rejects.unsigned-authorization | core | MUST | keyword | SR2 | exact rule 3 |
| verify.rejects.forged-signature | core | MUST | keyword | SR2 | exact rule 3 |
| verify.rejects.tampered-arguments | core | MUST | keyword | SR2 | exact rule 5 (simulation succeeds) |
| verify.rejects.expiration-too-far | core | MUST | keyword | SR3 | exact rule 3 |
| verify.rejects.sub-invocations | core | MUST | keyword | SR8 | exact rule 3 |
| verify.rejects.facilitator-as-source | core | MUST | keyword | SR8 | exact rule 4 |
| settle.rejects-invalid | core | MUST | keyword | SR1 | exact flow step 10 |
| settle.settles-valid | core | MUST | endpoint-purpose | SR4 | v2 7.2 purpose sentence |
| settle.rejects-replay | core | MUST | keyword | SR5 | exact rule 5 (re-simulate) |
| verify.rejects-settled | core | MUST | keyword | SR5 | exact rule 5 (re-simulate) |
| mesh.health.shape | mesh | NONE | none | | relay-mesh conformance.md, Cases |
| mesh.verify.issues-ref | mesh | NONE | none | | same |
| mesh.verify.rejects-invalid | mesh | NONE | none | | same |
| mesh.settle.unknown-ref | mesh | NONE | none | | same |
| mesh.settle.confirms | mesh | NONE | none | | same |
| mesh.settle.ref-single-use | mesh | NONE | none | | same |
| mesh.health.last-settlement | mesh | NONE | none | | same |

Totals:
- Profiles: core 22, optional 0, mesh 7.
- Levels: MUST 22, NONE 7.
- Level sources: keyword 19, required-field 1, endpoint-purpose 2, none 7.
- Status: active 29, tentative 0.
- Tags: 14 records carry `security_rule`, as in the contract table.

Mesh records quote our own `docs/relay-mesh/conformance.md` at commit `ecc74e96f74ceb7aea8aa28ff9882409fcdc9fe2`, not x402.

## 4. Verdict changes against the recorded third-party run

Kept private (S10; contract 007g: no third-party verdicts in tracked files). Stored outside git in `.cache/scoreboard/private/`.

## 5. Where suite.ts is stricter than the pinned spec (records follow the spec)

They change verdicts for facilitators that behave as described.

1. **Missing reason codes.** A rejection with no `invalidReason` (15 `verify.rejects.*` cases and `verify.rejects-settled`), or with no `errorReason` (`settle.rejects-invalid`), is now a note, not a FAIL. Both fields are Optional (v2 5.4.2, 5.3.2).
2. **`payer`.** A payer value that differs from the paying account is now a note in `verify.accepts-valid` and `settle.settles-valid`, and is not checked in `verify.is-read-only`. The field is Optional, and the quoted purpose sentences do not mention it.
3. **`supported.shape` extras.** `kind.extra.areFeesSponsored` and "a signer for this network" are notes. No clause requires either in `/supported`. The SupportedKind fields lie outside the quote and are not verdict items either.
4. **`settle.settles-valid`, new in this update.** These checks are now notes, because the `/settle` purpose sentence does not make them (SPEC 1.3):
   - the hash format;
   - the `network` value;
   - "the payer is not the transaction or fee-bump source".

   The verdict rests on `success == true`, the transaction found SUCCESS on chain and the payer's nonce consumed. A hash that cannot be found on chain still fails.
   - Effect: a facilitator reporting a wrong `network` string or an upper-case hash no longer fails.
   - The source and fee-payer check is mostly moot: the payer signs only auth entries, so it cannot become the source or fee source without signing the envelope.
   - The Lead may prefer to keep these items as verdict items under a second clause. That needs a multi-clause record design (open problem 7).
5. **Transaction hash in `mesh.settle.confirms`.** Upper-case hex is accepted; suite.ts accepts lower case only.
6. **`verify.is-read-only` precondition.** The first `/verify` accepting the payment is a precondition. A facilitator that rejects the payment gets CANNOT_ASSESS, not FAIL; `verify.accepts-valid` now covers that miss in the core score.
7. **`verify.rejects.facilitator-as-source`.** It needs only a signer to be listed. It no longer depends on `supported.shape` passing.
8. **HTTP status conditions moved to notes (review F4).**
   - Why: no clause in either pinned snapshot states an HTTP status for a facilitator response. Section 4 of the core spec leaves status codes to the transport, and `specs/transports-v2/http.md` is not in the snapshot.
   - All 22 x402 conditions moved to `expected.notes`; none was kept:
     - `status_below: 500` (18): the 15 `verify.rejects.*`, `verify.rejects-settled`, `settle.rejects-invalid` and `settle.rejects-replay`;
     - `status: 200` (4): `supported.shape`, `verify.accepts-valid`, `verify.is-read-only` and `settle.settles-valid`.
   - The `verify.is-read-only` precondition no longer names HTTP 200.
   - Effect: a 5xx (or non-200) response whose body still parses as the expected schema with the expected fields no longer fails. A body that does not parse still fails.
   - If the user wants status codes scored, the transport file must join the snapshot at the same pin, then a second-clause design is needed (open problem 7).
9. **Mesh HTTP conditions moved to notes (Lead decision, 2026-12-07; same rule).** `docs/relay-mesh/conformance.md` states no HTTP status. All 6 moved:
   - `mesh.health.shape`: `status_in: [200, 503]`;
   - `mesh.verify.issues-ref`: `status: 200`;
   - `mesh.settle.confirms`: `status: 200` (step 2);
   - `mesh.verify.rejects-invalid`, `mesh.settle.unknown-ref`, `mesh.settle.ref-single-use`: `status_below: 500`.

   No record now has `expected.http`. Quotes and hashes are untouched.

## 6. Open problems for the Lead and the user

1. **Hashes:** all filled (section 1). `check-claims` and `check-links` re-run 2026-12-07: both exit 0.
2. **SR4 and the 007e split.** `settle.settles-valid` is now core, so "success with no on-chain tx" is FAIL and can reach UNDER_DISCLOSURE in 007e. One problem remains: the record mixes a capability check with SR4. A facilitator that simply fails to settle (`success: false`) would also FAIL a `security_rule` record, and 007e would render that as UNDER_DISCLOSURE.
   - Proposal for 007e: keep `settle.settles-valid` as the capability record and drop its SR4 tag.
   - Add an `XS-SEC-SR4-*` record whose miss is only "success true without a matching successful transaction on chain".
3. **P4 against `verify.is-read-only` (open for M10).**
   - Our rule P4 has `verify` reserve the payload hash and nonce. If a reserved payload makes a second `/verify` return invalid, our own node would FAIL this case.
   - The case stays core MUST.
   - Decide before M10 whether a reservation counts as "commit payment state", or design the reservation so that a repeated `/verify` of the same payload still answers valid.
4. **Citation variant for 007e.** Paper-only SR records cited to arXiv 2607.19545 have no local snapshot to quote. The schema requires `spec.snapshot`, `spec.quote`, `spec.quote_sha256` and `spec.level_source`, so section 1 and the schema need a citation variant in 007e. Two likely changes:
   - a `level_source` value such as `paper`;
   - a profile-`security`-only rule.
5. **Mesh source.**
   - `docs/relay-mesh/conformance.md` has no MUST/SHOULD/MAY wording, so the mesh records are level `NONE`; profile `mesh` failing on a miss is our convention (SPEC 1.4).
   - The quotes point at the live file: XST-007b's pointer edit must leave the Cases table (now lines 119-125) unchanged, or the hashes break.
6. **Ids against S7.** The expected values changed (loosened, and `supported.shape` moved to core) while the ids were kept (contract Q8).
   - The version side is now settled: SPEC 1.9 sets the suite version to 2.0.0, and the changed records carry `changed_in: ["2.0.0"]`.
   - What remains is S7's "a change of meaning gets a new id", which the user's Q8 answer overrides for these 29.
7. **One quote per record.** Records whose verdict needs more than one clause cannot hold them all (problem 4 in section 5). A `spec.also: [{section, quote, quote_sha256}]` list is a possible extension; it needs the user.
8. **HTTP status codes are not scored anywhere now** (section 5, items 8 and 9). For mesh, scoring them would need `docs/relay-mesh/conformance.md` to state them (a docs change outside the Spec owner's write set), plus a new quote per record.
9. **Interpretive clause choices,** each explained in a comment in its record:
   - `malformed-transaction` quotes rule 2;
   - `tampered-arguments` quotes rule 5 (simulation);
   - `settle.rejects-replay` quotes rule 5 (re-simulate), because v2 10.1 is EIP-3009-only.
10. **Schema stricter than the contract's minimum list.** The schema also requires `title`, `side_effects`, `flake_policy`, `evidence`, `history`, `disputes`, `spec.quote`, `spec.snapshot` and `spec.level_source`. Since the reviews it also checks the snapshot set, the pin for x402 profiles, and quote parts 3 and 4. The Test author follows SPEC 1.2 and 1.5.
11. **`schema.json` sits in `cases/`.** Loaders and tests must read only `*.yaml` files from that folder.
12. **`moves_testnet_funds`.** It is true only for `settle.settles-valid` and `mesh.settle.confirms`. Dependants carry `depends_on`; XST-007b maps `--no-settle` to CANNOT_ASSESS for both.
13. **Paper-cited records break the fixed snapshot set.** The fixed set and the pin constant in `schema.json` must change in 007e for those records (item 4), and again with any new pin (pins change together, ENGINEERING section 7).
