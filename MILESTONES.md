<!-- SPDX-License-Identifier: Apache-2.0 -->
# Milestones

Date: 2026-11-28 (narrowed after the 2026-11-27 market research). Working name: **x402-stellar** (name and repository not decided yet). Merge of `relay-mesh` and `x402-batch-settlement` into one x402-payments-on-Stellar project.

Three parts. **Part 0** is what the market research says, what is left for us after the competitors, and the go-to-market strategy that follows. **Part 1** takes the merged project to a working MVP in 15 milestones. **Part 2** is how the project is built after the MVP.

Status words: `done` (merged, checks green, evidence linked), `in progress`, `planned`. Sizes are effort, not dates: S about 1 day, M 2-3 days, L about a week. Every milestone ends with the full check (`bash scripts/check.sh`) green, its evidence committed, and a short public update with a real capture (draft only; the user posts).

How every milestone is built (team, ticket loop, domain rules P/V/S/SR, enforcement) is in [`ENGINEERING.md`](ENGINEERING.md). Risk tiers: **Tier A** (contract approved by the user before code) M7, M8, M10, M11, M12, M13; **Tier B** M1, M2, M3, M5, M6, M9; **Tier C** M4, M14, M15. M12 also changes contract bytes and voucher encodings.

Gates carry over from both projects and never relax:
- **G-VALUE**: testnet only; no mainnet writes. Nodes keep refusing to start on mainnet without `ALLOW_MAINNET=true`. Reading mainnet is allowed.
- **G-CRYPTO**: no hand-written cryptography. Everything is unaudited and labelled DEMO-ONLY.
- **G-LEGAL**: no custody; no hosted mainnet facilitator or gateway before counsel review.
- **G-LICENCE**: OpenZeppelin's relayer and its x402 plugin are AGPL-3.0, so we may use their ideas only, never their code.
- **G-NOVELTY**: no "first" or "novel" claims; prior art is in `PRIOR-ART.md` and the research notes.
- **G-OUTREACH**: drafts only; the user sends. This includes every conformance result about another team's facilitator.
- **G-SECRETS**: `.relaymesh/` and `.cache/` are never copied or published.

## Part 0: Market and go-to-market

Full notes, every fact with a URL and date: [`research_notes/x402 Stellar market analysis/`](research_notes/x402%20Stellar%20market%20analysis/). The files are `platform_competitors.md`, `module_competitors.md`, `market_sentiment.md` and `gtm_evidence.md`, all dated 2026-11-27. Key upstream facts below were re-checked on GitHub the same day.

### What the research found

| Finding | Source note | What it changes |
|---|---|---|
| **Stellar already has many `exact` facilitators.**<br>• OpenZeppelin's "Built on Stellar" facilitator is free and SDF-backed, on testnet and mainnet.<br>• SCF #45 funded three more: Rail402 ($125K), 57blocks' AgentSmith ($122K) and Rumble Fish ($78K).<br>• Vellar, accensa, Veridex, Periplo and the Coinbase testnet facilitator also exist.<br>• At least 7 implementations in total. | platform, gtm | Never pitch "a Stellar facilitator". Our own nodes are reference nodes for testing, not the product. The other facilitators are what we test and route to. |
| **No public conformance suite covers Stellar facilitators.**<br>• About five generic x402 suites exist; none covers Stellar.<br>• Upstream conformance PR #2776 is open and unreviewed.<br>• A USENIX Security 2026 paper found security-rule violations in all 15 facilitators it tested. | module, sentiment | **The scoreboard is the lead product.** It is cheap to run, already works (29 cases), and is useful to SDF's docs and every operator. Feed the Stellar cases into #2776 instead of competing with it. |
| **No Stellar failover layer runs across operators.**<br>• `@x402/core` (about 2.6M downloads/month) takes several facilitators but fixes one per network and scheme at startup.<br>• Tollway (`vegaforge/tollway`) merged a client-side failover client on 2026-11-23; it has no operator federation and no scoring.<br>• Route402 is EVM-only, with one verify fallback. | module, platform | **The gateway is the second product.** Also ship the failover logic as a small client package, because client-side failover may be enough for most sellers. |
| **Batch settlement runs upstream on EVM and SVM, but not on Stellar.**<br>• `specs/schemes/batch-settlement/` has EVM, SVM and Cloudflare bindings.<br>• PayAI runs it on Solana mainnet (2026-10-22).<br>• **#3341 is open, has 1 comment and no maintainer reply, and has not moved since 2026-09-01. Its author (Eras256) offered to write the Stellar binding.** | module, platform, gtm | **An upstream contribution, time-boxed; not a product.** Reply on #3341 soon and offer to co-author. Upstream wants spec-only PRs (an SDF reviewer said so on #3859). |
| **SDF already ships the same channel pattern under MPP.**<br>• `stellar-experimental/one-way-channel` (Apache-2.0, unaudited, last push 2026-08-20) powers "session" mode in `@stellar/mpp` (about 9.3K downloads/month).<br>• It uses one contract per channel, no multi-voucher claim and no nonce-guarded refund.<br>• Fermah Pay (SCF #45, $65K) sells prepaid deposit-and-draw-down. | module, gtm | The binding must say why a seller picks x402 batch-settlement over MPP session: one x402 client across EVM, Solana and Stellar; many channels in one contract; many claims in one transaction. Align the commitment format with one-way-channel where we can and cite it. |
| **Demand is small, and on Stellar it is close to zero.**<br>• All of x402 in October 2026: 5.1M transactions, about $274K.<br>• Visa's crypto lead: about $50K a week across x402 and MPP, flat for 6-8 months.<br>• One community indexer counted 2,540 Stellar mainnet x402 payments (March to September 2026), from 37 buyers. 62% came from one seller in one day.<br>• No major tracker measures Stellar. | sentiment | **Do not claim market pull.** Fund with grants, as a public good. A read-only Stellar x402 index gives us our own demand evidence (M9). |
| **One facilitator dominates.**<br>• Coinbase handled 56.5% of x402 transactions in the 5 days to 2026-11-26.<br>• On Stellar, OpenZeppelin's is the documented mainnet option.<br>• The SDF-OpenZeppelin partnership runs to December 2026, and OpenZeppelin has a new owner. | sentiment, gtm | Supports the gateway. Use it as a pitch angle, not a prediction. |
| **Fees cut both ways.**<br>• The typical Stellar price is 0.001 USDC per call.<br>• Coinbase charges $0.001 per settlement after a free tier, which is 100% overhead on a 0.001 USDC call.<br>• Stellar's quoted "$0.00001" fee leaves out Soroban contract costs. | sentiment, gtm | Quote only Soroban fees we measured on testnet (M14). |
| **Facilitation earns almost nothing.**<br>• OpenZeppelin is free; PayAI charges gas plus 30%.<br>• No staking or slashing facilitator network exists anywhere. | gtm, module | **The staking registry is frozen.** For identity and reputation, look at `trionlabs/stellar-8004` before building more. |
| **Getting new Stellar schemes merged is slow and crowded.**<br>• Six or more "`upto` for Stellar" PRs are open and none has merged after 3+ months.<br>• The repo has about 470 open PRs.<br>• The SCF x402 RFP was removed on 2026-10-16.<br>• SCF's final payment tranche requires being "Live on Mainnet". | gtm | Win SDF reviewers over before opening the PR, and plan for a merge around Q3 2027. Apply to SCF through the Open Track, and settle the mainnet-tranche conflict with G-VALUE before applying. |
| **MCP tooling is a commodity.** The official `@x402/mcp` (about 48K downloads/month) and at least six Stellar tools exist. | module | Frozen; kept as-is. |
| **Freighter was renamed Varial in the Stellar docs (2026-10-29).** | gtm | All docs and demos say "Varial". |

### What is left for us

| Piece | Who else has it | Our role | Effort share |
|---|---|---|---|
| **Conformance scoreboard for Stellar facilitators** | Nobody. Generic suites skip Stellar; #2776 is chain-agnostic and unmerged. | **Lead product** | Most |
| **Failover across independent operators** (gateway, plus a client package) | Tollway (client-side only), Route402 (EVM only) | **Second product** | Large |
| **Read-only Stellar x402 settlement index** | One community indexer; no major tracker | Supporting evidence; feeds the scoreboard | Small |
| **Stellar binding of x402 `batch-settlement`** | Nobody yet. Eras256 may write it, and SDF's MPP session covers the use case under another protocol. | **Upstream contribution, time-boxed** | Capped (M12-M13) |
| Our own facilitator nodes | 7+ facilitators | Reference nodes for tests and drills only | Maintenance |
| Staking/slashing registry, MCP tool, batch-router | MCP: many. Registry and router: none, but no demand. | **Frozen.** Moved in, tests kept, no new work, labelled prototype | None |

### Positioning

**One line:** know which x402 payment servers on Stellar actually work, and keep getting paid when one goes down.

| Piece | For | What it does | Status today |
|---|---|---|---|
| **Scoreboard** | Facilitator operators, SDF docs, sellers choosing a facilitator | Runs the same test cases against every public Stellar facilitator on a schedule. Shows pass/fail per case with transaction evidence and history. | Suite works (29 cases); OpenZeppelin's hosted facilitator passed 22/22 applicable cases; not yet run against others |
| **Failover** | Sellers who cannot depend on one facilitator | The gateway routes each payment to the best-scoring healthy facilitator and fails over. The same logic ships as a client package for sellers who want no gateway. | Gateway works on testnet across our own two nodes (13 payments, 0 dropped, median failover about 3.9 s); no client package yet |
| **Batch settlement for x402** | Agents paying 0.001 USDC per call at high frequency; x402 spec maintainers | Deposit once, sign a voucher per call, settle many calls in one transaction, with the same x402 client as on EVM and Solana | Testnet; draft spec for #3341 not yet posted |

Wording rules for every surface:
- Lead with what a person gets: see which payment servers pass; get paid when one is down; a thousand calls for one settlement.
- Never lead with protocol names.
- Never say "first", "secure", "audited", "certified" or "decentralized".
- A scoreboard result is "passed N of M test cases on <date>", never a rating of the operator.

### Who it is for (in order of evidence)

1. **Stellar facilitator operators.** There are at least 7, three of them SCF-funded. They get a neutral test result and bug reports; later, traffic through the gateway.
2. **SDF's agentic-payments docs and DevRel.** They already list "community facilitators" with maturity notes, but have no test results to back those notes.
3. **Sellers of paid APIs on Stellar.** They need to keep earning when a facilitator is down. There are few today; 5-10 on testnet is the realistic first target.
4. **x402 spec maintainers and agent builders.** For them: the Stellar batch-settlement binding and its reference contract.

### Channels and order (all drafts; the user sends)

1. **Reply on x402#3341** (time-sensitive): credit the issue author, offer to co-author, link the measured host-limit answer, cite one-way-channel.
2. **Private results to each facilitator operator** before anything is public, with an invitation to join the testnet mesh.
3. **Weekly Stellar developer meeting demo:** the scoreboard, plus live failover across operators.
4. **stellar-docs PR** linking the scoreboard from the community-facilitators table. Vellar got listed the same way.
5. **Upstream, issue first:**
   - Stellar conformance cases offered on #2776.
   - The health-aware facilitator client offered to `@x402/core`.
6. **Spec-only batch-settlement PR** after M12, with SDF reviewers asked first. AI use disclosed, as the repo requires.
7. **SCF:** an Open Track Build application in the next round after #46 (dates not posted yet; check the site). Ask for $65-125K, the range past x402 awards fell in. Get a referral first: 63% of SCF #45 winners had one.
8. **Plain X posts with real captures.** For example: "which payment servers passed this week"; "your API keeps getting paid when a payment server goes down".
9. **Not used:** Drips Stellar Wave (user rule: never apply the Stellar Wave label).

### Business model (sequence)

1. Grants: SCF Open Track, then an Audit Bank request for the channel contract.
2. Paid conformance runs and integration support for facilitator operators, for example a private run before a release.
3. Optional paid failover/SLA tier, only if sellers ask.

There are no settlement-fee or slashing revenues in any plan. A hosted mainnet gateway comes only after audit, written approval (G-VALUE) and counsel (G-LEGAL).

### Twelve-month success metrics

- Scoreboard covering at least 5 Stellar facilitators, re-run at least monthly, with history.
- At least 2 operators fix a reported finding or link their result.
- 1 stellar-docs link to the scoreboard and 1 developer-meeting demo.
- 3-5 outside facilitators routable through the gateway on testnet, at least 2 of them SCF-funded teams.
- Failover client package: 500-2,000 npm downloads a month once published. For scale: `@x402/stellar` gets about 26.9K a month.
- Stellar conformance cases accepted upstream (#2776 or its successor).
- 1 batch-settlement spec PR opened with an SDF reviewer engaged; merged by Q3 2027, or our contract cited as the reference implementation.
- 1 SCF award.
- 30-75 GitHub stars. The best Stellar facilitator has 29, and SDF's Stellar x402 repo has 9.

## What the MVP is

One repository where an investor or a reviewer sees, in five minutes:

1. **The scoreboard:** the conformance suite run against at least 5 Stellar testnet facilitators (our reference nodes plus outside ones), with per-case transaction evidence and run history. Each operator saw their result before publication.
2. **Failover across operators:**
   - An agent pays a Stellar paid API through the gateway, routed by score across our nodes and at least 2 outside facilitators.
   - Kill a node and the payment still settles; unknown outcomes are counted and resolved.
   - The same failover works without the gateway, through the client package.
3. **Real Stellar activity:** a read-only index of Stellar mainnet x402 settlements by month and by facilitator.
4. **Batch settlement:** the v2 channel contract on testnet. An agent pays N calls with vouchers through the same node, and one claim settles them, with measured cost per call against `exact`. The spec PR is drafted.
5. **One console** showing all four, with provenance on every figure.

The MVP is done when all five run from this repo, the console shows them, and the release notes say plainly what works and what does not.

Not in the MVP:
- Mainnet writes (never; G-VALUE).
- A hosted public gateway.
- New work on the staking registry, MCP tool or batch-router.
- Smart-wallet payers for the channel (XBS-010).
- Upstream `@x402/core` mechanism adapters (XBS-011), unless maintainers invite them.

## Part 1: MVP (15 milestones)

### Phase A: Move in (M1-M6)

Both projects arrive unchanged, with their own checks green, before anything is merged or rewritten. M4 sits here because the #3341 reply is time-sensitive and needs nothing else.

| # | Milestone | Size | Done when | Status |
|---|---|---|---|---|
| M1 | Backup and monorepo scaffold | S | • Tarball of both projects without `target/`, `node_modules`, `.cache`, `.relaymesh`, `web/dist`, `site/dist`, `.astro`.<br>• pnpm workspace and `scripts/check.sh`.<br>• `docs/adr/ADR-0001-monorepo.md` (amends kit ADR-0002 as the other kits did), `MIGRATION.md`, root `docs/GATES.md`. | in progress (2026-11-28, `work/XST-001/`; awaiting user sign-off) |
| M2 | relay-mesh moves in | M | • 9 packages under `packages/` and the Cargo workspace under `contracts/` (registry, batch-router, simple-account; soroban-sdk 28).<br>• Typecheck, vitest and `cargo test` pass.<br>• The recorded e2e and conformance logs are kept byte-identical under `docs/relay-mesh/evidence/`.<br>• Testnet contract ids are moved as config, never with keys. | in progress (2026-11-28, `work/XST-002/`; awaiting user sign-off) |
| M3 | x402-batch-settlement moves in | M | • `packages/scheme-batch-settlement` (from `src/`).<br>• Channel contract as its own Cargo workspace (soroban-sdk =25.3.2, Rust 1.97.1) until M12.<br>• `web/` and `site/` moved.<br>• 35 TS tests, 19 contract tests and `fixtures/` pass unchanged; `drafts/` kept as-is. | in progress (2026-11-28, `work/XST-003/`; awaiting user sign-off) |
| M4 | #3341 reply ready to send | S | • Draft rewritten as a reply: credits the issue author, offers to co-author, links the measured host limit (`seq + 3,110,399`), cites one-way-channel and MPP session, and says why x402 batch-settlement over MPP session.<br>• `PRIOR-ART.md` updated with this research.<br>• The user can send it from here on. | planned |
| M5 | One toolchain | L | • relay-mesh ported to `@stellar/stellar-sdk` 17.x: about 56 XDR call sites, and the root override removed.<br>• One TypeScript version and one test runner across the workspace.<br>• Interop tests re-run against the current official `@x402/core` and `@x402/stellar` (the projects pinned 2.28.0).<br>• All earlier tests pass. | planned |
| M6 | CI, one docs set, naming, freezes | M | • GitHub Actions runs `scripts/check.sh` with Node and Rust caches.<br>• Docs moved under `docs/<part>/`.<br>• One glossary: the batch-router becomes "multi-transfer batching", distinct from the `batch-settlement` scheme.<br>• "Varial" replaces "Freighter".<br>• A claims linter covers G-NOVELTY wording and the scoreboard wording rule.<br>• Staking registry, MCP tool and batch-router marked FROZEN in their READMEs.<br>• Every link resolves. | planned |

### Phase B: Scoreboard (M7-M9), the lead product

| # | Milestone | Size | Done when | Status |
|---|---|---|---|---|
| M7 | Conformance against any facilitator | L | • The suite takes any facilitator URL plus optional operator-supplied API key (env only, never stored).<br>• A third-party profile runs on public testnet endpoints only, rate-limited, paying with throwaway testnet keys.<br>• Each result row carries the case, verdict, transaction hash and run date.<br>• Run against our reference nodes, OpenZeppelin's testnet facilitator and every public Stellar testnet facilitator we can reach (Rail402, Vellar, Coinbase testnet, accensa and others).<br>• Cases are schema-validated records (ENGINEERING appendix C) covering the 29 existing cases plus the facilitator security profile SR1-SR8; the suite self-test (honest, strict and one sabotaged mock per case) is green (S1-S3).<br>• Control run first; INFRA_ERROR and RATE_LIMITED kept apart from FAIL (S4, S6).<br>• The runner refuses any target missing from `scoreboard/targets.yaml` (user-edited only) or listed in `optouts.yaml`, identifies itself in its User-Agent and keeps to the rate budget (S9).<br>• Results stay private (G-OUTREACH, S10). | planned |
| M8 | Scoreboard with history | M | • Scheduled runs (weekly) append to a signed, append-only results history with tx hashes (S8); a public FAIL needs 2 of 3 spaced attempts (S5); new cases tentative for 30 days (S7).<br>• Dispute link and false-positive register; a 14-day notice before any first publication (S9, S11); wording per S13; Results steward review clean.<br>• A generated JSON plus a static page (v0).<br>• A per-operator results draft for the user to send before anything goes public.<br>• Our cases exported in #2776's vector format, with a draft comment for #2776. | planned |
| M9 | Stellar mainnet x402 index | M | • Read-only indexer (G-VALUE: reads only) over Stellar mainnet settlements made by known facilitator fee accounts.<br>• Monthly counts, buyers, sellers and amounts per facilitator, with the method written down.<br>• Checked against the community indexer's March-September 2026 figures.<br>• Feeds the scoreboard's "seen settling on mainnet" column. | planned |

### Phase C: Failover across operators (M10-M11), the second product

| # | Milestone | Size | Done when | Status |
|---|---|---|---|---|
| M10 | Gateway routes across outside operators | L | • Outside facilitators configured as routable nodes for `exact`: OpenZeppelin's testnet facilitator plus at least 2 others from M7.<br>• Ordering uses scoreboard results plus live health and sponsor-account monitoring; a facilitator failing a security-profile case is never routed to (P6, P7).<br>• Three outcomes (paid, not paid, unknown); failover resends the same signed auth entry and never re-signs while unknown; unknowns resolved before the auth entry expires; success confirmed on chain (P1-P5).<br>• Our reference nodes pass all SR1-SR8 cases first.<br>• Failover drills cover our nodes being killed, frozen and losing a settle response.<br>• Unknown-outcome cases counted and resolved in the log.<br>• A recorded testnet run committed. | planned |
| M11 | One wire layer and the failover client package | M | • `packages/protocol` holds the x402 v2 types for both schemes, one header codec (`PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE`, `PAYMENT-RESPONSE`) and one facilitator HTTP client; the batch-settlement package's `http.ts` duplicates are deleted.<br>• `packages/failover-client`: a health-aware multi-facilitator client usable with `@x402/core` and no gateway, with tests and a drop-in example; one idempotency key per buyer intent and spend caps on by default (P6, P8).<br>• Draft issue for `@x402/core` ready. | planned |

### Phase D: Batch settlement, time-boxed (M12-M13)

Cap: two weeks of work in total. If Eras256 or SDF posts a Stellar binding before M12 starts, stop at M12 and offer our contract and measurements as the reference implementation instead (see checkpoints).

| # | Milestone | Size | Done when | Status |
|---|---|---|---|---|
| M12 | Channel contract v2 (needs user approval: changes bytes) | L | • Refund epoch bound into the voucher (XBS-028).<br>• Instance TTL extended in `claim` and `refund`, with property tests on the accounting invariants (XBS-029).<br>• A test that restores an archived entry and then claims (XBS-016).<br>• Configurable TTL extension (XBS-017).<br>• Commitment domain aligned with one-way-channel where the designs allow.<br>• Ported to soroban-sdk 28 with one Cargo workspace.<br>• Vectors checked by an independent Python implementation (XBS-015).<br>• A CI differential test: the TS voucher verifier and the contract give the same answer on every mutated voucher (V1; the class behind GHSA-5cgh-j82v-jvrj).<br>• Redeployed and re-recorded on testnet.<br>• Spec-only PR draft updated to the new bytes. | planned |
| M13 | Batch settlement through the node | M | • `FacilitatorNode` advertises `exact` and `batch-settlement` in `/supported`, and `verify`/`settle` dispatch by scheme; the `node:http` facilitator server is retired.<br>• Voucher manager persisted in `packages/store` (XBS-026); claims scheduled against the withdrawal deadline, serving stops when claim lag passes its budget, a refund triggers settlement (V2, V3).<br>• Fault-injection tests on the node for deposit, claim and refund (V5).<br>• Testnet USDC supported.<br>• Recorded session through the gateway: deposit, N vouchers, one claim, one refund. | planned |

### Phase E: Product surface (M14-M15)

| # | Milestone | Size | Done when | Status |
|---|---|---|---|---|
| M14 | Report and one web console | L | • A generated report covering:<br>&nbsp;&nbsp;– measured Soroban fees per paid call for `exact` and `batch-settlement` at N = 1/10/100/1,000 and a 0.001 USDC price;<br>&nbsp;&nbsp;– failover times;<br>&nbsp;&nbsp;– unknown-outcome counts;<br>&nbsp;&nbsp;– index figures.<br>• `web/` with four sections: Scoreboard, Failover, Stellar activity, Pay many settle once.<br>• Replaces the plain-HTML health board.<br>• Built with the taste skills on the kit design tokens.<br>• Works at 375 px, light and dark; provenance chip on every figure. | planned |
| M15 | MVP release | M | • README, DEMO and PITCH rewritten (lead with the scoreboard and failover, never demand).<br>• `site/` docs merged.<br>• `pnpm audit --prod` and an a11y pass (XBS-031).<br>• Demo video; tag `v0.1.0`; release notes list what works and what does not.<br>• Static console and public scoreboard deployed only after the user approves and every operator has seen their results.<br>• Drafts ready for the user: operator invitations, the docs PR, the #2776 comment, the `@x402/core` issue, the batch-settlement spec PR, the SCF interest form, X posts with captures. | planned |

### Order and dependencies

```
M1 ─► M2 ─► M5 ─► M6 ─► M7 ─► M8 ─► M10 ─► M11 ─► M13 ─► M14 ─► M15
M1 ─► M3 ─► M4  (user can send the #3341 reply here)
                  M7 ─► M9 ─► M14
      M3 ─► M12 ─► M13
```

M4 goes first after the move because replying on #3341 costs nothing and the window may close. The scoreboard (M7-M8) comes right after the toolchain, because it is the cheapest unique piece and needs nothing else. M12 can run alongside Phase B, since the channel contract is its own Cargo workspace until it moves to soroban-sdk 28. M13 needs the shared wire layer from M11.

## Part 2: After the MVP

Dates are targets, not commitments. All outreach is drafted for the user and sent by the user (G-OUTREACH).

| Phase | Target | Contents | Done when |
|---|---|---|---|
| P1 Operators and docs | Dec 2026-Q1 2027 | • Private results sent to each operator.<br>• Invitations to Rail402, Vellar, Rumble Fish, 57blocks, accensa and OpenZeppelin to be routable on the testnet gateway.<br>• Developer-meeting demo.<br>• stellar-docs PR linking the scoreboard.<br>• Monthly public runs after operators have seen theirs. | 5+ facilitators scored; 2+ operators act on a finding; docs link merged |
| P2 Upstream | Dec 2026 (reply) to Q3 2027 (merge) | • #3341 reply sent after M4.<br>• Spec-only batch-settlement PR after M12, SDF reviewers asked first.<br>• Stellar cases on #2776.<br>• `@x402/core` failover issue, then a PR if invited.<br>• XBS-011 adapters only if maintainers invite them. | spec PR merged or a written decline; conformance cases accepted |
| P3 Funding | next SCF round after #46 | • Open Track Build application, $65-125K, with milestones tied to the scoreboard and failover client.<br>• Mainnet-tranche handling agreed with SCF first.<br>• Audit Bank request for the channel contract after an award. | application submitted; award or written decline |
| P4 Harden | Q1-Q2 2027 | • External review of the channel contract and of the trust-model memo.<br>• Threat model for running tests against other teams' facilitators.<br>• Smart-wallet, contract-account and CAP-71 payers tested (XBS-010).<br>• `claim_and_refund` (XBS-012).<br>• Supply-chain review. | review report published; findings fixed or tracked |
| P5 Reputation and stake decision | Q2 2027 | • Decide whether scoreboard results publish to `trionlabs/stellar-8004` reputation registries.<br>• The staking registry stays frozen unless 8+ operators and real volume exist (relay-mesh's own Phase 3 gate). | written decision |
| P6 Mainnet pilot | gated by G-VALUE and G-LEGAL | Capped mainnet gateway or failover client for one design-partner seller, after audit, written approval and counsel | approval on file, or a written no-go |
| P7 Sustainability | Q3-Q4 2027 | Paid conformance runs for operators; integration support; paid failover tier only if sellers ask | 1-2 paid engagements and a written decision |

### Checkpoints (decide, do not drift)

- **The #3341 author or SDF posts a Stellar batch-settlement binding first:** review it, offer our measured host-limit data and contract as the reference implementation, and drop our spec PR. Skip M13 if M12 has not started.
- **Upstream #2776 (or another official suite) adds Stellar cases:** contribute ours to it and run the scoreboard on the official suite instead of our own.
- **`@x402/core` ships runtime failover, or an official x402 router supports Stellar:** keep the scoreboard and give the failover client upstream; stop gateway work.
- **No outside facilitator agrees to be routed through the gateway within about 12 weeks of the invitations:** drop the gateway story; keep the scoreboard and the client package.
- **An operator objects to being tested:** stop testing them, remove their results, and record the objection.
- **OpenZeppelin's free facilitator changes terms when the SDF partnership ends (Dec 2026):** lead the pitch with failover; offer sellers the client package.
- **Stellar mainnet x402 volume (our M9 index) still under about 10K payments a month by mid-2027:** stop seller-facing work; keep the scoreboard and the upstream specs.
- **SCF requires mainnet for the final tranche and G-VALUE is still closed:** accept the lost tranche or defer applying. Never write to mainnet to unlock a payment.
