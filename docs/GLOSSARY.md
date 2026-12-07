<!-- SPDX-License-Identifier: Apache-2.0 -->
# Glossary

One set of words for the whole repository (M6, XST-006). Where two parts used the same word for different things, the entry says which word to use.

| Term | Meaning |
|---|---|
| **x402** | The HTTP 402 payment protocol (x402-foundation/x402). A server answers `402` with its payment requirements; the client pays and retries. |
| **Facilitator** | A service that verifies and settles x402 payments for a resource server: `POST /verify`, `POST /settle`, `GET /supported`. relay-mesh's node is one (`packages/facilitator`). |
| **`exact` scheme** | The x402 scheme where each paid request carries one signed payment of the exact price. On Stellar it is a token `transfer` authorized by the payer's signed auth entry. relay-mesh implements it. |
| **`batch-settlement` scheme** | The x402 scheme where a payer deposits into a payment channel once, signs a cumulative voucher per request off chain, and the server later claims the latest vouchers of many channels in one contract call. Its Stellar binding is a draft in [`drafts/batch-settlement/`](../drafts/batch-settlement/); the part of this repository is named `batch-settlement` ([`docs/batch-settlement/`](batch-settlement/README.md)). |
| **Claim batch** | In `batch-settlement`: one `claim` call that pays the latest vouchers of several channels. |
| **Multi-transfer batching** | In relay-mesh: a facilitator settles several verified `exact` payments in one transaction by calling the batch-router contract ([`contracts/batch-router`](../contracts/batch-router/README.md)), which makes one token `transfer` per payment, each still authorized by its payer's own signed auth entry. Opt-in and outside the conformance suite. **Not** the `batch-settlement` scheme: say "multi-transfer batching", never "batch settlement", for this. FROZEN. |
| **Gateway** | relay-mesh's `RelayGateway` (`packages/gateway`): a facilitator client that fails over across several facilitator nodes. |
| **Conformance case, suite** | A test a facilitator must pass, and the set of them. relay-mesh's suite is described in [`docs/relay-mesh/conformance.md`](relay-mesh/conformance.md). |
| **Result line** | How a conformance result about a facilitator is written: "Passed N of M applicable cases (suite vX, spec @sha, Stellar testnet), last full run <date>", never "certified" or "compliant". `scripts/check-claims.sh` checks the wording. |
| **Unknown (settle outcome)** | A settlement whose outcome is not yet known, for example after a timeout or a lost response. It is neither paid nor failed, and the payment is not signed again while it is unknown; the chain decides. |
| **Varial** | The Stellar browser wallet formerly called "Freighter" (renamed in the Stellar docs on 2026-10-29). Prose says "Varial"; package names, APIs and recorded evidence keep the names they had. |
| **FROZEN** | Moved in with its tests and kept working, with no new work planned: the staking registry ([`contracts/registry`](../contracts/registry/README.md)), the MCP tool ([`packages/mcp`](../packages/mcp/README.md)) and the batch-router ([`contracts/batch-router`](../contracts/batch-router/README.md)). |
| **Throwaway keys** | Testnet keys generated at run time in `.cache/` (gitignored). No key is ever committed. |
