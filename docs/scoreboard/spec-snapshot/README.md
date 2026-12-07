<!-- SPDX-License-Identifier: Apache-2.0 -->
# x402 spec snapshot (XST-007)

Verbatim copies of two upstream files, so conformance case records can quote a clause and hash the quote (rule S1 in the engineering rules). Do not edit them; a new pin replaces both files together with the `@x402/*` package pins.

- Source: https://github.com/x402-foundation/x402
- Commit: `90e3913076b8c5a4681ca80f3658ea0c13af1bee` (2026-12-01, the commit that sets `@x402/stellar` to 2.33.0)
- Licence: Apache-2.0 (upstream `LICENSE`), Copyright 2026 x402 Foundation; upstream NOTICE kept verbatim in `NOTICE.upstream`
- Fetched: 2026-12-07

| File here | Upstream path | sha256 |
|---|---|---|
| `x402-specification-v2.md` | `specs/x402-specification-v2.md` | `c0c94b8cc8ed6b95ebc85c893277b6259a8ff92c0545d746c9574a1682ccb1a5` |
| `scheme_exact_stellar.md` | `specs/schemes/exact/scheme_exact_stellar.md` | `88e14577800e04f3b76f3a4bfe79ff7422b635975f1bbe4ec30ceeddb6fcdaac` |

`SHA256SUMS` holds these hashes (and `NOTICE.upstream`'s); `scripts/check.sh` fails if any copy changes.
