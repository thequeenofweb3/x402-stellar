# Evidence: XST-004 (#3341 reply, Tier C)
Date: 2026-12-05. Run by the Lead, not a separate Verifier.

File hashes:
3c18fabc95f7971a4ba231993c67adf0f8d4c4425f9dd696c76d58688c016829  drafts/batch-settlement/p090-x402-3341.md
100a1c23d10d8602828c6396da93ef04dbb9c00abca55d5b1002c2d0796c3f59  docs/batch-settlement/PRIOR-ART.md
b31ad0395e7d03f3ca25878f7e4e50f1c1991f1c9b7d0b70389103179bf36af4  docs/batch-settlement/RISKS.md

| Check | Result | Log (local, gitignored) |
|---|---|---|
| Upstream re-check: #3341, binding search, spec folder, related repos | no Stellar binding found | logs/upstream-recheck.log |
| Six linked testnet transactions on Horizon | 5 successful, 1 failed as described | logs/upstream-recheck.log |
| `node scripts/lint.ts` (batch-settlement package) | exit 0 | logs/verify.log |
| Nine links in the draft | HTTP 200 | logs/verify.log |
| Claims audit | findings fixed; fixes not re-audited | REVIEW-claims.md |

Not run: `scripts/check.sh` (no code changed); docs site build.
Not established: that maintainers or the issue author want this; that nobody is drafting privately.
