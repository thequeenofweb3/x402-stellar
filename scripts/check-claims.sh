#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Claims linter entry point (XST-006): G-NOVELTY wording, the scoreboard wording
# rule and the wallet name. The rules and exemptions are in scripts/check-claims.mjs.
# Usage: bash scripts/check-claims.sh [--root <dir>]   lint the repository
#        bash scripts/check-claims.sh --self-test       check the linter against scripts/check-claims.cases.txt
set -euo pipefail
exec node "$(dirname "$0")/check-claims.mjs" "$@"
