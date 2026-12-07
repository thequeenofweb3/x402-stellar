<!-- SPDX-License-Identifier: Apache-2.0 -->
# @relay-mesh/mcp

> **FROZEN.** Moved in from relay-mesh (M2, XST-002); kept as it is, no new work is planned (XST-006). A prototype: DEMO-ONLY, testnet only, unaudited. Change it only to keep the build and the checks passing.

An MCP server (stdio) exposing `x402.pay_via_mesh` (also registered as `x402_pay_via_mesh`), which pays an x402 resource on Stellar testnet through the relay-mesh gateway.

- Start: `pnpm mcp:start` from the repository root.
- How it was exercised: the MCP step of `pnpm e2e`, recorded in [`docs/relay-mesh/README.md`](../../docs/relay-mesh/README.md).
