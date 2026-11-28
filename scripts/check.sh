#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Runs every check in the repo (ENGINEERING.md section 4, step 7).
# Each part runs its own original checks until M5 unifies them, and says
# "skipped" while it has not moved in. Any scan or tool error fails the run.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "== Shell syntax"
shopt -s nullglob globstar
for f in scripts/**/*.sh packages/*/scripts/*.sh .claude/hooks/*.sh; do bash -n "$f"; done

echo "== Secrets (G-SECRETS)"
# Never scanned: dependencies, build output, research notes, ticket logs.
excl=(--exclude-dir=node_modules --exclude-dir=target --exclude-dir=dist --exclude-dir=.astro --exclude-dir=research_notes)
# 1. Secret-bearing paths must not exist inside the repo. Throwaway keys live in .cache/ (gitignored)
#    and are checked by name only; .relaymesh/ is the old relay-mesh location and is refused outright.
found=$(find . \( -name node_modules -o -name target -o -name dist -o -name .astro -o -path './work/*/logs' \) -prune -o \
  \( -name .relaymesh -o -name oz-testnet-api-key -o -name '.env' -o \( -name '.env.*' ! -name .env.example \) -o -name '*.secret' -o -name '*.key' \) -print) \
  || { echo "secret path scan failed (find error)"; exit 1; }
[ -z "$found" ] || { echo "secret-bearing path present:"; echo "$found"; exit 1; }
# 2. No Stellar secret seed in any text file outside .cache/ (grep exit: 0 match, 1 none, >1 error).
rc=0
hits=$(grep -rIlE "${excl[@]}" --exclude-dir=.cache '(^|[^A-Z2-7])S[A-Z2-7]{55}([^A-Z2-7]|$)' .) || rc=$?
[ "$rc" -le 1 ] || { echo "seed scan failed (grep exit $rc)"; exit 1; }
[ -z "$hits" ] || { echo "possible Stellar secret seed in:"; echo "$hits"; exit 1; }

echo "== Stellar SDK versions (XST-002 review F6)"
# relay-mesh is pinned to 16.4.1 until M5; batch-settlement and web need 17.4.0.
# Each line: <folder whose node_modules is checked> <expected version>.
while read -r dir want; do
  [ -d "$dir" ] || continue
  got=$(node -p "require('./$dir/node_modules/@stellar/stellar-sdk/package.json').version" 2>/dev/null) || got="missing"
  [ "$got" = "$want" ] || { echo "$dir resolves @stellar/stellar-sdk $got, expected $want"; exit 1; }
  echo "   $dir: $got"
done <<'PAIRS'
. 16.4.1
packages/stellar 16.4.1
packages/facilitator 16.4.1
packages/scheme-batch-settlement 17.4.0
web 17.4.0
PAIRS

echo "== TypeScript"
ran_ts=0
if [ -d packages ] && compgen -G "packages/*/package.json" >/dev/null; then
  # Each moved part registers its own checks as root scripts (check:relay-mesh, check:batch-settlement, ...).
  scripts=$(node -e 'const s=require("./package.json").scripts||{};console.log(Object.keys(s).filter(k=>k.startsWith("check:")&&k!=="check:all").join(" "))')
  [ -n "$scripts" ] || { echo "packages exist but the root package.json defines no check:<part> script"; exit 1; }
  for s in $scripts; do echo "-- pnpm run $s"; pnpm run "$s"; ran_ts=1; done
fi
[ "$ran_ts" = 1 ] || echo "   no packages yet, skipped"

echo "== Rust"
# contracts/: relay-mesh's original check (cargo test). channel/: batch-settlement's original check.
if [ -f contracts/Cargo.toml ]; then
  echo "-- contracts/"; (cd contracts && cargo test --workspace)
else
  echo "   contracts/: not moved in yet, skipped"
fi
if [ -f channel/Cargo.toml ]; then
  echo "-- channel/"; (cd channel && cargo fmt --all -- --check && cargo clippy --all-targets -- -D warnings && cargo test)
else
  echo "   channel/: not moved in yet, skipped"
fi

echo "== all checks passed"
