<!-- SPDX-License-Identifier: Apache-2.0 -->
# Tasks (prefix XST)

One ticket per milestone to start; the Lead splits any ticket over about 100 changed lines. Status: `TODO`, `IN-PROGRESS (date)`, `BLOCKED(<reason>)`, `DONE(date, one line)`. Only the user sets DONE (ENGINEERING.md section 5). Earlier ids stay valid: `XBS-NNN` in `docs/batch-settlement/TASKS.md` after M3.

| Id | Milestone | Tier | Depends on | Status |
|---|---|---|---|---|
| XST-001 | M1 Backup and monorepo scaffold | B | none | DONE(2026-12-05, backup and monorepo scaffold; protected-file edits accepted) |
| XST-002 | M2 relay-mesh moves in | B | XST-001 | DONE(2026-12-05, relay-mesh moved in; testnet scripts not run) |
| XST-003 | M3 x402-batch-settlement moves in | B | XST-001 | DONE(2026-12-05, x402-batch-settlement moved in; testnet scripts not run) |
| XST-004 | M4 #3341 reply ready to send | C | XST-003 | DONE(2026-12-06, #3341 reply ready for the user to send; not posted) |
| XST-005 | M5 One toolchain | B | XST-002, XST-003 | DONE(2026-12-06, one toolchain; live testnet run stops at batching, accepted by the user) |
| XST-006 | M6 CI, one docs set, naming, freezes | B | XST-005 | DONE(2026-12-07, CI workflow, one docs set, glossary, claims and link checks, freezes, SECURITY.md; workflow not yet run on GitHub) |
| XST-007 | M7 Conformance against any facilitator | A | XST-006 | IN-PROGRESS (2026-12-07; 007a done; 007b plan approved 2026-12-07; 007b1 done 2026-12-08; 007b2 next) |
| XST-008 | M8 Scoreboard with history | A | XST-007 | TODO |
| XST-009 | M9 Stellar mainnet x402 index (read-only) | B | XST-007 | TODO |
| XST-010 | M10 Gateway routes across outside operators | A | XST-008 | TODO |
| XST-011 | M11 One wire layer and the failover client package | A | XST-010 | TODO |
| XST-012 | M12 Channel contract v2 (changes bytes) | A | XST-003 | TODO |
| XST-013 | M13 Batch settlement through the node | A | XST-011, XST-012 | TODO |
| XST-014 | M14 Report and one web console | C | XST-009, XST-013 | TODO |
| XST-015 | M15 MVP release | C | XST-014 | TODO |

## Open decisions for the user
- Project name and repository: decided 2026-12-07, `thequeenofweb3/x402-stellar`, public, commits authored as thequeenofweb3. Created and `main` pushed by the user, 2026-12-07.
- Git: the Lead commits on `main` when the user says so; the user decides every push.
- P4 rewording (reserve at `/settle`, `/verify` read-only; user decision 2026-12-07): the user edits the rules file by hand.
- First scoreboard targets in `scoreboard/targets.yaml`.
