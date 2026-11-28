<!-- Copied from the Stellar Institutional Kit programme docs (docs/AGENT_GUIDE.md) on 2026-11-28 so this repo carries its own rules. ENGINEERING.md adds stricter rules; where they differ, the stricter rule wins. Paths below such as docs/THIRD_PARTY.md, docs/ARCHITECTURE.md, docs/CHANGELOG.md and docs/decisions/ mean the kit's own docs folder (stellar-institutional-kit/docs/), not this repo. -->
# Agent guide

You are an agent picking up a project in this repo. Follow this exactly.

## Read order (do not skip)

1. This file.
2. `docs/GATES.md` and `docs/CONVENTIONS.md`.
3. `docs/ARCHITECTURE.md` (the part relevant to your project).
4. Your project's `README.md`, `SPEC.md`, `ARCHITECTURE.md`, `BUILD-PLAN.md`, `TASKS.md`, `RISKS.md`, `PRIOR-ART.md`.
5. The discovery notes your project's `SOURCES.md` points to. Notes live in `../zero-to-one-discovery/notes/`. They are research output, not truth: facts are tagged with trust levels; re-verify anything you build on.

## How to take work

1. Open your project's `TASKS.md`. Pick the lowest-numbered task whose dependencies are `DONE` and whose status is `TODO`.
2. Change its status to `IN-PROGRESS` with the date. One task at a time.
3. Do the work inside your project directory only. If you need a change in another project, write it under "Cross-project requests" in your `TASKS.md` and stop.
4. Meet the task's acceptance criteria and the Definition of Done below.
5. Set the status to `DONE` with the date and a one-line note. If blocked, set `BLOCKED(<gate or reason>)`.

## Definition of done

- Code compiles and type-checks with the project's pinned toolchain; all tests pass; the new behaviour has tests.
- Lint and format pass (commands in the project README).
- Public interfaces match `SPEC.md`. If you must change an interface, update `SPEC.md` first and add an ADR under `docs/decisions/` if it crosses projects.
- Facts you add to docs are tagged ([P] [S] [V] [I] [E] [U]) and dated.
- No TODO in code without a ticket id from `TASKS.md`.
- No gate violated (see `GATES.md`). No secrets. No mainnet writes.

## Safety rules

- Read-only network access to mainnet. Writes only to testnet, with throwaway keys generated at runtime.
- Do not contact anyone, post comments, open issues or PRs on other repos, sign up for services, or log in anywhere. Draft text in a `drafts/` folder for the user to send.
- Do not bypass WAFs, CAPTCHAs, rate limits or auth walls. If a source is blocked, record it in `SOURCES.md` and move on.
- Do not invent numbers. If you estimate, tag `[E]` and say how.
- Do not commit. The user commits.
- Any UI work (none is planned) requires first invoking the matching taste-skill from `~/.claude/skills/` per the user's global rule.
- Do not edit repos outside this directory (activity-ledger, stellar-intel, Orbital, Concord, stellarlens). Their briefs are in `briefs/existing/`.

## When you finish a session

Update your project's `TASKS.md` and add a short entry to `docs/CHANGELOG.md` (date, project, what changed, what is next). Keep entries factual.

## Pitfalls seen in this programme

- First-pass "nobody built this" verdicts were wrong again and again (P014-P016, P019, P054, P094, P078, P052, P021). Re-run the prior-art search before claiming novelty.
- Pool facts go stale in days. Check dates.
- Estimates by earlier agents were not measured. Do not repeat them as facts.
