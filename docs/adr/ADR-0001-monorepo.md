<!-- SPDX-License-Identifier: Apache-2.0 -->
# ADR-0001: One monorepo for x402 payments on Stellar

Date: 2026-11-28. Status: accepted (working name; repository not chosen yet).

**Context.** `relay-mesh` (TypeScript pnpm workspace of 9 packages plus a Soroban Cargo workspace on soroban-sdk 28) and `x402-batch-settlement` (one TypeScript package, a Soroban channel contract on soroban-sdk =25.3.2 with Rust 1.97.1, a Vite web demo and an Astro docs site) were built as separate projects of the Stellar Institutional Kit (kit ADR-0002: independent projects, no root workspace). They tell one story: x402 payments on Stellar that keep working, with test results anyone can re-run. Kept apart, they would:
- duplicate the x402 v2 wire types, the header codec, the facilitator HTTP server and the facilitator client;
- leave the facilitator node unable to serve the second scheme (M13);
- give the conformance suite no batch-settlement profile.

The market research of 2026-11-27 (MILESTONES Part 0) narrowed the product: the scoreboard first, failover across operators second, batch settlement as a time-boxed upstream contribution.

**Decision.** Merge both into one project, `x402-stellar`:

- **TypeScript in one pnpm workspace (`packages/*`, later `web`, `site`).** relay-mesh's 9 packages keep their names (`@relay-mesh/*`) and the batch-settlement package keeps `@sik/x402-batch-settlement` until the project is named.
- **Two Cargo workspaces until M12.** `contracts/` (registry, batch-router, simple-account; soroban-sdk 28) and `channel/` (the channel contract; soroban-sdk =25.3.2, its own `rust-toolchain.toml`). The channel moves into `contracts/` when M12 ports it to soroban-sdk 28, because that changes its Wasm hash and needs a new testnet recording anyway.
- **One check script (`scripts/check.sh`)**, run locally and in CI.
- **One web console (`web/`) from M14.** Until then `web/` is the batch-settlement demo and the plain-HTML health board stays in `packages/mesh`.
- **Rules.** The engineering process is in `ENGINEERING.md` and the gates in `docs/GATES.md`, copied from the kit.

This is consistent with kit ADR-0002 as amended on 2026-10-31: "A project may be an intra-project workspace"; "Independence is between projects, not inside them." Each package keeps a published interface (CLI, library API, HTTP API), so any one can be lifted out.

**Order.**
1. Scaffold first (M1, this ADR).
2. Move each project in unchanged with its checks green: relay-mesh in M2, x402-batch-settlement in M3.
3. Unify the toolchain (M5): Stellar SDK 17, one TypeScript version, one test runner.
4. Remove duplicates one at a time, each as its own change (M11 for the wire layer).

**Consequences.**
- One install, one check command, cross-part changes in one change, one console.
- Two soroban-sdk versions until M12; two TypeScript stacks until M5 (TS 5.9 + vitest + tsx for relay-mesh; TS 7 + `node --test` for batch-settlement).
- All gates carry over unchanged: G-VALUE, G-CRYPTO, G-LEGAL, G-LICENCE, G-NOVELTY, G-OUTREACH, G-SECRETS.
- The staking registry, MCP tool and batch-router move in but are frozen (MILESTONES Part 0).
