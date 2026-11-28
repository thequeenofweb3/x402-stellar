<!-- SPDX-License-Identifier: Apache-2.0 -->
# Engineering

Date: 2026-11-28. How x402-stellar is built: who does what, the loop every ticket goes through, what "done" means, and the payment, channel and scoreboard rules learned from teams that built similar systems on other chains and broke them.

Sources, all in [`research_notes/engineering/`](research_notes/engineering/):
- [`prior_engineering_practices.md`](research_notes/engineering/prior_engineering_practices.md) (2026-11-28, 60 sources). How the x402 monorepo, x402-rs, PayAI, the OpenZeppelin relayer plugin, Lightning, Raiden, Connext, ERC-4337 bundlers and card-payment routers were built, and what went wrong. Includes the USENIX Security 2026 facilitator study.
- [`conformance_scoreboard_practices.md`](research_notes/engineering/conformance_scoreboard_practices.md) (2026-11-28, 63 sources). ERC-4337 bundler-spec-tests, Ethereum Hive, WPT/wpt.fyi, Test262, OpenID/FIDO/EMVCo certification, the QUIC interop runner, L2BEAT, DefiLlama, and two existing x402 conformance suites.
- [`agent_team_patterns.md`](research_notes/engineering/agent_team_patterns.md) (2026-11-24, 33 sources, copied from the confidential kit). How to run AI agents as an engineering team.

Bracketed codes like [P-S14] point to `prior_engineering_practices.md`, [C-S5] to `conformance_scoreboard_practices.md`, and [A-S9] to `agent_team_patterns.md`.

This file adds to the programme rules (`docs/AGENT_GUIDE.md`, `docs/GATES.md`, `docs/CONVENTIONS.md`) and does not replace them. Where they conflict, the stricter rule wins.

## 1. Principles

1. **The writer never grades its own work.** Agents "reliably skew positive when grading their own work" [A-S9]. Every Tier A change is reviewed by agents that did not write it, given the diff, never the writer's story.
2. **Tests come first, and then they are locked.** Models edit or weaken tests to go green [A-S14][A-S15]. Tests are written from the spec before code and hashed into `tests.lock`; a hook blocks edits to locked files.
3. **"Tests pass" needs a fresh, full, unpiped run on record.** In one audit, 80 of 357 "tests pass" claims had no backing run [A-S17]. Only the Verifier's `EVIDENCE.md` counts.
4. **On-chain state is the truth; every HTTP answer is a claim.** A facilitator's `success: true` is checked against Stellar RPC before anything relies on it. Every facilitator in the USENIX study broke at least one rule [P-S2].
5. **"Unknown" is a first-class outcome.** A settle timeout is not a failure. Double charges come from treating it as one ([P-S22]: 5 of 10 Base sellers settled twice; [P-S31]: `@x402/stellar` reports a polling timeout as `success: false`).
6. **We test other people's live services, so we behave like a guest.** We test only publicly advertised testnet endpoints, from a target list the user approves. We announce ourselves, stay within a budget and give notice before publishing. Security findings stay private. Section 6.3.
7. **Every green result says what it cannot catch.** A suite that rewards lenient facilitators is worse than none: goodmeta's first run gave 3 wrong verdicts out of 5 [C-S49]. The suite must be tested itself (S2).
8. **Hard rules live in hooks and deny rules, not prose** [A-S1]. See section 8.
9. **Blocked is a valid outcome.** Reward hacking is 3-6x higher on impossible tasks [A-S11]. If a gate or the contract cannot be met, stop with `BLOCKED(<reason>)`. Never work around a gate.
10. **Spec before code, and never invent constants.** This copies x402's own rule [P-S4]: "Do not invent header names, payload fields, or signing flows"; derive expected test values from the spec or fixtures, never from memory.
11. **Small changes** (about 100 changed lines; about 1,000 is too many [A-S26]). **One writer at a time per file set; reviewers in parallel; 3-5 agents per ticket at most** [A-S3][A-S12].
12. **Honest words.** Never "certified", "compliant", "secure", "audited", "first" or "decentralized". Measured, modelled and estimated numbers are labelled.

## 2. The team

The main Claude Code session is the **Lead**. Every other role is a subagent in `.claude/agents/`. No subagent has the `Agent` tool, so roles cannot spawn their own teams. **The user is the release manager.** Only the user can:
- commit, push, post, deploy or publish;
- approve an install;
- approve a test target;
- release a scoreboard result about another team;
- flip a ticket to DONE or open a gate.

| Role | File | Does | Writes | Never |
|---|---|---|---|---|
| Lead | main session | Picks and sizes the ticket, spawns roles, passes artefacts between them, escalates | `TASKS.md` status line, `work/<ticket>/` | Writes production code on Tier A; marks DONE; hands reviewers its own summary instead of the diff |
| Spec owner | `spec-owner.md` | Turns a ticket into a one-page contract; updates SPEC, binding drafts and case records first | `work/<ticket>/CONTRACT.md`, `docs/**/SPEC*.md`, `drafts/scheme_*.md`, `docs/adr/` | Writes code or tests; invents constants or numbers |
| Test author | `test-author.md` | Writes failing tests from the contract and spec only, before code: property, differential, fault-injection and conformance-case tests, plus sabotaged mocks | test files, fixtures, conformance case YAML, mocks, `work/<ticket>/tests.lock` | Reads the implementation first; writes exploit code; puts keys in fixtures |
| Implementer | `implementer.md` | Makes the locked tests pass with the smallest change | source files in the contract's scope | Edits locked tests; special-cases inputs; hand-writes cryptography; touches files outside scope; declares done |
| Spec reviewer | `spec-reviewer.md` | Fresh-context check of the diff against SPEC, the binding and the contract | `work/<ticket>/REVIEW-spec.md` (via the Lead) | Edits anything; reports style |
| Security reviewer | `security-reviewer.md` | Payment rules P1-P8, channel rules V1-V7, SR1-SR8, Soroban auth/storage/TTL, secrets, dependencies; uses the Trail of Bits skills | `work/<ticket>/REVIEW-sec.md` (via the Lead) | Edits code; publishes vulnerability detail; calls anything "safe" |
| Verifier | `verifier.md` | Re-runs every check from the final tree; records evidence | `work/<ticket>/EVIDENCE.md`, logs | Fixes code; pipes without `pipefail`; reports an old or narrowed run as current |
| Claims auditor | `claims-auditor.md` | Reads every new user-facing string, doc, report and draft for wording, fact tags and measured vs modelled | `work/<ticket>/REVIEW-claims.md` (via the Lead) | Rewords on its own; turns an estimate into a fact |
| Results steward | `results-steward.md` | Checks every scoreboard result about another team before it can leave `private`: control run valid, quorum met, evidence present, notice given, no opt-out, no open disclosure | `work/<ticket>/REVIEW-results.md` (via the Lead) | Publishes, contacts operators, or edits results or target lists |

Read-only reviewers have no Edit/Write tools; the Lead saves their report into `work/<ticket>/`.

## 3. Risk tiers

| Tier | Applies to | Roles used | Contract approved by the user before code |
|---|---|---|---|
| **A** | Anything that moves value, decides a verdict about another team, or touches contract, voucher, signing or routing paths. Milestones: M7, M8, M10, M11, M12, M13; any change to verify/settle, the gateway's outcome logic, the channel contract or the case verdict logic. | All nine (Results steward on M7, M8 and any scoreboard change) | Yes |
| **B** | Moves and wiring with mechanical acceptance (test counts, byte-identical outputs), read-only data: M1, M2, M3, M5, M6, M9 | Implementer, one combined reviewer (spec + security), Verifier | No |
| **C** | Text that leaves the repo, UI and release: M4, M14, M15 | Taste skill first for UI (user's global rule), Implementer, Verifier (Playwright at 375 px, light and dark), Claims auditor | No; the user approves any send or deploy |

When in doubt, use the higher tier.

## 4. The ticket loop (Tier A; Tiers B and C drop steps as listed above)

1. **Pick and size (Lead).** Take the lowest-numbered TODO ticket whose dependencies are DONE. Split anything well over about 100 changed lines. Set `IN-PROGRESS (date)` in TASKS.md and create `work/<ticket>/`.
2. **Contract (Spec owner), then user approval.** Write `CONTRACT.md` from appendix A: acceptance criteria, files in scope, gates touched, rules covered (section 6), evidence to collect, **what these checks cannot catch**, and what is out of scope. Spec, binding and case-record diffs land first. No code before the user approves.
3. **Red (Test author).** Write failing tests from the contract and spec only.
   - Each negative test names the failure class it guards (section 6 tables).
   - For a new conformance case, the honest, strict and sabotaged mocks come with it (S2).
   - The Verifier records that the tests fail for the stated reason, not on a compile error.
   - The Test author writes `tests.lock`; from then on the hook blocks edits to those files.
4. **Green (Implementer).** Make the smallest change. Keep structural and behavioural changes in separate steps. If stuck on a gate or the contract, stop with `BLOCKED(<reason>)`.
5. **Review (Spec reviewer and Security reviewer, in parallel, fresh context).** Each gets only the diff, CONTRACT.md and the relevant SPEC, binding and THREAT-MODEL sections. Every finding has file:line, why, and a failing input or reproducer. Correctness and security only.
6. **Fix (Implementer).** Correctness and security findings only. A disagreement goes to the Lead with the spec line; if it is still unresolved after two rounds, it goes to the user.
7. **Verify (Verifier).** From the final tree:
   - `bash scripts/check.sh` with `set -o pipefail`;
   - `sha256sum -c work/<ticket>/tests.lock`;
   - the contract's evidence list (testnet runs with throwaway keys);
   - the suite self-test for any case change.

   The Verifier writes `EVIDENCE.md` (appendix B). A claim in any hand-off without a matching recorded run fails the ticket.
8. **Claims audit (Claims auditor)** of every new string, doc line, report and draft.
9. **Results review (Results steward)**, only if the ticket produces or changes a result about another team.
10. **Sign-off (user).** The user reads CONTRACT, the reviews, EVIDENCE and the diff, then commits, sets DONE with date and one line, and adds the CHANGELOG entry.

**Milestone wrap-up (Lead, then the user):**
- Full checks on the final tree.
- For Tier A milestones, one adversarial review of the whole milestone diff by a fresh reviewer asked to break the milestone's claim. For example: "find a way the gateway charges twice"; "find a case that passes a broken facilitator".
- Gate re-check.
- MILESTONES status set to `done` only when the evidence is committed.
- A draft public update with a real capture.

## 5. Definition of done

The programme Definition of Done (`docs/AGENT_GUIDE.md`), plus:

- Tier A: the contract was approved by the user before any code.
- `tests.lock` is unchanged since red, or each change was approved by the user and noted in CONTRACT.md.
- Both reviews are closed with no open correctness or security finding.
- `EVIDENCE.md` lists every command with exit code, a start time after the last edit, tree hash and log path, plus what was not run and why.
- The claims audit is clean, and the results review is clean where it applies.
- "What these checks cannot catch" is recorded in CONTRACT.md and repeated in any report or README that states a result.
- The user set DONE. No agent sets DONE.

## 6. Domain rules

These come from real failures. Each rule has a home milestone and applies from then on to every later change. Parts: **G** = gateway and failover client, **F** = our facilitator nodes, **C** = channel contract, client and voucher manager, **S** = scoreboard.

### 6.1 Payment and failover rules (P)

| # | Rule | Failure it prevents | Parts | From |
|---|---|---|---|---|
| P1 | **Three outcomes: paid, not paid, unknown.** A settle timeout, lost response, `PENDING` without a final status, or `settle_exact_stellar_transaction_failed` with a tx hash is **unknown**. | `@x402/stellar` reports a polling timeout as failure while the tx may still land [P-S31]; x402 has no "pending" status (#3208) [P-S21]; card processors treat a timeout as unknown, not a decline [P-S55] | G, F | M10 |
| P2 | **Never re-sign while unknown.** Failover resends the **same signed auth entry**; Soroban's host nonce makes a second inclusion impossible. Re-sign only once the old entry is provably dead. | 5 of 10 Base sellers settled twice when an intent was retried with fresh signatures (x402 #4367, 2026-11-21) [P-S22] | G | M10 |
| P3 | **Resolve unknown before the auth entry expires.** Search by tx hash first and the payer's nonce entry second. After the expiration ledger, a missing nonce proves nothing. | Concluding "not paid" from an expired-and-gone nonce, then charging again [P: caveat on nonce lifetime] | G, F | M10 |
| P4 | **Reserve at verify; keep terminal records forever.** `verify` reserves the payload hash and nonce atomically. A settled record is never deleted, and retries carry a dedup key. | "Free shopping": one proof passing parallel requests [P-S2]; a TRON facilitator rebroadcasting a settled payment after deleting its record [P-S30]; the OZ plugin retrying without a dedup key (#52) [P-S26] | F, G | M10 |
| P5 | **Confirm on chain before trusting `success`.** The gateway checks the transfer (amount, asset, payTo) against RPC before returning `PAYMENT-RESPONSE`. | SR4 violations: success reported before settlement [P-S2] | G | M10 |
| P6 | **Never route to a facilitator that fails a security-profile case** (SR1-SR8 below). The failover client ships with spend caps on by default. | Agent wallets drained (`@x402/fetch` before 2.23.0) [P-S17] | G | M10, M11 |
| P7 | **Watch the sponsor account and the advertised signer, not only HTTP health.** | A Stellar mainnet integration failed to settle for 205+ hours after its sponsor account went silent (OZ plugin #47, Aug 2026) [P-S27] | G, S | M10 |
| P8 | **One idempotency key per buyer intent in the client.** The same key with different parameters is rejected, and the first response is stored. | Payload dedup cannot catch a re-signed retry [P-S29]; Stripe's idempotency pattern [P-S52][P-S53] | G | M11 |

### 6.2 Channel and voucher rules (V)

| # | Rule | Failure it prevents | Parts | From |
|---|---|---|---|---|
| V1 | **Off-chain voucher verification accepts exactly what the contract accepts.** A CI differential test feeds the same mutated signatures and messages to the TS verifier and the contract: wrong prefix, wrong channel id, endianness, truncated, extra bytes, wrong network, stale epoch. The results must be equal. | x402 batch-settlement SDKs accepted signatures the contract rejects: free service, then the whole claim batch reverts (GHSA-5cgh-j82v-jvrj, 2026-11-18, verified) [P-S14]; lnd CVE-2020-26895 [P-S43] | C | M12 |
| V2 | **An unclaimed voucher reserves nothing.** Claims are scheduled against the withdrawal deadline, and the server stops serving when the claim lag goes over budget. | A payer finishes a timed withdrawal before the server claims (x402 #3464, open) [P-S20]; Lightning replacement cycling (CVE-2023-40231..40234) [P-S42] | C | M13 |
| V3 | **A refund triggers settlement, and a refund epoch binds every voucher** (XBS-028). | Refunds never reached the receiver because the settle job skipped them (x402 #3730, open) [P-S25]; a stale voucher claimed after refund and top-up (our own audit, 2026-11-08) | C | M12 |
| V4 | **TTL is extended on every write, payouts are capped at the balance, and restoring an archived entry is tested.** | Archived or unclaimable long-lived channels (SDF one-way-channel #23, open) [P-S36] | C | M12 |
| V5 | **The state machine is tested two independent ways.** First, property tests and a fuzz model of the contract: balance ≥ claimed, payouts = deltas, replay is idempotent, refund cap. Second, black-box fault injection on the node and gateway. | LDK's channel fuzzer keeps finding real bugs [P-S45]; Jepsen found a bug TigerBeetle's own simulator missed [P-S56] | C, G | M12, M13 |
| V6 | **The binding answers the seven questions before code:** commitment format, verification, storage, double-spend, expiry, redemption and trust model. | Bindings that skip one leave it to implementers to diverge [P-S8] | C | M12 |
| V7 | **Upstream follows x402's rules:** spec-only PR first, reference implementation second, other SDKs third. Disclose majority-AI work. A human reviews before any non-draft PR. | PRs with "clear signs of unreviewed AI output" closed without review [P-S4] | C | M4, M12 |

### 6.3 Scoreboard rules (S)

| # | Rule | Failure it prevents | From |
|---|---|---|---|
| S1 | **Every case is a schema-validated record** (appendix C) with a stable id, a pinned spec commit, section and level (MUST/SHOULD/MAY), and `applies_if`. A record that fails validation is never scored. | x402 PR #2776: 46 of 52 vectors fell back to a bare GET [C-S41] | M7 |
| S2 | **The suite tests itself in CI** against an honest mock, a **strict** honest mock that rejects malformed input, and one sabotaged mock per case, each broken in exactly one way. Every case must catch its sabotage. | goodmeta: 3 wrong verdicts out of 5 on its first run, rewarding lenient facilitators [C-S48][C-S49] | M7 |
| S3 | **Result states:** `PASS`, `FAIL`, `WARN` (SHOULD missed), `NOT_APPLICABLE`, `CANNOT_ASSESS`, `INFRA_ERROR`, `RATE_LIMITED`, `UNDER_REVIEW`, `UNDER_DISCLOSURE`. "Skipped" and "unreachable" are shown, never hidden. | Coverage silently dropping out when a secret is missing (x402 e2e family selection) [P-S12]; goodmeta passing a NEAR-only facilitator on an EVM case | M7 |
| S4 | **A control run comes first.** The run starts with our reference node and an RPC health check; if either fails, the whole run is void. A failure before the first request reaches the target is `INFRA_ERROR`. | Ethereum Hive #1351: setup failures blamed on the client [C-S9] | M7 |
| S5 | **A public FAIL needs 2 of 3 attempts, spaced minutes apart.** A single failure is shown as intermittent. Timing checks get wide margins and record the measured value. | Hive #602 flaky timing verdicts [C-S8] | M8 |
| S6 | **Assert structured fields and on-chain state only**, never log or message text. | QUIC interop runner string-matching bug (PR #291); ERC-4337 message-substring checks [C-S38] | M7 |
| S7 | **Versioning.** Ids are never reused. Only results from the same suite version are compared. Stale rows turn grey. New cases are `tentative` (unscored) for 30 days. | Mixed-version tables; sudden rule changes (L2BEAT gives 6 months' notice) [C-S56] | M8 |
| S8 | **Evidence.** Each run writes `run.json`, testnet tx hashes and `SHA256SUMS`, plus a signed manifest. History is append-only. One command reproduces any verdict. | Unverifiable claims (DefiLlama delisting volumes it could not verify) [C-S58] | M8 |
| S9 | **Consent and budget.** Rules for testing other teams' facilitators:<br>• Only publicly advertised testnet endpoints, and only those in `scoreboard/targets.yaml`, which the user approves and agents cannot edit.<br>• 14 days' notice before the first publication; opt-outs (`scoreboard/optouts.yaml`) honoured within 48 h.<br>• A User-Agent naming the runner, with a methodology and opt-out link.<br>• At most one full run per 6 h per target, at most 1 request per second.<br>• HTTP 429 is recorded as `RATE_LIMITED`, never as a fail.<br>• Offer to cover the testnet fees our runs cost. | atsp's opt-in-only board had 0 projects; probing with no way to say no; facilitators pay fees for our settles [C-S43][C-S44][C-S63] | M7, M8 |
| S10 | **Security failures stay private** (a double settle, settling without valid authorization, a wrong amount or recipient). They are shown as `UNDER_DISCLOSURE` and published after a fix or 90 days. Agents never write exploit code, never contact anyone and never publish. | Public harm from an unfixed flaw [C-S43] | M7 |
| S11 | **Disputes.** Every result links to a dispute. A disputed case shows `UNDER_REVIEW` and is excluded from counts. A public register records each outcome. | WPT Interop's "the test does not test the spec" disputes [C-S18] | M8 |
| S12 | **No gaming, no conflicts.**<br>• Randomise amounts, nonces and payTo; rotate payer accounts; re-check a sample with fresh accounts.<br>• The scoreboard depends on neither the gateway nor any facilitator it measures.<br>• Our own nodes are flagged as ours.<br>• A conflict-of-interest statement says the gateway routes by these results. | IE9/SunSpider and Huawei benchmark special-casing; the AWS 2017 status page that went down with S3; benchmark pages with no conflict statement [C-S60][C-S61][C-S62] | M7, M8 |
| S13 | **Wording.**<br>• Results read "Passed N of M applicable cases (suite vX, spec @sha, Stellar testnet), last full run <date>"; also "Independent test results; not a certification, endorsement or security audit".<br>• Never "certified" or "compliant", and no x402 logo.<br>• Always show the denominator.<br>• The public board is sorted by name with no composite score. The gateway's routing score is a separate, documented formula. | Badges read as endorsements [C-S46] | M8 |

### 6.4 Facilitator security profile (USENIX Security 2026, arXiv 2607.19545)

All 15 facilitators the paper tested broke at least one of these rules; 14 broke SR5 and 14 broke SR7 [P-S2]. Each rule becomes one or more `security`-profile cases (prefix `XS-SEC-SRn-`). Our own reference nodes must pass all of them before M10 routes any payment. Any facilitator failing one is never routed to (P6), and the failure is handled under S10.

| Rule | Meaning | Stellar `exact` case idea |
|---|---|---|
| SR1 | Proof matches the declared requirements | Auth entry for a different amount, asset or payTo than `PaymentRequirements` is rejected |
| SR2 | Authorization is authentic | Tampered signature, wrong signer, wrong network passphrase are rejected |
| SR3 | Expired authorizations are rejected | Auth entry past its expiration ledger, or beyond `ceil(maxTimeoutSeconds / ledgerSeconds)`, is rejected |
| SR4 | Success only after on-chain settlement | `success: true` only with a tx we can find as successful on chain |
| SR5 | Fail fast on zero, dust or unsettleable proofs; idempotency; freshness bound | Zero amount, unfunded payer, reused payload: rejected at verify |
| SR6 | Fees and compute capped for sponsored transactions | Fee is from fresh simulation, never the client's bid; ceiling respected (default 50,000 stroops) |
| SR7 | Re-verify before settle | A payload valid at verify but broken before settle (balance moved, expiry passed) is not settled |
| SR8 | Settle only allowed shapes | Extra operations, sub-invocations, other signers, other token contracts, or the facilitator appearing in auth are rejected |

### 6.5 Process rules from the same research

- **Drift checks.**
  - Our TS voucher verifier vs the contract (V1).
  - Our facilitator vs `@x402/stellar` on the same conformance cases (differential, from M5).
  - The x402 monorepo runs a daily "SDK drift detected" bot [P-S23]. We run the same comparison in CI.
- **One test catalog.** One JSON catalog per network lists env keys, contract ids and paid routes, copying x402's e2e catalog [P-S6]. A missing secret makes a family show "not run"; it never silently disappears.
- **Advisories.** Security fixes are labelled and get a repository advisory; nothing ships as "feat" when it is a fix. Copied from x402, which fixed 25 SDK findings in Aug 2026 without advisories [P-S17]. `SECURITY.md` comes in M6.
- **CI hygiene.** Actions are pinned by SHA, with `permissions: contents: read` and `persist-credentials: false` [P-S12]. Testnet e2e runs on a schedule, not on every PR.

## 7. Repository and change rules

- **Layout** follows MILESTONES M1 and `MIGRATION.md`. Project-level tickets use `XST-NNN`; moved work keeps its `XBS-` ids; relay-mesh had none, so its follow-ups get `XST-` ids.
- **Ticket folder.** `work/<ticket>/` holds `CONTRACT.md`, `tests.lock`, the reviews, `EVIDENCE.md` and logs. It is the audit trail; keep it.
- **Git: an open decision for the user.** Until decided:
  - agents never commit or push (enforced by the hook);
  - writing agents run one at a time.

  If the user approves agent branch commits, parallel writers get one worktree each on disjoint directories.
- **Dependencies.** New dependencies only through a contract line. The Security reviewer checks the licence (G-LICENCE: OZ relayer code is AGPL, ideas only) and advisories. Installs need the user's approval.
- **Pins.** Stellar SDK, soroban-sdk, `@x402/*` and the spec commit pinned by conformance cases change together in one change.
- **SPDX header** on every source file. `TODO(<TICKET>)` only with a ticket id.
- **Secrets.** Throwaway testnet keys are generated at run time in `.cache/` (gitignored, mode 0600). Operator API keys for scoreboard targets come from env only and are never stored or logged (G-SECRETS).

## 8. Enforcement (what is hard, what is prose)

These rules are installed in `.claude/settings.json` and `.claude/hooks/`:

| Rule | How it is enforced |
|---|---|
| No edits to `.claude/**`, `CLAUDE.md`, `ENGINEERING.md`, `docs/GATES.md`, `scoreboard/targets.yaml` or `scoreboard/optouts.yaml` | `PreToolUse` hook on Edit/Write (`guard-edit.sh`); the user changes these by hand |
| No edits to files listed in any `work/*/tests.lock` | Same hook |
| No `git commit`/`push`, GitHub writes (`gh pr/issue/release`, `gh api -X POST`), or `npm/pnpm/cargo publish` | `permissions.deny` plus `PreToolUse` hook on Bash (`guard-bash.sh`) |
| No mainnet writes | The Bash hook blocks `stellar` deploy/invoke/upload/send against mainnet and any command setting `ALLOW_MAINNET` to true |
| No test or check command piped without `pipefail` | Bash hook |
| Reviewers cannot edit | Their agent files list no Edit/Write tools |
| Roles cannot spawn agents | No agent file lists the `Agent` tool |
| The scoreboard runner refuses targets not in `targets.yaml` and targets in `optouts.yaml`, and never publishes | Code, required by M7's contract and covered by locked tests |
| Everything else in this file | Prose, checked by reviewers and the user |

## 9. Parallelism and cost

- **In parallel:** reviewers, searches, evidence collection, and independent tracks once git and worktrees exist. M12 (contract, its own Cargo workspace) can run alongside Phase B.
- **In sequence:**
  - anything touching the same files;
  - the shared wire layer (M11) before batch settlement enters the node (M13);
  - pins that change together;
  - every Tier A writer step.
- **Cost.** At most 3-5 agents per ticket. Multi-agent work costs about 15x the tokens of a chat [A-S7]; spend it on independent review, not on more writers.
- **Model tiers.**
  - Opus: contracts, tests and code on Tier A, and both reviewers.
  - Sonnet: the Verifier, the Claims auditor, the Results steward, and Tier B and C implementation.

## 10. Anti-patterns (forbidden)

| Anti-pattern | Control |
|---|---|
| Implementer grades or closes its own ticket | Only the user sets DONE; reviewers get fresh context |
| Editing, skipping or weakening tests to go green | `tests.lock` plus the hook |
| Special-casing known inputs, vectors or test accounts | Randomised inputs, rotated accounts, sabotaged mocks, independent vectors |
| "All tests pass" without a fresh, full, unpiped run | `EVIDENCE.md` with exit codes and tree hash; `pipefail` hook |
| Treating a timeout as "failed" and paying again | P1-P3, plus fault-injection tests |
| Trusting a facilitator's `success` | P5 on-chain confirmation |
| Off-chain check looser than on-chain | V1 differential test |
| Testing a service that did not advertise itself, or publishing without notice | S9, hook-protected target and opt-out lists, the Results steward |
| A case that rewards a lenient facilitator | S2 strict mock and sabotaged mocks |
| Working around a closed gate | `BLOCKED(<gate>)` is accepted |
| Agents editing their own rules or the target list | The hook |
| Commit, push, publish, post, mainnet write | Deny rules plus the hook; G-VALUE, G-OUTREACH |
| Inventing constants, header names or expected values | Principle 10; reviewers check the spec line |
| Spawning many agents "to be thorough" | 3-5 per ticket |
| Reviewer given the writer's narrative | The reviewer prompt holds diff + contract + spec only |
| Fixing style findings | Correctness and security only |
| Persona prompts as a control | Checklists, the Trail of Bits skills, linters |

## Appendix A: `CONTRACT.md` template

```markdown
# <TICKET>: <title>
Tier: A | B | C        Milestone: M<n>        Date: <yyyy-mm-dd>
Approved by the user: <date or "pending">

## Goal
One paragraph.

## Acceptance criteria
- [ ] ... (copied from MILESTONES / TASKS, made checkable)

## Files in scope
- path/... (anything else is out of scope)

## Spec, binding or case-record changes first
- sections touched, or "none"

## Gates touched
- G-... and how this ticket stays inside it

## Rules covered (ENGINEERING section 6)
- P<n> / V<n> / S<n> / SR<n>: how

## Evidence to collect
- command → expected result (testnet runs: throwaway keys, which targets)

## What these checks cannot catch
- ...

## Out of scope
- ...
```

## Appendix B: `EVIDENCE.md` template

```markdown
# Evidence: <TICKET>
Tree hash: <git rev or sha256 over tracked files>     Last edit: <time>     Verifier run: <time>

| # | Command (run with set -o pipefail) | Exit | Start | Log |
|---|---|---|---|---|
| 1 | bash scripts/check.sh | 0 | ... | work/<ticket>/logs/check.log |
| 2 | sha256sum -c work/<ticket>/tests.lock | 0 | ... | ... |

## Red run (before implementation)
Which tests failed and why (must match the contract).

## Testnet evidence
tx hashes, ledgers, RPC endpoint, run.json path.

## Not run, and why
- ...

## What a green result here does not establish
- ...
```

## Appendix C: conformance case record (S1)

One YAML file per case in `packages/conformance/cases/`, validated by a JSON Schema in CI. Adapted from [C: Adoptable design A].

```yaml
id: XS-SETTLE-004            # stable, never reused; a change of meaning gets a new id
title: Settle submits exactly the authorized amount to payTo
status: active               # active | tentative | deprecated
profile: core                # core (MUST) | optional (SHOULD/MAY -> WARN) | resilience | security
spec:
  doc: x402-foundation/x402 specs/x402-specification-v2.md
  commit: <git sha>
  section: "<section>"
  level: MUST
  quote_sha256: <hash of the quoted clause>
  scheme_doc: specs/schemes/exact/scheme_exact_stellar.md@<sha>#<section>
applies_if:
  supported_kind: { x402Version: 2, scheme: exact, network: "stellar:testnet" }
preconditions: [payer funded, /supported answered 200 within 10 s]
inputs:
  randomize: [amount_stroops, nonce, payTo_from_pool]
request: { method: POST, path: /settle, body_template: settle_v2.json }
expected:
  http: { status: 200 }
  body: ["success == true", "transaction matches ^[0-9a-f]{64}$"]
  chain: ["tx successful on stellar:testnet", "transfer amount/asset/payTo match the requirement"]
  timing: { max_seconds: 30 }
side_effects: { moves_testnet_funds: true, max_cost_xlm: 0.01, facilitator_pays_fee: true }
flake_policy: { attempts: 3, spacing_seconds: 120, fail_if: "2 of 3 implementation failures" }
evidence: [request_sha256, response_body, tx_hash, ledger, rpc_endpoint, runner_region]
history: { added_in: "1.0.0", changed_in: [], deprecated_in: null }
sabotage_mock: mocks/sabotage/XS-SETTLE-004.ts   # the one-way-broken facilitator this case must catch
disputes: []
```
