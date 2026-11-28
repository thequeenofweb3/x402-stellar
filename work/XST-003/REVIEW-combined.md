# Review: XST-003 (Tier B, combined spec + security)
Reviewer: fresh-context subagent, read-only, 2026-11-28. No high findings. Every moved file differs from the source only in the named path rewrites, and both parts' checks equal the baseline.

| Id | Sev | Finding | Resolution |
|---|---|---|---|
| M1 | med | Joining one lockfile deduped `follow-redirects` from 1.16.2 down to 1.16.1, which is affected by GHSA-mrwp-f3q8-3g9p (high, 2026-10-30; range 1.16.0-1.16.1, fixed in 1.16.2; advisory re-checked by the Lead) | Fixed: root `pnpm.overrides` `follow-redirects: 1.16.2`. This also moves relay-mesh off the affected version it already had |
| M2 | med | Root importer's `@modelcontextprotocol/sdk` re-resolved its zod peer to 4.6.7 (brought in by astro), changing the MCP client the relay-mesh e2e uses | Fixed: root dependency `zod: 3.25.76` restores `1.32.1(zod@3.25.76)`. A first attempt with an override on the peer gave an "unmet peer" warning and was removed. Relay-mesh importers now compared by resolution, not only by package key: all 9 identical; the root differs only by the explicit zod pin and vitest's optional peers (same vitest 3.2.7) |
| L1 | low | No check asserts the SDK split (XST-002 F6 half done) | Fixed: `scripts/check.sh` "Stellar SDK versions" step fails unless root, `packages/stellar` and `packages/facilitator` resolve 16.4.1 and the batch-settlement package and `web` resolve 17.4.0 |
| L2 | low | `src.sha`/`dst.sha` lack paths and time; no EVIDENCE.md | Verifier records per-path hashes and the 18-file rewrite list in EVIDENCE.md |
| L3 | low | UI provenance labels still showed `fixtures/testnet/...` (`web/src/App.tsx:333`, `web/src/lib/data.ts:93`, `site/.../index.mdx:17`, `guides/run-the-demo.mdx:53`) | Fixed: now `fixtures/batch-settlement/testnet/...` |
| L4 | low | Comments (`demo-lib.ts:9`, `demo-server.ts:5`, `encoding.ts:3`, `vectors.test.ts:3`, `sync.mjs:3`) and docs commands point at old paths | Comments fixed; the site guide's run commands fixed (and its test count 34 → 35, matching the tests). `docs/batch-settlement/{DEMO,TESTING,DEPLOY,README}.md` keep the old commands under the README "moved" note: rewritten in M6 (one docs set). Also in M6: `DEPLOY.md`'s `cd web && pnpm install --frozen-lockfile` no longer works now that web has no own lockfile |
| L5 | low | Root syntax loop skipped `packages/*/scripts/*.sh` | Fixed |
