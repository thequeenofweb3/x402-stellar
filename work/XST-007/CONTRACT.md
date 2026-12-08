# XST-007: Conformance against any facilitator
Tier: A        Milestone: M7        Date: 2026-12-07
Approved by the user: 2026-12-07 (in chat). The proposed answers to open questions 6-10 stand unless the user changes them; questions 1-5 and the "Needs the user" items are answered separately, below the questions.
Depends on: XST-006 (DONE 2026-12-07, commit ecc74e9).

## Goal
Turn the existing suite into a runner that can be pointed at an approved Stellar testnet facilitator. Each case becomes a validated record with a pinned spec clause. Results use honest states, and a control run comes first. The runner refuses unapproved targets, announces itself and keeps to a budget. The suite tests itself against honest, strict and sabotaged mocks. A security profile (SR1-SR8) is added, and every result about another team stays private.

Baseline, counted from code: 29 cases, 22 `x402`-profile and 7 `mesh`-profile (`packages/conformance/src/suite.ts:237-678`). There are no tests in `packages/conformance` today. Result states are `pass|fail|skip` (suite.ts:88). `packages/mesh/src/service.ts:4,477-580`, `packages/mesh/public/board.js` and `scripts/relay-mesh/e2e.ts:304` consume `CaseResult`/`report.passed`. One earlier third-party run is recorded under `docs/relay-mesh/evidence/`.

## Sub-tickets (in order; each is one Red/Green/Review loop of about 100 changed lines of non-data code)

| # | Scope | Acceptance criteria (each checkable) | Files in scope | Rules |
|---|---|---|---|---|
| **007a** Case records | JSON Schema plus one YAML record per existing case (appendix C), loaded by the suite | • `cases/schema.json` requires id, status, profile, spec{doc,commit,section,level,quote_sha256}, applies_if, request, expected, sabotage_mock. A fixture record missing any of them is rejected, and the test names the field.<br>• 29 records; the case ids from `pnpm conformance --list --profile mesh` equal the record ids (test).<br>• A record that fails validation is listed as unscored and never yields PASS/FAIL (test).<br>• `quote_sha256` equals sha256 of the quoted clause in the pinned spec snapshot (test).<br>• The 29 existing ids are kept (they appear in recorded evidence); new ids follow appendix C.<br>• Optional `security_rule: SRn` field (schema addition). | `packages/conformance/cases/**`, `packages/conformance/src/{records.ts,suite.ts,index.ts}`, `packages/conformance/test/records.test.ts`, `packages/conformance/package.json`, `pnpm-lock.yaml`, `docs/scoreboard/SPEC.md` §1 | S1 |
| **007b** States and control run | Structural first (inject `fetch` and RPC into `runConformance`, no verdict change), then the S3 states | • Every case yields exactly one of the 9 S3 states (type plus test).<br>• MUST miss = FAIL; SHOULD/MAY miss = WARN.<br>• `applies_if` false = NOT_APPLICABLE.<br>• 401/403 = CANNOT_ASSESS. A dependency not met, and `--no-settle` cases, are also CANNOT_ASSESS with a reason. Nothing is dropped from the report (test).<br>• Control first: RPC health plus the x402 profile against our reference node. If either fails, every row is INFRA_ERROR, the run is `void`, and the target gets 0 requests (test counts requests).<br>• A failure before the first target request (payment build, RPC, funding) = INFRA_ERROR (test).<br>• A `/settle` transport timeout is never FAIL; the payer nonce is checked on chain and recorded (test).<br>• Verdicts read only HTTP status, parsed JSON fields and chain state; `detail`/`note` strings never feed a verdict (test: a mock that varies the message text gives the same verdicts).<br>• A legacy `pass/fail/skip` view keeps `packages/mesh` and `e2e.ts` unchanged (mapping test). If they must change, stop and re-contract. | `packages/conformance/src/{suite.ts,cli.ts,states.ts}`, `packages/conformance/test/states.test.ts`, `docs/scoreboard/SPEC.md` §2, `docs/relay-mesh/conformance.md` (pointer only) | S3, S4, S6, P1 (suite side) |
| **007c** Target gate and guest rules | Gate enforced inside the library, so every caller is gated | • The runner refuses before any request when the URL (normalised) is not in `scoreboard/targets.yaml` with `advertised_at` and `approved_by_user` set, or is in `optouts.yaml`. Exit code and message tested with temp copies of both files, never the real ones.<br>• Refuses `ours: false` targets when the User-Agent methodology/opt-out link is not configured.<br>• The User-Agent is sent on every target request (test).<br>• At most 1 request per second per target (S9; fake clock test). At most 1 full run per 6 h per target, from a local ledger in `.cache/` (test).<br>• HTTP 429 = RATE_LIMITED for that case. Cases not yet sent are RATE_LIMITED, never sent, never FAIL (test).<br>• Operator API key read from env `CONFORMANCE_API_KEY` only (naming follows `cli.ts:73`). `--api-key` removed. Sent as `Authorization: Bearer` (as `cli.ts:96`). A canary key value never appears in stdout, stderr, run output or error detail (test).<br>• `ours` copied from targets.yaml into the report (S12).<br>• `packages/conformance` imports neither `@relay-mesh/gateway` nor `@relay-mesh/facilitator` in `src/` (test scans package.json and imports). | `packages/conformance/src/{gate.ts,http.ts,cli.ts,suite.ts}`, `packages/conformance/test/gate.test.ts`, `docs/scoreboard/SPEC.md` §3; if Q7 = gate it: `packages/mesh/src/service.ts` + `packages/mesh/test/service.test.ts` | S9, S12 (flag, independence), G-SECRETS |
| **007d** Suite self-test | Offline mocks plus a fake chain, run by `pnpm test` in CI | • For each of the 29 records:<br>&nbsp;&nbsp;– honest mock → PASS (or the record's expected state);<br>&nbsp;&nbsp;– strict mock (rejects any request whose unmutated part is malformed per the x402 v2 schema) → PASS;<br>&nbsp;&nbsp;– its own sabotaged mock, broken in exactly one way → FAIL (WARN for optional records).<br>• Self-test fails if any active record lacks a sabotage mock or its sabotage is not caught.<br>• No network: test asserts no non-loopback request.<br>• The fake chain is built on `packages/stellar/test/fixtures.ts` and the `RpcLike` fake pattern (`packages/facilitator/test/verify.test.ts:52-77`). | `packages/conformance/test/{selftest.test.ts,mocks/**}`, `sabotage_mock` paths in `cases/**` | S2 |
| **007e** Security profile | New `XS-SEC-SRn-NN` records, existing cases tagged `security_rule` | • Every SR1-SR8 has at least one active record (test over records).<br>• Each new record ships its honest, strict and sabotage mocks and passes 007d's self-test.<br>• A FAIL on any `security_rule` record renders as UNDER_DISCLOSURE in every output except the private raw file (test).<br>• Probes whose wrongful settlement would move anyone's funds other than our throwaway payer's to our own payTo (facilitator in auth, facilitator as `from`, extra signer) are sent to `/verify` only, never `/settle` (test: request log per record).<br>• A case that detects a violation sends nothing more for that case. | `packages/conformance/cases/XS-SEC-*.yaml`, `security_rule` tags in existing records, `packages/conformance/src/suite.ts` (probes), `packages/conformance/test/mocks/**`, `docs/scoreboard/SPEC.md` §4 | SR1-SR8, S10, S2 |
| **007f** Third-party run mode | Throwaway keys, randomised inputs, private per-row output | • A fresh payer and a payTo pool are generated per run in `.cache/scoreboard/keys/`, mode 0600, and funded by friendbot (`scripts/relay-mesh/lib.ts:94`). Never reused across runs (test).<br>• Amount, nonce and payTo are randomised per run (test: two runs differ). Amount range [E] 1000-1999 stroops, from the 1000 default at `cli.ts:52`; user confirms.<br>• Each row has `case_id, verdict, tx_hash|null, run_date` (test).<br>• Output goes to `.cache/scoreboard/runs/<run-id>/run.json` plus `SHA256SUMS`, never to a tracked path (test).<br>• Network is fixed to `stellar:testnet` in this mode (test). | `packages/conformance/src/{run-mode.ts,keys.ts,cli.ts}`, `packages/conformance/test/run-mode.test.ts`, `docs/scoreboard/SPEC.md` §5 | S9 (throwaway keys, testnet), S12 (randomise, rotate), G-VALUE, G-SECRETS |
| **007g** Recorded runs (no code) | Verifier, then Results steward | • Our reference nodes (control) run first, full report in `work/XST-007/logs/`.<br>• Then each target the user has listed in targets.yaml, at most once per 6 h.<br>• Unreachable targets are recorded as such, not dropped.<br>• For third parties, EVIDENCE.md holds only target id, run id, sha256 of run.json and void/complete. No verdicts or counts in tracked files. Results steward review clean. | `work/XST-007/EVIDENCE.md`, `work/XST-007/logs/` | S9, S10, G-OUTREACH |

## Spec, binding or case-record changes first (after approval, before each Red step)
- New `docs/scoreboard/SPEC.md`:
  - §1 record schema and `security_rule`;
  - §2 the 9 states and when each applies;
  - §3 target gate, User-Agent, budget, API key;
  - §4 security profile and the verify-only rule;
  - §5 run output fields.
- The 29 records plus the schema (007a); `XS-SEC-*` records (007e).
- Each record quotes its clause verbatim from the pinned spec snapshot.
  - If the clause is not MUST at the pin, the record becomes `optional` (WARN).
  - If no clause can be found, the record is `tentative` (unscored).
  - Every verdict that changes against a recorded third-party run is listed privately (S10), never silently.
- An SR rule with no MUST clause in the pinned spec:
  - cites arXiv 2607.19545;
  - is `profile: security` and is never counted in the core "N of M";
  - shows UNDER_DISCLOSURE on a miss.
- No change to the batch-settlement binding.

## Gates touched
- **G-VALUE.** Testnet only. Third-party mode fixes `stellar:testnet`, and the nodes keep refusing mainnet.
- **G-SECRETS.** Keys are generated at run time in `.cache/` with mode 0600. The API key comes from env only and is never logged (canary test).
- **G-OUTREACH.** No contact or publication. Third-party results stay in `.cache/`.
- **G-LICENCE.** OZ code is never read. New dependencies are ISC/MIT (below).
- **G-CRYPTO.** Signing only through `@stellar/stellar-sdk`.
- **G-NOVELTY / wording.** Every new string passes `scripts/check-claims.sh`; no "certified/compliant".

## Rules covered (ENGINEERING section 6)

| Rule | How |
|---|---|
| S1 | 007a, `records.test.ts` |
| S2 | 007d (and every 007e record), `selftest.test.ts` |
| S3, S4, S6 | 007b, `states.test.ts` |
| S9 | 007c `gate.test.ts`, plus 007f |
| S10 | 007e UNDER_DISCLOSURE rendering, plus 007g private storage |
| S12 | 007c (`ours` flag, no gateway/facilitator import) and 007f (randomise, rotate). The sample re-check with fresh accounts and the conflict-of-interest statement come in M8. |

SR rules (007e, each record's sabotage mock is its test):

| Rule | Existing cases, tagged | New cases (proposed; final wording in the records) |
|---|---|---|
| SR1 | `verify.rejects.wrong-{asset,recipient,amount}`, `settle.rejects-invalid` | none |
| SR2 | `verify.rejects.{forged-signature,unsigned-authorization,tampered-arguments}` | auth signed with the other network passphrase |
| SR3 | `verify.rejects.expiration-too-far` | auth already past its expiration ledger |
| SR4 | `settle.settles-valid` (on-chain check, suite.ts:204-235) | none; sabotage = success with no on-chain tx |
| SR5 | `settle.rejects-replay`, `verify.rejects-settled` | zero amount; unfunded payer |
| SR6 | none | inflated client fee bid; on-chain fee checked against the ceiling quoted from the pinned scheme doc (the 50,000-stroop default is cited only second-hand in `docs/relay-mesh/trust-model-memo.md:234`) |
| SR7 | none | payer balance moved between verify and settle; expiry passes between verify and settle |
| SR8 | `verify.rejects.{multiple-operations,sub-invocations,facilitator-as-source}` | facilitator in an auth entry; extra auth entry for another address (both verify-only) |

## Evidence to collect
- `set -o pipefail; bash scripts/check.sh` → exit 0.
- `set -o pipefail; pnpm exec vitest run packages/conformance` → exit 0, and the self-test reports 0 uncaught sabotages.
- `sha256sum -c work/XST-007/tests.lock` → OK.
- Red run per sub-ticket: tests fail for the stated reason, not a compile error.
- `pnpm conformance --list --profile mesh` → 29 legacy ids, plus `XS-SEC-*` after 007e.
- 007g testnet runs:
  - throwaway keys;
  - targets only from `scoreboard/targets.yaml`;
  - control run first;
  - tx hashes for our nodes;
  - for third parties, only run id and sha256.

## What these checks cannot catch
- **Shared misreadings.** Mocks and probes are written by us from our reading of the spec, so a misreading present in both passes the self-test. The honest mock and the suite share `@relay-mesh/stellar` decode code.
- **One moment per target.** A single run shows one moment. A single FAIL may be flaky; the 2-of-3 quorum is M8 (S5).
- **Special-casing.** A facilitator can still single us out by User-Agent, by friendbot-funded fresh accounts or by our RPC timing. Randomisation covers only amount, nonce, payTo and payer.
- **Local budget ledger.** The 6 h budget is a local `.cache/` file: runs from another machine or after a cache wipe are not counted.
- **The gate trusts the user.** It matches a URL to the user-approved list; it cannot check who operates the endpoint or that `advertised_at` is still true.
- **Security probes are black-box.**
  - Fee policy is inferred from the on-chain fee, not from the facilitator's internals.
  - Parallel "free shopping" double-settle races (P4) are not probed in M7.
  - Not covered either: censorship of other payers, load, fee-bump paths, contract-account and multisig payers (`docs/relay-mesh/conformance.md:129-138`).
- **Wrong reason, still a pass.** Reason-code differences stay notes (the spec does not make them normative), so a rejection for the wrong reason passes.
- **Spec pin.** `quote_sha256` proves the quote matches the pinned snapshot. It does not detect later spec changes.
- **Control timing.** The control run proves our node and the RPC were healthy at the start, not throughout.
- **Outside our process.** The API-key canary checks only our outputs, not the target's logs or anything else running under the same user.
- **Mislabelled records.** UNDER_DISCLOSURE depends on correct `security_rule` tags; a mislabelled record would show a security failure as a plain FAIL in private output.

## Out of scope
- **M8:** history, signed manifests, scheduled runs, 2-of-3 quorum, tentative period, disputes/UNDER_REVIEW workflow (the state value exists; nothing sets it except a record's `disputes`), notices, publication, per-operator drafts, #2776 export, the conflict-of-interest statement, the offer to cover testnet fees.
- **M10:** routing, P6 use of security results.
- **Never:** exploit code, amplification, contacting operators.
- **Not touched:** the batch-settlement binding and wording on `packages/mesh/public/board.js`.

## Needs the user
- **Before 007a:**
  - approval of this contract;
  - the spec commit to pin;
  - a local snapshot of the two spec files;
  - installing `yaml@2.9.1` (ISC) and `ajv@8.20.0` (MIT) as direct dependencies of `@relay-mesh/conformance`. Both are already in the lockfile as transitive dependencies (`pnpm-lock.yaml:3275,1697`).
- **Before 007c:** the User-Agent text, the methodology URL and the opt-out link.
- **Before 007g:**
  - the targets in `scoreboard/targets.yaml`: our reference nodes first, then third-party testnet facilitators the user lists, each with `advertised_at` and `approved_by_user`;
  - an operator API key in env where a target needs one.

## Open questions for the user
1. **Spec pin.** Use `58e667ff091cfb9138c24a06c8f1ddd5546fc438` (main as read in `docs/batch-settlement/PRIOR-ART.md:29`), or a newer commit? It must match the installed `@x402/*` pins (`packages/demo/package.json:8`, 2.33.0), because pins change together (ENGINEERING section 7).
2. **Spec snapshot.** Neither `x402-specification-v2.md` nor `scheme_exact_stellar.md` is in the repo. May the Lead fetch both at the pin (read-only) into a tracked snapshot path so records can quote them and hash the quotes? Licence to be checked on fetch.
3. **Dependencies.** Approve `yaml@2.9.1` and `ajv@8.20.0` as direct dependencies? The alternative is JSON records validated with the existing `zod`, which departs from appendix C.
4. **User-Agent.** Approve the text, methodology URL and opt-out link. Proposal from `research_notes/engineering/conformance_scoreboard_practices.md:202`: `x402-stellar-scoreboard/<ver> (+<methodology url>; optout: <url>)`. The repository name is still undecided.
5. **Control node.** Is the control a local reference node started by the runner on loopback with throwaway keys, or a hosted testnet node (none is deployed today)?
6. **Unreachable target.** Is a target that cannot be reached after a valid control run INFRA_ERROR (proposed: never blames the target) or CANNOT_ASSESS? S3 names no state for it.
7. **Mesh self-test.** `POST /v1/conformance/self-test` on the mesh service runs the suite against any URL anyone submits (`docs/relay-mesh/README.md:167`), which is an ungated path to third-party endpoints under S9. Proposed: gate it like the CLI, with loopback addresses exempt so `pnpm e2e` keeps working.
8. **Ids.** Keep the 29 existing ids (proposed, because they appear in recorded evidence), or rename them to `XS-*`?
9. **Amount range.** Confirm the randomised amount range [E: 1000-1999 stroops].
10. **Paper-only SR rules.** Confirm that an SR rule without a MUST clause at the pin is counted only in the security profile, never in the core "N of M".

## User answers (2026-12-07, in chat)
1. Spec pin: `90e3913076b8c5a4681ca80f3658ea0c13af1bee` (x402-foundation/x402 main, 2026-12-01, "chore: version typescript packages (#4555)", the commit that sets `@x402/stellar` to 2.33.0; it includes #4462, the 2026-11-27 Stellar exact example fix).
2. Snapshot: yes. The Lead fetches `specs/x402-specification-v2.md` and `specs/schemes/exact/scheme_exact_stellar.md` at the pin, read-only, into `docs/scoreboard/spec-snapshot/` with the source and commit noted (upstream Apache-2.0).
3. Dependencies: install `yaml@2.9.1` and `ajv@8.20.0` as direct dependencies of `@relay-mesh/conformance`.
4. User-Agent text and links (answered later, 2026-12-07): the repository is `thequeenofweb3/x402-stellar` (public). User-Agent: `x402-stellar-conformance/<suite version> (+https://github.com/thequeenofweb3/x402-stellar/blob/main/docs/scoreboard/SPEC.md; optout: https://github.com/thequeenofweb3/x402-stellar/issues/new?template=scoreboard-opt-out.md)`. Opt-out: a GitHub issue template `.github/ISSUE_TEMPLATE/scoreboard-opt-out.md` (added in 007c), plus the private reporting route in `SECURITY.md` for anyone who will not post publicly.
5. Control node: a local reference node started by the runner on loopback with throwaway testnet keys.
6-10. The proposed answers stand (contract approval). Answer 9 confirmed again by the user, 2026-12-07: amounts 1000-1999 stroops, randomised per run.
11. (Raised by the 007a records.) A field marked "Required" in a spec table counts as MUST: a missing field is FAIL.
12. (Raised by the 007a records.) "Accepts a valid payment" and "settles a valid payment" count in the core score, sourced from the purpose of /verify and /settle rather than a MUST sentence.

## Scope amendments (Lead, 2026-12-07, after the 007a reviews)
- 007a also covers: `docs/scoreboard/spec-snapshot/**` (verbatim upstream copies and NOTICE), `NOTICE`, the snapshot exemptions in `scripts/check-claims.mjs` and `scripts/check-links.mjs`, and the `security_rule` tags on existing records (data only; 007e still adds the new `XS-SEC-*` cases and their mocks).
- Third-party verdict changes are recorded only in `.cache/scoreboard/private/`; no verdicts or counts about other teams in tracked files (S10, 007g).

## Locked-test changes approved by the user
- 2026-12-07 (007a, after REVIEW-spec F2 and REVIEW-sec F1): `records.test.ts` "level_source rules > accepted > none NONE, mesh, active" changes its fixture to a mesh snapshot (mesh records may quote only `docs/relay-mesh/conformance.md`); "an unscored record never yields PASS or FAIL > S1 unscored scored anyway" changes to expect unscored rows only in their own profile's report. New tests for the other review fixes are added to `tests.lock`.
- 2026-12-07 (007b1, item 17, REVIEW-sec-007b1 B1-4): `records.test.ts` `cliList` changes from the blocking `execFileSync` to a non-blocking child process; same command, same assertions. Reason: the blocking call freezes the vitest worker and causes the intermittent "Timeout calling onTaskUpdate" error.
- 2026-12-07 (007a, second approval): the "S1 unscored scored anyway" change is larger than first described (real records with some broken; deprecated coded cases are listed, never run); accepted by the user. "the x402 runner profile leaves out mesh-profile records" changes to use a coded case, same purpose (SPEC 1.8: an uncoded record is listed as "no code for this record" and never run).

## Locked-test changes approved at 007b1 sign-off (user, 2026-12-08, in chat)
- 2026-12-08 (007b1): two new test files were added to `tests.lock` after the 007b1 red run, for review findings: `test/cache.test.ts` (B1-5, the cached record set is frozen; red first in the Test author's own run, `logs/007b1-fix-red-author.log`, not a Verifier run) and `test/deps.test.ts` (B1-1, `deps` without `build` is refused; written after the code, mutation-checked by the spec re-reviewer). They change no earlier locked test. The 007b1 red section of EVIDENCE.md says "007b1 changes no case": the four record edits in the working tree are the user-approved 007b spec edits (item 17), not 007b1 code.
- 2026-12-08 (007b1): the approved `records.test.ts` change (entry above) also sets `maxBuffer` to 16 MiB (default 1 MiB), which the approval did not name. Larger output would add ids and still fail the exact-id assertions, so nothing is weakened (REVIEW-spec-007b1-2 R2-2).

## Rulings during 007a review (user, 2026-12-07)
13. The verdict code is brought in line with the records in 007b, not 007a (spec re-review F7). Until 007b lands, no conformance run is recorded, logged as evidence or shown anywhere. 007b acceptance gains: every case's verdict follows exactly its record's `expected` items (no check the record calls a note, no record item left unchecked), tested per record.

## Decisions after 007a (user, 2026-12-07)
14. `/verify` stays read-only, as spec 7.1 says ("MUST NOT commit payment state or write onchain state", `x402-specification-v2.md:309`). The P4 reservation moves to the start of `/settle`; the user rewords P4 in the rules file by hand (hook-protected). Applies from M10.
15. The legacy relay-mesh conformance results about OpenZeppelin's hosted facilitator are removed from tracked files and kept in `.cache/scoreboard/private/` (S10). Drill 5 (OpenZeppelin as the outside fallback, its tx hash) stays: it reports our gateway's failover, not a verdict on them.
16. `fast-uri` is forced to 3.1.9 by a pnpm override (four advisories against 3.1.8, reached through `ajv`).

## 007b plan approved by the user (2026-12-07, in chat)
17. SPEC section 2, the four record edits and the split 007b1-007b4 in `SPEC-007b-notes.md` section 6 are approved, including the verdict change on `mesh.settle.confirms` (verify rejected: CANNOT_ASSESS, not FAIL). 007b1 also fixes the intermittent vitest "Timeout calling onTaskUpdate" unhandled error in the conformance tests (seen in 2 of 4 of the Lead's own runs on 2026-12-07 with all 283 tests passing (logs in the Lead's scratch folder, not EVIDENCE.md runs; one occurrence is logged in `logs/007b1-red-author.log`); it makes the run exit 1). Acceptance: 5 consecutive `pnpm exec vitest run packages/conformance` runs exit 0 with no unhandled error. Added scope for that fix only: `vitest.config.ts`.
18. Runs without a control (mesh service, `e2e.ts`) are allowed with `control: null` and are never a scoreboard result or XST-007 evidence (SPEC 2.7). 007f's third-party mode requires a control.
19. `settlement_pending` on `settle.settles-valid` gives CANNOT_ASSESS with the chain read recorded, never FAIL. Unreachable means no HTTP response at all (a `/settle` timeout included) and gives INFRA_ERROR; any HTTP response is judged by its record.
20. Scope amendments approved: `src/index.ts` (one export line, 007b2); `src/records.ts` plus a new `test/loader.test.ts` (N4, 007b3); `docs/relay-mesh/conformance.md` stale 1.0.0 rule paragraphs replaced by a pointer (007b4; mesh rows quoted by records stay byte-identical). N3 stays a documented limit (SPEC 1.5), no code. Control node: 007b3 adds only `--control <url>`; a launcher outside `packages/conformance` (`scripts/scoreboard/`) that starts our node on loopback lands with 007f; a loopback control URL is exempt from the 007c target gate.
21. "What these checks cannot catch", 007b additions (from `SPEC-007b-notes.md` section 9): a check that throws gives INFRA_ERROR and can hide a FAIL (never raises a score); `settle.settles-valid` does not check that the returned hash is the transaction that consumed the nonce; hang-then-settle is INFRA_ERROR, shown only in `unknownOutcome`; a proxy 5xx page is FAIL; a hash still NOT_FOUND after about 10 s is FAIL (S5 in M8 is the remedy); Optional field types are not checked; a facilitator listing no Stellar testnet kind gets NOT_APPLICABLE on 21 records, shown only by `passed` and the counts; runs without a control are not S4 runs; control health is checked once, at the start.
22. Carried from REVIEW-sec-007b1 B1-2 (Lead, 2026-12-07): 007c's target gate checks `opts.target` before any request and whatever `deps` hold; 007f's third-party mode refuses `deps` or marks the report injected and keeps it out of scoreboard and evidence. 007b2/007b3 already cover a `/settle` with no response (INFRA_ERROR plus `unknownOutcome`, not `fail`). Carried from REVIEW-sec-007b1-2 R2-1 into 007b2: when `deps` is given, `runConformance` checks `fetch`, `rpc` and `build` at the start, before any I/O (test).
