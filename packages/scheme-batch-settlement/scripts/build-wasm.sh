#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Builds only this project's contract (stellar CLI 25.2.0, toolchain from channel/rust-toolchain.toml).
# Moved into x402-stellar (M3, XST-003): the contract's Cargo workspace is channel/.
set -euo pipefail
cd "$(dirname "$0")/../../../channel"
CARGO_BUILD_JOBS=4 nice -n 10 stellar contract build --package sik-x402-batch-settlement-channel
ls -l target/wasm32v1-none/release/sik_x402_batch_settlement_channel.wasm
sha256sum target/wasm32v1-none/release/sik_x402_batch_settlement_channel.wasm
