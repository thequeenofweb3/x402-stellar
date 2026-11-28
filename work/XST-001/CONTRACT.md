# XST-001: Backup and monorepo scaffold
Tier: B        Milestone: M1        Date: 2026-11-28
Approved by the user: not required (Tier B); user asked to start M1 on 2026-11-28

## Goal
Take a verified backup of both source projects, then lay down the empty x402-stellar monorepo: workspace files, one check script, the monorepo ADR, the migration map and the programme docs copied in, so M2 (relay-mesh) and M3 (x402-batch-settlement) can move in unchanged.

## Acceptance criteria
- [ ] `../../backups/x402-stellar-pre-merge-2026-11-28.tar.gz` plus `.sha256`; `sha256sum -c` passes; listing contains no `node_modules/`, `target/`, `.cache/`, `.relaymesh/`, `dist/`, `.astro/`, `.env` (only `.env.example`); both projects' source files present (count matches a `find` of the sources with the same exclusions).
- [ ] No Stellar secret seed (`S` + 55 base32 chars) in the backup.
- [ ] Root files: `package.json`, `pnpm-workspace.yaml`, `.nvmrc`, `.gitignore`, `LICENSE` (kit Apache-2.0), `NOTICE`, `README.md`, `TASKS.md`.
- [ ] `scripts/check.sh`: syntax-checks scripts; runs the secrets scan; runs TS, `contracts/` and `channel/` checks when they exist and says "skipped" when not; exits 0 on the empty scaffold.
- [ ] `docs/adr/ADR-0001-monorepo.md` (amends kit ADR-0002 as the other kits did), `MIGRATION.md` (every source path of both projects mapped), `docs/GATES.md`, `docs/AGENT_GUIDE.md`, `docs/CONVENTIONS.md` copied from the kit with a provenance line; `CLAUDE.md` points at the local copies.
- [ ] Source projects untouched (same file count and tree hash before and after).

## Files in scope
- `x402-stellar/` root files listed above, `scripts/check.sh`, `docs/**`, `MIGRATION.md`, `work/XST-001/`
- `../../backups/x402-stellar-pre-merge-2026-11-28.tar.gz{,.sha256}`, `../../backups/x402-stellar-extras-2026-11-28.tar.gz{,.sha256}` (added after review L3)
- Protected files touched by the Lead in this ticket, **for the user to confirm** (review M5). This session was started in `projects/`, so the hooks in `x402-stellar/.claude/` were not loaded:
  - `CLAUDE.md:8` (programme-docs path changed to the local copies);
  - `.claude/agents/security-reviewer.md` and `claims-auditor.md` (`../../docs/GATES.md` changed to `docs/GATES.md`);
  - `docs/GATES.md` created as a copy of the kit file. Its first-line provenance comment was edited after review L9.

  From XST-002 on, start Claude Code inside `x402-stellar/` so the hooks are active.

## Gates touched
- G-SECRETS: `.relaymesh/` (testnet keys, OZ API key) and `.cache/` excluded from the backup and never copied; seed scan.
- G-OUTREACH, G-VALUE: none (no network writes).

## Rules covered
- ENGINEERING section 7 (layout, ticket folder, secrets).

## Evidence to collect
- `sha256sum -c` on the tarball → OK
- `tar -tzf … | grep -E '(^|/)(node_modules|target|\.cache|\.relaymesh|dist|\.astro)/'` → no output
- file count in tar = file count of sources with the same exclusions
- seed scan over the extracted backup → no match
- `bash scripts/check.sh` → exit 0
- source tree hash before = after

## What these checks cannot catch
- Whether the excluded `.relaymesh/contracts.json` ids are needed later (they are copied as config in M2, ids only).
- Whether the layout in MIGRATION.md works for every import path; M2 and M3 find out.
- Secrets in a form other than a Stellar seed (e.g. an API key string inside a tracked file).

## Out of scope
- Moving any code (M2, M3); toolchain unification (M5); git (open decision for the user).
