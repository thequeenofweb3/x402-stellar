<!-- SPDX-License-Identifier: Apache-2.0 -->
# x402-stellar (working name)

**DEMO-ONLY. TESTNET-ONLY. Unaudited.**

**Goal** (not built yet): x402 payments on Stellar that keep working. You see which payment servers ("facilitators") pass a public set of test cases, you keep getting paid when one goes down, and agents can pay for many calls with one settlement.

This repository merges two Stellar Institutional Kit projects, `relay-mesh` and `x402-batch-settlement`. It is being assembled: as of 2026-11-28 only the scaffold exists, and no code has moved yet.

| Read | For |
|---|---|
| [`MILESTONES.md`](MILESTONES.md) | What we build, in what order, and the market research behind it |
| [`ENGINEERING.md`](ENGINEERING.md) | How it is built: team, ticket loop, rules |
| [`MIGRATION.md`](MIGRATION.md) | Where each file of the two source projects lands |
| [`TASKS.md`](TASKS.md) | Ticket status |
| [`docs/adr/ADR-0001-monorepo.md`](docs/adr/ADR-0001-monorepo.md) | Why one repository |
| [`docs/GATES.md`](docs/GATES.md) | What is blocked and until when |

Run every check: `bash scripts/check.sh`.

Licence: Apache-2.0 (see `LICENSE` and `NOTICE`).
