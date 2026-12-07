# XST-006: CI, one docs set, naming, freezes
Tier: B        Milestone: M6        Date: 2026-12-06
Approved by the user: not required (Tier B); user approved XST-004 and XST-005 on 2026-12-06.

## Acceptance criteria
- [ ] A GitHub Actions workflow runs `scripts/check.sh` with Node and Rust caches (it cannot be run here: no remote).
- [ ] Docs live under `docs/<part>/`; commands and paths in them match the current tree.
- [ ] One glossary: the batch-router is "multi-transfer batching", distinct from the `batch-settlement` scheme.
- [ ] "Varial" replaces "Freighter" in prose (not in package names, APIs or recorded evidence).
- [ ] A claims linter covers the G-NOVELTY wording and the scoreboard wording rule, runs in `check.sh`, and is shown to fail on a bad line.
- [ ] Staking registry, MCP tool and batch-router are marked FROZEN in their READMEs.
- [ ] Every relative link in tracked Markdown and the docs site resolves, checked by a command.
- [ ] `SECURITY.md` at the root (ENGINEERING.md section 6.5 places it in M6; added by the Lead on 2026-12-07, not in the first draft of this contract).
- [ ] `bash scripts/check.sh` exits 0; existing test counts do not drop (110, 35, 3, 24 + 19).

## Files in scope
`.github/workflows/`, `docs/**` (except the protected gates file), `scripts/`, `site/`, `web/` (text only), READMEs, `SECURITY.md`, `package.json`, `work/XST-006/`.

## Gates touched
G-NOVELTY, G-SECRETS (no secrets in the workflow), G-OUTREACH (nothing pushed or posted).

## What these checks cannot catch
Whether the workflow passes on GitHub's runners; claims worded in ways the linter does not match (see REVIEW-combined-2.md: exact-quoted claims, unrelated nearby negations, bare counts like `22/22`, "secure"/"audited"/"decentralized", "never been built"); external links going stale.

## Out of scope
Rewriting README, DEMO and PITCH (M15); `pnpm audit` fixes (M15); code behaviour changes.
