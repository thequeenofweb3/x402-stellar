# Sources

Trust tags: [P] primary, read directly; [S] secondary; [I] inferred; [U] unverified. Dates are when we read them.

## Programme

Paths in this section are in the Stellar Institutional Kit (`stellar-institutional-kit/`), not in this repository; the last three also have copies in this repository's `docs/`.

- `briefs/slices/p090-x402-batch-settlement.md` (verified 2026-10-31) [S: earlier agent output, re-checked in `PRIOR-ART.md`]
- `docs/SESSION_BUILD_2026-11-03.md`, `docs/GATES.md`, `docs/CONVENTIONS.md`, `docs/AGENT_GUIDE.md`

## Upstream x402 (read 2026-11-04 via `gh api` contents, `main` = `58e667ff091cfb9138c24a06c8f1ddd5546fc438`)

- `specs/schemes/batch-settlement/scheme_batch_settlement.md` [P]
- `specs/schemes/batch-settlement/scheme_batch_settlement_evm.md` (v1.1, 2026-10-06) [P]
- `specs/schemes/batch-settlement/scheme_batch_settlement_svm.md` [P]
- `specs/schemes/exact/scheme_exact_stellar.md` [P]
- Issue #3341 and its one comment (Eras256, 2026-09-01) [P]
- PR lists from GitHub search (see `PRIOR-ART.md`) [P]

## Stellar

- `stellar-experimental/one-way-channel` @ `25dea1b303495a7a4184af7605bbb7671ff08da6`, `contracts/channel/src/lib.rs` (Apache-2.0) [P: read for semantics only, no code copied]
- `stellar/stellar-mpp-sdk` commit list to 2026-10-23 [P]
- `tempoxyz/mpp-specs` tree (2026-11-02) [P]
- Testnet RPC `https://soroban-testnet.stellar.org`: `getLatestLedger`, `getLedgerEntries` (config settings), `simulateTransaction` (enforce/record), `sendTransaction`, `getTransaction` [P: measured, fixtures in `fixtures/batch-settlement/testnet/`]
- `soroban-sdk` 25.3.2 sources in `~/.cargo/registry` (`crypto.rs` `ed25519_verify`, `storage.rs` `max_ttl`, `contractevent` docs) [P]
- `@stellar/stellar-sdk` 17.4.0 typings (new XDR API: `toXdr()`, property accessors, `simulateTransaction(tx, leeway, authMode)`) [P]

## Neighbours (see `PRIOR-ART.md`)

- `Muhammed5500/Renn` README and `docs/scheme_batch_settlement_stellar.md` [P]
- `marcelosalloum/x402-stellar-channels`, `ola196/aetheris-stellar-payments`, `winsznx/routedock`, `LumenRoute/lumenbazaar-contracts` READMEs [P]
- `OpenZeppelin/relayer-plugin-x402-facilitator` tree, `Tallybook-Org/tallybook` tree [P]
- npm: `@x402/stellar` 2.29.0 exports, `rennpay`, `@rail402.dev/facilitator`, `@codekaya/x402-upto-stellar` [P: `npm view` / `npm search`]

## Not reachable or not searched

- Discord, Telegram, SDF forum (login walls). Mainnet network settings (not read this session).
