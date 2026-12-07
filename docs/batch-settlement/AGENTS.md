# x402-batch-settlement: instructions for agents

> **Historical, no longer in force.** These were the agent instructions of the source project, kept for the record (M3, XST-003). Agents in this repository follow its own engineering rules instead. Paths below are as they were in `projects/x402-batch-settlement/`; [`MIGRATION.md`](../../MIGRATION.md) maps each one to this repository.

Follow `docs/AGENT_GUIDE.md` and `docs/SESSION_BUILD_2026-11-03.md` at the programme root, then read `README.md`, `SPEC.md`, `ARCHITECTURE.md`, `TASKS.md`, `TESTING.md`, `RISKS.md`, `PRIOR-ART.md`, `SOURCES.md`, `docs/SPIKE-01.md`, `docs/FIELD-MAPPING.md` and `drafts/scheme_batch_settlement_stellar.md`.

1. Work only inside `projects/x402-batch-settlement/`. Cross-project needs go under "Cross-project requests" in `TASKS.md`.
2. Take the lowest-numbered `TODO` ticket whose dependencies are `DONE`. Mark it `IN-PROGRESS(date)`, and finish with `DONE(date, note)`.
3. A byte-layout change is a SPEC change: update `SPEC.md` §1, the draft spec, regenerate vectors (`UPDATE_VECTORS=1 cargo test`), and re-run the e2e.
4. **Testnet only.** Throwaway keys are created at runtime under `.cache/` (gitignored). Never sign or send on mainnet. `src/rpc.ts` refuses any other passphrase; keep it that way.
5. Cargo on this shared machine: `nice -n 10 cargo ... -j 4`. Never run `rustup update` or change toolchains (`rust-toolchain.toml` pins 1.97.1).
6. Do not clone, build or deploy third-party code (one-way-channel is read through `gh api` only; ideas, not code).
7. No posting. `drafts/` holds the binding spec, the #3341 comment and the PR text for the user to send (G-OUTREACH). No "first"/"novel" claims (G-NOVELTY): see `PRIOR-ART.md`.
8. Contract and TS are DEMO-ONLY (G-VALUE, G-CRYPTO). Every source file carries the Apache-2.0 SPDX header. No `TODO` without `TODO(XBS-NNN)`.
9. Before DONE: `bash scripts/check.sh` passes. Do not commit.
