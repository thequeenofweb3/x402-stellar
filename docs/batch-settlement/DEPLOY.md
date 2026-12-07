# Deploy and publish checklist (later phase)

<!-- SPDX-License-Identifier: Apache-2.0 -->

Nothing here has been done. Written 2026-11-08 so that launch is mechanical. Every step needs the user's go-ahead; agents do not publish, deploy or post (G-OUTREACH, G-VALUE).

## Never

- No mainnet deployment of `sik-x402-batch-settlement-channel`, no mainnet transaction of any kind, until an external audit, a value cap and the user's written approval (G-VALUE). `packages/scheme-batch-settlement/src/rpc.ts` refuses non-testnet passphrases; keep it.
- No private key in the repo, a build artefact, CI logs or hosting env. `.cache/` (testnet throwaway keys) stays gitignored and is never uploaded.
- No novelty wording ("first", "novel") in any published text (G-NOVELTY).

## 1. Static web app (`web/`)

| Item | Value |
|---|---|
| Build | `cd web && pnpm install --frozen-lockfile && pnpm build` (runs `demo:data`, `tsc`, `vite build`) |
| Output | `web/dist/` (relative base `./`, servable from any path) |
| Env vars | none |
| Host | any static host (GitHub Pages, Cloudflare Pages, Netlify, Vercel static) |
| Network from the page | only on button press: `POST https://soroban-testnet.stellar.org` (`getLedgerEntries`, read-only) and `http://127.0.0.1:8402` (the visitor's own local demo process). Add both to a CSP `connect-src` if one is set |
| Note | Hosted over HTTPS, browsers may block calls to `http://127.0.0.1` (mixed content / private network access). The live session then shows "not running"; it is designed for a local run. See section 4 |

## 2. Docs site (`site/`)

| Item | Value |
|---|---|
| Build | `cd site && pnpm install --frozen-lockfile && pnpm build` (runs `site/scripts/sync.mjs`, then `astro build`) |
| Output | `site/dist/` |
| Config | set `site` in `site/astro.config.mjs` to the final URL (enables the sitemap) |
| Env vars | none |

## 3. TypeScript package

| Item | Value |
|---|---|
| Current name | `@sik/x402-batch-settlement` (private, `"private": true`) |
| Before publishing | choose the final scope; remove `private`; add `exports` for `packages/scheme-batch-settlement/src/encoding.ts`, `client.ts`, `facilitator.ts`, `server.ts`, `http.ts`, `paid-api.ts`, `agent.ts`; add a build step (the code runs by Node type stripping, so ship compiled JS + `.d.ts` via `tsc` with emit) ; keep `DEMO-ONLY` in the description until the audit |
| Registry | npm, `npm publish --access public` after `npm pack` review |
| Do not ship | `packages/scheme-batch-settlement/scripts/`, `fixtures/batch-settlement/testnet/`, `.cache/`, `web/`, `site/` |

## 4. Live demo process (optional hosting)

`pnpm demo:serve` is meant to run locally. Hosting it would give the public a button that spends testnet XLM from a throwaway account. If the user wants it hosted:

- testnet only; a fresh throwaway key set generated on the host at start, never copied from `.cache/`;
- bind behind a reverse proxy with HTTPS and a per-IP rate limit; change the CORS allowlist and the matching Origin/Host guard in `packages/scheme-batch-settlement/scripts/demo-lib.ts` (`LOCAL_ORIGIN`, `LOOPBACK_HOST`) to the web app's origin and host. The guard already rejects cross-origin POSTs and non-JSON writes on `/demo/*` and `/facilitator/*`, but `/facilitator/settle` is still unauthenticated and spends facilitator fees: put authentication in front of it before any hosted live demo;
- set the web app's server with `?server=` (accepts only localhost today: extend `serverFromLocation` in `web/src/lib/live.ts`);
- add persistence first (XBS-026) or accept that a restart loses unclaimed charges.

## 5. Contract

| Item | Value |
|---|---|
| Crate | `sik-x402-batch-settlement-channel` (soroban-sdk =25.3.2), `channel/contracts/channel` |
| Build | `bash scripts/build-wasm.sh` in `packages/scheme-batch-settlement/` (Stellar CLI 25.2.0); committed reference build sha256 `a49bb4224ffc3467c3945b3277e451e5498d2020cc828b11e23733aa6ef38537`, 16,564 bytes |
| Testnet deployment in use | `CCRRZ7A3FMSJX46HDHWIKP6IIBLCXSXNFQZNVC3HHNMZRHG3JROEDP5E` (2026-11-04, constructor bounds 10..2,592,000 s). Testnet resets remove it; `pnpm demo:serve --deploy` redeploys |
| crates.io | optional; only if maintainers want the reference contract as a crate. Mark DEMO-ONLY in the description |
| Mainnet | not before audit (G-VALUE) |

## 6. Upstream (the user, not an agent)

`drafts/batch-settlement/p090-x402-3341.md` as a comment on x402-foundation/x402#3341, then `drafts/batch-settlement/scheme_batch_settlement_stellar.md` as a spec PR with `drafts/batch-settlement/PR-description.md`. Steps and the pre-check are in the README "NEXT ACTION" box (XBS-018). Run the upstream markdown checks first (XBS-014).

## 7. Before calling it launched

- `bash scripts/check.sh` green on the release commit.
- `pnpm demo:session` re-run on testnet, fixture refreshed, `web` rebuilt.
- External audit scope written for the contract and the facilitator's deposit checks.
