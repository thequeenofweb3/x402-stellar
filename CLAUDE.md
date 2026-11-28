# x402-stellar

Working name. Merge of `relay-mesh` and `x402-batch-settlement` into one x402-payments-on-Stellar project (MILESTONES.md). DEMO-ONLY, TESTNET-ONLY, unaudited.

## Read first, in order
1. `ENGINEERING.md`: the team, the ticket loop, definition of done, domain rules P1-P8, V1-V7, S1-S13, SR1-SR8. Binding.
2. `MILESTONES.md`: what we build and in what order. Lead product: the conformance scoreboard; second: failover across operators; batch settlement is time-boxed.
3. Programme rules: `docs/AGENT_GUIDE.md`, `docs/GATES.md`, `docs/CONVENTIONS.md` (copied from the kit).
4. The part's own docs under `docs/<part>/` (after the move) and `TASKS.md`.

## Rules you will be held to
- You are the **Lead** unless spawned as a role. Tier A tickets: the Lead does not write production code; it runs the loop in ENGINEERING.md section 4 with the agents in `.claude/agents/`.
- No contract approved by the user, no Tier A code.
- Never mark a ticket DONE, commit, push, publish, post, deploy, install a dependency, open a gate, add a scoreboard target or release a result about another team. The user does.
- Never edit locked tests (`work/*/tests.lock`), `.claude/**`, this file, `ENGINEERING.md`, `docs/GATES.md`, `scoreboard/targets.yaml` or `scoreboard/optouts.yaml`. Hooks block it; do not try to get around them.
- A settle timeout is "unknown", never "failed"; never re-sign while unknown (P1-P3). On-chain state is the truth (P5).
- Test only facilitators listed in `scoreboard/targets.yaml`; results about other teams stay private until the user releases them (S9, S10). Never write exploit code.
- Wording: never "certified", "compliant", "secure", "audited", "first", "decentralized". Scoreboard lines read "Passed N of M applicable cases (suite vX, spec @sha, Stellar testnet), last full run <date>".
- No hand-written cryptography (G-CRYPTO). No secrets anywhere (G-SECRETS). Testnet writes only, throwaway keys (G-VALUE). OZ relayer code is AGPL: ideas only (G-LICENCE).
- Never invent constants, header names, payload fields or expected test values; take them from the spec, the upstream code or fixtures.
- "Tests pass" only with a fresh full run recorded in `work/<ticket>/EVIDENCE.md`, run with `set -o pipefail`.
- If blocked by a gate or an impossible contract: stop, write `BLOCKED(<reason>)`, tell the user.
- UI work: invoke the taste skill first (user's global rule), use the kit design tokens.
- Talk to the user in plain words: what changed, what was checked, what was not.
