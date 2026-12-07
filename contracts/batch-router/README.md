<!-- SPDX-License-Identifier: Apache-2.0 -->
# relay-mesh-batch-router

> **FROZEN.** Moved in from relay-mesh (M2, XST-002) with its tests; no new work is planned (XST-006). A prototype: DEMO-ONLY, testnet only, unaudited. Change it only to keep the build and its tests passing.

The router behind relay-mesh's **multi-transfer batching**: one contract call makes N token `transfer` calls, each still authorized by its payer's own unmodified signed auth entry, so a facilitator can settle several `exact` payments in one transaction. It holds nothing and has no privileges.

It is not the x402 `batch-settlement` scheme (payment channels with cumulative vouchers, the `batch-settlement` part of this repository). See the [glossary](../../docs/GLOSSARY.md).

- Design and safety argument: [trust model memo, section 6](../../docs/relay-mesh/trust-model-memo.md) and [`docs/relay-mesh/README.md`](../../docs/relay-mesh/README.md).
- Testnet contract id: [`config/testnet/relay-mesh.json`](../../config/testnet/relay-mesh.json).
- Tests: `pnpm contracts:test` from the repository root, or `bash scripts/check.sh` for every check.
