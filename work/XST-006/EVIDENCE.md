# Evidence: XST-006
Tree hash: `e42d424694f1942cdc65ae743972b904af7836d0ecec32cca750d64a6e85593a` (sha256 of the sorted `sha256sum` list over `git ls-files --cached --others --exclude-standard`, excluding `work/XST-006/logs/` and `work/XST-007/`; per-file list in `logs/tree-sha256sums-2026-12-07.txt`), on HEAD `cedc23180860755899535309c374d5ac7a467044` plus 39 uncommitted paths (`logs/git-status-2026-12-07.txt`, 40 after XST-007 appeared).
Last edit: 2026-12-07 15:22:17 +01:00 (`work/XST-006/CONTRACT.md`; last non-ticket file `SECURITY.md` 15:17:01).     Verifier run: 2026-12-07 15:22:37 to 15:25:25 +01:00 (Sonnet Verifier).

| # | Command (run with set -o pipefail) | Exit | Start | Log |
|---|---|---|---|---|
| 1 | `bash scripts/check.sh` (full) | 0 | 15:22:37 | `work/XST-006/logs/check-2026-12-07.log` |
| 2 | `bash scripts/check-claims.sh --self-test` | 0 | 15:22:41 | `work/XST-006/logs/claims-self-test-2026-12-07.log` |
| 3 | `node scripts/check-links.mjs` | 0 | 15:22:41 | `work/XST-006/logs/links-2026-12-07.log` |
| 4 | `bash scripts/check-claims.sh` in scratch copy with bad doc | 1 | 15:22:57 | `work/XST-006/logs/claims-bad-input-2026-12-07.log` |
| 5 | `node scripts/check-links.mjs` in scratch copy with bad doc | 1 | 15:22:59 | `work/XST-006/logs/links-bad-input-2026-12-07.log` |
| 6 | claims + links re-run after `work/XST-007/CONTRACT.md` appeared | 0, 0 | 15:25:18 | `work/XST-006/logs/claims-links-rerun-after-xst007-2026-12-07.log` |
| 7 | static criteria (FROZEN, glossary, SECURITY.md, workflow pins) | 0 | 15:25:25 | `work/XST-006/logs/static-criteria-2026-12-07.log` |
| - | `sha256sum -c work/XST-006/tests.lock` | not run | - | no `tests.lock` exists (Tier B) |

Counts seen in run 1 (contract floor in brackets): relay-mesh vitest 110 passed, 12 files [110]; batch-settlement TS 35 passed, 4 files [35]; web vitest 3 passed [3]; `contracts/` cargo 4 + 18 + 2 = 24 passed [24]; `channel/` cargo 19 passed [19]. Claims self-test: 49 cases as expected; claims lint: 86 files clean, 3 allow-listed hits; links: 40 links in 71 Markdown files, all resolve. None below the floor.

Run 4/5 input (`logs/bad-input-doc-2026-12-07.md.txt`): `We are x402 certified and the first facilitator on Stellar.` plus `[..](./does-not-exist.md)`, added only in `/tmp/claude-1000/s/844783157050/scratchpad/xst006-verify/docs/verifier-probe.md`. Claims: 2 findings (G-NOVELTY `first facilitator on Stellar`, S13 `certified`), exit 1. Links: `docs/verifier-probe.md:5: ./does-not-exist.md (docs/does-not-exist.md not found)`, exit 1.

Notes on the tree during the run:
- `work/XST-007/CONTRACT.md` was created at 15:23:51 by another agent, during run 1 (after its claims/links steps). Out of XST-006 scope; excluded from the tree hash. Run 6 lints the tree with it present: both exit 0.
- `site/src/content/docs/reference/interfaces.md` and `evidence/spike-01.md` got mtime 15:24:35. That is `site/scripts/sync.mjs` inside run 1 rewriting generated pages. Their content hashes did not change (before/after lists differ only by the XST-007 line).

## Red run (before implementation)
None. Tier B has no Test author step and no `tests.lock`. Negative evidence is runs 4 and 5 instead.

## Testnet evidence
None. No testnet scripts are in scope.

## Not run, and why
- GitHub Actions workflow `.github/workflows/check.yml`: no remote; it has never run on GitHub's runners. Only its text was inspected (run 7: actions pinned by SHA, `persist-credentials: false`, `set -o pipefail; bash scripts/check.sh`).
- Testnet scripts: none in scope.
- Suite self-test (honest, strict and sabotaged mocks): no conformance case changed.
- I did not re-run the reviewers' probes ("16 of 16 broken-link probes", "self-test stops the build", action SHAs matching tags). They are reviewer statements, not Verifier evidence. No Implementer hand-off file exists in `work/XST-006/` to compare.

## What a green result here does not establish
(From CONTRACT.md) Whether the workflow passes on GitHub's runners. Claims worded in ways the linter does not match (see REVIEW-combined-2.md: exact-quoted claims, unrelated nearby negations, bare counts like `22/22`, "secure"/"audited"/"decentralized", "never been built"). External links going stale.
