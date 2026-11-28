# Review: XST-001 (Tier B, combined spec + security)
Reviewer: fresh-context subagent, read-only, 2026-11-28. Full report kept by the Lead; findings and resolution below.

| Id | Sev | Finding | Resolution |
|---|---|---|---|
| H1 | high | `check.sh` secrets scan decided on pipeline exit status; with >1 xargs batch, an unreadable file or a find error it printed a seed and still exited 0 (reproduced) | Fixed: decides on captured output; any find/grep error fails the run. Re-tested: 3,000 files + seed, seed + unreadable file, `.relaymesh` + unreadable dir all exit 1 |
| M1 | med | `pnpm -r --if-present run check` would run nothing for relay-mesh (no per-package scripts, root excluded) and still pass | Fixed: each part registers `check:<part>` at the root; packages without any `check:<part>` script fail the run (tested) |
| M2 | med | MIGRATION path rewrites wrong or incomplete (relay-mesh `ROOT` in `scripts/lib.ts:9`, state paths, board-check outputs; batch-settlement `..` paths in scripts, web test, site sync; row 35 vs line 63 contradiction) | Fixed: every file:line listed under "Known path rewrites and fixes for M2 and M3"; contradiction removed |
| M3 | med | `.relaymesh/` kept at root conflicts with `check.sh` and ENGINEERING section 7 | Fixed in plan: M2 moves relay-mesh state to `.cache/relay-mesh/`; MIGRATION updated |
| M4 | med | relay-mesh root tsconfig/vitest globs would sweep in batch-settlement after M3 | Fixed in plan: M2 scopes them to the 9 relay-mesh packages |
| M5 | med | Protected files changed in this ticket without listing them; hooks not loaded in this session | Disclosed in CONTRACT.md; user to confirm; later tickets run from `x402-stellar/` |
| L1 | low | `.env.*` not refused | Fixed (`.env.example` still allowed; tested) |
| L2 | low | `-name logs` pruned any `logs` dir; `grep -I` skips binaries | Fixed: only `./work/*/logs` pruned from the path scan; seed scan covers ticket logs too (tested). Binary files remain unscanned: listed in "cannot catch" |
| L3 | low | Non-secret extras missing from backup (contracts.json, `.relaymesh/logs`, upstream snapshots, built Wasm) | Fixed: `x402-stellar-extras-2026-11-28.tar.gz` (52 files, scanned clean for seeds and the API key) |
| L4 | low | No rows for lockfiles, `.gitignore` files, nested web/site lockfiles, channel test snapshots | Fixed: rows added; root `.gitignore` now ignores only `contracts/**/test_snapshots/` |
| L5 | low | relay-mesh `mcp:smoke` points at a missing file | Recorded in MIGRATION for M2 |
| L6 | low | Rust step added fmt/clippy that relay-mesh never ran | Fixed: each workspace runs its own original checks until M5 |
| L7 | low | NOTICE said both projects are Apache-2.0; relay-mesh declares it only in Cargo.toml and has no SPDX headers | Fixed wording; SPDX headers scheduled in M2 |
| L8 | low | README/package.json described unbuilt features as present | Fixed: "Goal (not built yet)" / "Planned" |
| L9 | low | Copied docs name kit-root files that do not exist here | Fixed: provenance line says those paths mean the kit's docs folder |
| L10 | low | Tree-hash evidence lacked the command; evidence under gitignored `logs/` | Fixed: hash files moved to `work/XST-001/`; command recorded in EVIDENCE.md |
| L11 | low | ADR misattributed the ADR-0002 amendment | Fixed: quotes the 2026-10-31 amendment |
