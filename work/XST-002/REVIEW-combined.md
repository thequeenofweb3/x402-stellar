# Review: XST-002 (Tier B, combined spec + security)
Reviewer: fresh-context subagent, read-only, 2026-11-28. All acceptance criteria met. The only one not fully checkable by the reviewer was the testnet Wasm comparison (no network); the Lead fetched the deployed Wasm read-only before the review, and it matched.

| Id | Sev | Finding | Resolution |
|---|---|---|---|
| F1 | med | The e2e told users to store the OpenZeppelin API key at `.cache/relay-mesh/oz-testnet-api-key`, which `check.sh` refuses and ENGINEERING section 7 forbids (operator keys come from env only) | Fixed: `e2e.ts` reads `OZ_API_KEY` from the environment only; file fallback and unused imports removed; skip message, `.env.example`, README "moved" note and MIGRATION updated |
| F2 | low | Two help strings still said `scripts/admin-multisig.ts` and `scripts/multisig.ts` | Fixed: `scripts/relay-mesh/...` |
| F3 | low | MIGRATION said the lockfile was regenerated (it was copied unchanged); MILESTONES M2 named `docs/evidence/` | Fixed both |
| F4 | low | `contracts:deploy` now writes the tracked `config/testnet/relay-mesh.json`; `--force` replaces ids that docs refer to | Note added to the script's header comment; behaviour unchanged (moves unchanged) |
| F5 | low | No EVIDENCE.md yet | Verifier step writes it |
| F6 | forward | The global `pnpm.overrides` `@stellar/stellar-sdk: 16.4.1` would silently downgrade batch-settlement (needs ^17.3.0) in M3 | M3: scope the override to the `@x402/stellar` path used by relay-mesh, and add a check that batch-settlement resolves SDK 17 |
| F7 | forward | Root `typecheck`/`test` are relay-mesh-only under generic names | M3: batch-settlement gets its own named scripts; generic names renamed in M5 |
