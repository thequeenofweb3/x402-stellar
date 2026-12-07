# Testing

Commands run in `packages/scheme-batch-settlement/` unless they name another folder; `cargo` commands run in `channel/`. The repository-wide check is `bash scripts/check.sh` at the root.

## Offline (default; no network)

| Suite | Command | What it covers |
|---|---|---|
| Contract unit tests (19) | `nice -n 10 cargo test -j 4` | open/top-up, delay bounds, claim deltas, replay no-op, batching two channels into one transfer, bad voucher signature, wrong signer, cross-channel and cross-deployment replay, ceiling/empty/unknown channel, **voucher redeemed 2.9M ledgers after signing**, dynamic-pricing claim below ceiling, claim above ceiling refused, missing or wrong receiver-authorizer signature, mixed authorizers refused, refund nonce/cap/no-op nonce bump, refund signature not usable as voucher, timed withdrawal (early finalize refused, claim during delay, drain, reuse after top-up), payer auth on `initiate_withdraw`, constructor bounds, cross-language vectors |
| TS unit tests (35 incl. vectors and HTTP) | `pnpm test` | facilitator verify rules (signature, config binding, channel id, requirements, floor/ceiling, zero-price route, missing channel), deposit transaction checks (amount mismatch, expiration window both sides), deposit settle re-verifies, claim/refund/finalize settle shapes and consent checks, client allowlist and deposit cap, server dynamic-pricing round trip and claim batch signature, per-channel lock, corrective 402 recovery, client steady-state rules, integer encodings |
| HTTP roles (7, `packages/scheme-batch-settlement/test/http.test.ts`) | `pnpm test` | paid API, facilitator over HTTP and paying agent on a real localhost `node:http` server with an in-memory model of the contract's accounting: 402 → deposit → 200, vouchers with dynamic pricing, one claim batch over two channels and no second claim, `/supported`, cooperative refund (claim then refund) and top-up deposit, corrective 402 after client state loss, garbage header, bad count, contract outside the allowlist, tampered `PAYMENT-RESPONSE` |
| Web data (3, `web/test/`) | `cd web && pnpm test` | exact stroop→XLM formatting; the app's headline figures equal the e2e fixture; the session summary matches the final on-chain reads |
| Cross-language vectors | `pnpm test` (`packages/scheme-batch-settlement/test/vectors.test.ts`) | TS reproduces the channel id, voucher message (and the deterministic ed25519 signature), refund and claim messages that the Rust contract produced in `fixtures/batch-settlement/vectors/encoding.json` |
| Lint | `pnpm run lint`, `cargo fmt --check`, `cargo clippy -D warnings` | SPDX headers, ticketed TODOs, no secret seeds |

`bash scripts/check.sh` runs all of the above.

## Testnet (opt-in; writes fixtures)

| Script | Writes | What it shows |
|---|---|---|
| `node scripts/spike.ts` | `fixtures/batch-settlement/testnet/spike-auth-expiry.json` | `max_entry_ttl`, the accept/reject boundary for `signatureExpirationLedger` in enforce-mode simulation, one submission at the boundary (success) and one past it (on-chain failure) |
| `bash scripts/build-wasm.sh && node scripts/e2e.ts` | `fixtures/batch-settlement/testnet/e2e-run.json` | deploy, byte-layout parity with the deployed contract, full flow (see README), per-call simulated costs, claim batch cost for 1..K rows |
| `pnpm demo:session` | `fixtures/batch-settlement/testnet/demo-session.json` | the HTTP flow on testnet: 7 paid requests over two channels, two claim batches, a refund and a top-up; decoded headers; final on-chain state |
| `pnpm demo:serve` | nothing (in memory) | interactive: the web app's live session |

All testnet scripts use throwaway friendbot keys in `.cache/` and pace RPC calls at about 2 per second or slower. Fixture files carry provenance (script, RPC URL, capture time, protocol version, ledgers) and no secrets.

## Regenerating vectors

`UPDATE_VECTORS=1 nice -n 10 cargo test -j 4 vectors_match_fixture` and then `pnpm test`. Do this only after a deliberate SPEC §1 change.

## Not tested

- Smart-wallet (`C...`) payers. The deposit path supports them in principle, but no test was run.
- Mainnet (gate G-VALUE).
- Archived-entry restore at claim time (would need waiting out a TTL on testnet).
- Independent third implementation for vectors (G-CRYPTO asks for one before any value).
- The HTTP layer against `@x402/core`'s own client and server (XBS-011).
- Restart of the demo process with unclaimed charges (no persistence, XBS-026).
