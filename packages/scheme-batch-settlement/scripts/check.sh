#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Batch-settlement's own offline checks (no network), as before the move, at their
# new paths (M3, XST-003). The repo-wide check is scripts/check.sh at the root.
# Cargo runs niced with 2 jobs and no incremental cache (shared machine).
# Set XBS_SKIP_SURFACES=1 to skip the web app and docs site builds.
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
export CARGO_INCREMENTAL=0
(cd "$root/channel" && nice -n 10 cargo fmt --all -- --check && nice -n 10 cargo clippy -j 2 --all-targets -- -D warnings && nice -n 10 cargo test -j 2)
(cd "$root/packages/scheme-batch-settlement" && pnpm run lint && pnpm run typecheck && pnpm run test)
if [ "${XBS_SKIP_SURFACES:-0}" != "1" ]; then
  (cd "$root/web" && pnpm run typecheck && pnpm run test && nice -n 10 pnpm run build)
  (cd "$root/site" && nice -n 10 pnpm run build)
fi
