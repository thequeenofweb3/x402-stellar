<!-- SPDX-License-Identifier: Apache-2.0 -->
# relay-mesh-registry

> **FROZEN.** Moved in from relay-mesh (M2, XST-002) with its tests; no new work is planned (XST-006). A prototype: DEMO-ONLY, testnet only, unaudited. Change it only to keep the build and its tests passing.

The staking and slashing registry for relay-mesh facilitator nodes (Soroban, Rust): operators bond stake to register, slashes are escrowed for a dispute window, and censorship challenges can be opened by anyone with a bond.

- Design and recorded testnet runs: [`docs/relay-mesh/README.md`](../../docs/relay-mesh/README.md) (Contracts, Multisig admin, Results) and the [trust model memo](../../docs/relay-mesh/trust-model-memo.md).
- Testnet contract id: [`config/testnet/relay-mesh.json`](../../config/testnet/relay-mesh.json).
- Tests: `pnpm contracts:test` from the repository root, or `bash scripts/check.sh` for every check.
