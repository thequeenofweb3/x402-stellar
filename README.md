<!-- SPDX-License-Identifier: Apache-2.0 -->
# x402-stellar (working name)

**DEMO-ONLY. TESTNET-ONLY. Unaudited.**

**Goal** (not built yet): x402 payments on Stellar that keep working. You see which payment servers ("facilitators") pass a public set of test cases, you keep getting paid when one goes down, and agents can pay for many calls with one settlement.

This repository merges two Stellar Institutional Kit projects, `relay-mesh` and `x402-batch-settlement`. It is being assembled: both have moved in (relay-mesh docs in [`docs/relay-mesh/`](docs/relay-mesh/README.md), batch-settlement docs in [`docs/batch-settlement/`](docs/batch-settlement/README.md)); the conformance scoreboard is not built yet.

| Read | For |
|---|---|
| [`MIGRATION.md`](MIGRATION.md) | Where each file of the two source projects lands |
| [`TASKS.md`](TASKS.md) | Ticket status |
| [`docs/GLOSSARY.md`](docs/GLOSSARY.md) | One set of words for both parts |
| [`docs/adr/ADR-0001-monorepo.md`](docs/adr/ADR-0001-monorepo.md) | Why one repository |
| [`docs/GATES.md`](docs/GATES.md) | What is blocked and until when |

The plan (`MILESTONES.md`) and the engineering rules (`ENGINEERING.md`) are kept locally and are not in git.

Run every check: `bash scripts/check.sh`.

Licence: Apache-2.0 (see `LICENSE` and `NOTICE`).
