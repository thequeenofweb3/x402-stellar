<!-- SPDX-License-Identifier: Apache-2.0 -->
# Security policy

x402-stellar is a demo that runs on Stellar testnet only. It has not had an external review. Its facilitator nodes, gateway and channel contract handle payment authorizations, so a bug can still make a node settle the wrong thing, settle twice or report a payment that never landed. Please report problems privately.

## Reporting a problem

Once the repository is public, use GitHub's private vulnerability reporting: open the repository's **Security** tab and choose **Report a vulnerability**. Until then, tell the maintainer directly. Do not open a public issue or pull request for a security problem.

Include what you found, the smallest way to reproduce it (a request, a testnet transaction or a test) and the impact you expect. Please reproduce on Stellar testnet only. Never send mainnet transactions to demonstrate a problem.

This is a small project; fixes are made on a best-effort basis. A problem that can move funds the payer did not authorize is handled first. Security fixes are labelled as fixes and get a repository advisory.

## In scope

- A facilitator node (`packages/facilitator`, `packages/scheme-batch-settlement`) that verifies or settles a payment the payer did not authorize: a different amount, asset or recipient, an expired or tampered authorization, a reused payload, or extra operations.
- A node or the gateway (`packages/gateway`) reporting `success` before the transaction is on chain, settling one buyer intent twice, or treating an unknown outcome as a failure and paying again.
- The channel contract (`channel/`): accepting a voucher it should refuse, paying out more than the deposit, or locking funds.
- The conformance runner (`packages/conformance`): reaching a facilitator that is not on the approved target list, exceeding its rate budget, or leaking an operator's API key.
- Any secret written to a file, a log, a fixture or the CI workflow.

## Findings about other teams' facilitators

The conformance suite tests other operators' public testnet facilitators. A security failure we find in someone else's service is kept private, shown only as "under disclosure", and reported to that operator. It is published only after a fix, or 90 days after the report.

## Known limits, not vulnerabilities

- Testnet only. Nothing here is meant to be pointed at mainnet; running it there is out of scope.
- The channel contract and the trust-model memo have had no external review yet; that alone is not a finding.
- The staking registry, the MCP tool and multi-transfer batching (`contracts/batch-router`) are frozen and not developed further.
- Public testnet RPC and outside facilitators have their own limits and policies; report issues in them to their maintainers.

## Supported versions

Only the latest commit on `main`. There are no releases yet.

## Safe harbour

Good-faith research that follows this policy, stays on testnet, avoids other people's funds and data, and gives reasonable time to fix before disclosure will not be pursued.
