# Demo: x402 batch settlement on Stellar (XBS)

<!-- SPDX-License-Identifier: Apache-2.0 -->

DEMO-ONLY, TESTNET ONLY, unaudited. Nothing in this demo touches mainnet. Written 2026-11-08.

## 1. From a clean checkout

Needs Node 22.18+ (24 used), pnpm 10.22.0, Google Chrome or any browser. Rust is not needed unless you rebuild the contract.

```sh
cd x402-stellar                      # repository root
pnpm install                         # one workspace: library, scripts, tests, web app, docs site
cd packages/scheme-batch-settlement
XBS_SKIP_SURFACES=1 bash scripts/check.sh   # optional: Rust + TS checks (needs Rust 1.97.1)
pnpm test                            # 35 offline TS tests, no Rust needed
cd ../..

cd web
pnpm build                           # runs pnpm demo:data (fixtures -> src/data/demo.json), tsc, vite build
pnpm preview                         # http://localhost:4173
cd ..

cd site
pnpm build && pnpm preview           # http://localhost:4321 (docs: binding spec, measurements)
cd ..
```

Everything above works offline. For the live part, in a second terminal:

```sh
cd x402-stellar/packages/scheme-batch-settlement
pnpm demo:serve                      # 127.0.0.1:8402; about 1 minute to fund throwaway accounts with friendbot
```

Wait for `listening on http://127.0.0.1:8402`. Keys are created in `.cache/batch-settlement/demo-keys.json` (gitignored). The process reuses the channel contract deployed on 2026-11-04 if testnet still has it; otherwise it deploys `channel/target/wasm32v1-none/release/sik_x402_batch_settlement_channel.wasm` (build it first with `bash scripts/build-wasm.sh` in `packages/scheme-batch-settlement/` if `channel/target/` is absent). Stop with Ctrl-C; unclaimed charges are lost on stop (in memory only, XBS-026).

Before an audience: run one call per agent beforehand so friendbot and the first deposits are out of the way, or be ready to talk for 15 to 30 seconds while a deposit lands.

## 2. Investor script (about 4 minutes)

Open http://localhost:4173.

**0:00 Overview (hero).** "AI agents and other machines want to pay an API per request. Settling every request on chain is slow and costs a fee each time. x402's batch-settlement scheme fixes that on EVM and Solana. This project drafts the Stellar version." Point at the instrument panel: **7 paid requests settled by 1 claim transaction** (testnet run, 2026-11-04; click the chip to open the transaction on stellar.expert). Point at the four badges and the orange notice: demo-only, testnet only, unaudited, the spec is a draft not yet posted upstream.

**0:40 On the wire.** "The whole payment is three HTTP headers." Click the tabs: `402 Payment Required` (price ceiling 0.1 XLM, the channel contract), `deposit payload` (the agent opens a channel; the facilitator pays the fee), `voucher payload` (just a signature over a running total), `200 voucher only` (the API reports what it actually charged). The four tiles above are the recorded 2026-11-08 session: 7 paid HTTP requests, 4 of them paid by a voucher alone, 0.285 XLM charged, all of it claimed on chain at the end.

**1:30 Recorded run.** Chart: the blue bar is what the agent signed, the orange bar what the server charged. "The agent authorises up to the ceiling; the server charges for the work actually done, then claims only that." Tiles: one claim paid 0.535 XLM against 0.61 XLM signed; replaying the same claim paid 0; a refund returned 2.83 XLM; a timed withdrawal returned 4.575 XLM after the server had claimed inside the delay. Scroll the table: every on-chain step links to the explorer, everything else is marked off chain.

**2:15 Cost of a claim.** "Each extra channel in a claim adds about 1.2 million instructions and 716 bytes." The 183-channels-per-transaction tile is dashed: it is an estimate [E] extrapolated from six measured points, not something we submitted. The notice explains why vouchers are signatures and not Soroban auth entries: auth entries expire within 3,110,399 ledgers, measured on testnet.

**2:45 Check on chain.** Press **Read testnet now**. "Your browser just read the two channels the recorded run left behind, straight from public testnet." Channel A shows "The live entry matches" the recorded end state. If testnet was reset, the card says the entry was not found; that is the honest answer.

**3:10 Live session** (needs `pnpm demo:serve`). Agent A, 25 primes, **Call API**: the first call opens a channel (a deposit transaction: 10 to 30 s on a fast link, minutes on a loaded machine or slow network). Call again with 80 primes: instant-ish, voucher only, no transaction. Switch to Agent B, call once. Point at each channel card: on-chain escrow, server watermark, the agent's own watermark, the signed ceiling, and the stacked escrow bar. Press **Claim batch**: one transaction pays both channels; "Claimed on chain" jumps. Press **Refund agent A**: the unspent escrow goes back. Every log line with a transaction links to the explorer.

**4:00 Status and limits.** "What works, what is a draft, what is not built, with ticket numbers. Mainnet is closed until an audit."

If the live process is not running, the Live session section says so and shows nothing in its place; skip it and use the recorded session in "On the wire".

## 3. Without the web app

```sh
curl -i 'http://127.0.0.1:8402/api/primes?count=5'                     # 402 + PAYMENT-REQUIRED
curl http://127.0.0.1:8402/facilitator/supported
curl -X POST -H 'content-type: application/json' -d '{"agent":"A","count":25}' http://127.0.0.1:8402/demo/call
curl -X POST http://127.0.0.1:8402/demo/claim
curl -X POST -H 'content-type: application/json' -d '{"agent":"A"}' http://127.0.0.1:8402/demo/refund
pnpm demo:session          # in packages/scheme-batch-settlement/; headless, rewrites fixtures/batch-settlement/testnet/demo-session.json (~7 min)
```

## 4. Known rough edges

- Friendbot can take a minute; the live tab shows "not running" until the process listens.
- A deposit or claim takes 10 to 30 seconds at the demo's RPC pacing (at most 2 requests per second) on a fast link and an idle machine. An independent audit run on a heavily loaded shared host measured 156 s for the first deposit, 102 s for the second, 98 s for a claim and 130 s for a refund. Warm both agents (one call each) and run a claim and a refund before the audience arrives, and do not rely on the 10 to 30 s figure on an unknown network.
- `pnpm demo:serve` and `pnpm demo:session` raise Node's per-address connect timeout to 15 s (`--network-family-autoselection-attempt-timeout=15000`). Without it Node's default of 250 ms made every friendbot connect fail on a loaded host (audit, 3 of 3 starts). If you start `packages/scheme-batch-settlement/scripts/demo-server.ts` by hand, pass the same flag in `NODE_OPTIONS`.
- Restarts reuse the funded accounts in `.cache/batch-settlement/demo-keys.json`, so friendbot is only called on the first start.
- The control routes accept POSTs only from local web apps (`Origin` on localhost or 127.0.0.1), only with `content-type: application/json`, and only for loopback `Host` headers.
- Testnet resets would remove the 2026-11-04 deployment; the demo then deploys a fresh contract, whose first deposit costs about 30 XLM of testnet rent (XBS-017), paid by the throwaway facilitator account.
- The live session keeps state in memory only.
