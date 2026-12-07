# Security review: XST-007 007a (case records), 2026-12-07
Fresh-context security reviewer, read-only. Verdict: CHANGES REQUESTED (F1, F2 before commit). Found no path to theft, double charge or unauthorized settlement in the probes listed below.

| Id | Sev | Where | Finding | Resolution |
|---|---|---|---|---|
| F1 | med | `packages/conformance/src/records.ts:79-86`, `cases/schema.json:43` | `spec.snapshot` may name any repo file; nothing ties x402 records to `docs/scoreboard/spec-snapshot/` (SPEC.md:34). A record quoting its own YAML, or quoting just `MUST`, loads as scored | Fix requested |
| F2 | med | `work/XST-007/SPEC-007a-notes.md` §4 | A third-party verdict change sat in a tracked file (S10, contract 007g) | Fixed by the Lead: moved to `.cache/scoreboard/private/` (gitignored), pointer left |
| F3 | low | `records.ts:79-85` | Root check does not follow symlinks; `readFileSync` does | Fix requested (`realpathSync`) |
| F4 | low | `scripts/check-claims.mjs:47` | Exemption covers every path under `spec-snapshot/` except `README.md`, not just the two verbatim files | Fixed by the Lead: exemption is the two exact file names; a scratch probe showed another file in that folder is flagged |
| F5 | low | `pnpm-lock.yaml` | ajv pulls fast-uri 3.1.8 (GHSA-w74x-v6f9-j3xg, GHSA-wjr9-j795-jxcr moderate; GHSA-xhq7-xmqj-769h, GHSA-333x-w4r6-6crp low; fixed 3.1.9). Not reachable with this schema | Open: an override is an install change, needs the user |
| F6 | low | `docs/scoreboard/spec-snapshot/README.md`, `NOTICE` | Upstream NOTICE ("Copyright 2026 x402 Foundation") not carried; our NOTICE says no third-party source is included (Apache-2.0 4(d)) | Fixed by the Lead: `spec-snapshot/NOTICE.upstream` (verbatim, at the pin) and a third-party documents entry in `NOTICE` |
| F7 | low | `suite.ts:688,706` | A deleted, deprecated or relabelled record drops its case from x402 runs with no report row | Fix requested: every coded case without an active record shows a row |
| F8 | info | `records.ts:112-113,125` | `depends_on` accepts ids of unscored records | Carried into 007b (dependency not met) |
| F9 | info | `suite.ts:713`, `packages/mesh/src/api.ts:91` | `listCases` re-reads all records per request | Carried into 007b |

Checked, no problem: YAML custom tags, `__proto__`, alias bombs, multi-document and duplicate keys, merge keys; ajv strict mode, local refs only, linear-time patterns; snapshot files byte-identical to upstream at `90e3913`; yaml ISC and ajv MIT, no install scripts, no own advisories; no secrets; unscored rows are `skip` and `passed` needs no skips; 124/124 tests passed in the reviewer's own run (2026-12-07).
