#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Runs every check in the repo (ENGINEERING.md section 4, step 7).
# Each part registers its own checks (check:<part>); since M5 they share one
# TypeScript and one test runner (vitest). A part that has not moved in says
# "skipped". Any scan or tool error fails the run.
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

echo "== Claims wording (G-NOVELTY, scoreboard wording, Varial) (XST-006)"
bash scripts/check-claims.sh --self-test   # the linter catches its bad cases and passes its good ones
bash scripts/check-claims.sh

echo "== Upstream spec snapshot unchanged (XST-007)"
# Verbatim copies at the pinned commit; case records quote them (docs/scoreboard/spec-snapshot/README.md).
(cd docs/scoreboard/spec-snapshot && sha256sum --quiet -c SHA256SUMS)

echo "== Relative links in Markdown and the docs site (XST-006)"
node scripts/check-links.mjs

echo "== Stellar SDK versions (XST-002 review F6, XST-005)"
# One @stellar/stellar-sdk for the whole workspace since M5 (XST-005).
# Each line: <folder whose node_modules is checked> <expected version>.
while read -r dir want; do
  [ -d "$dir" ] || continue
  got=$(node -p "require('./$dir/node_modules/@stellar/stellar-sdk/package.json').version" 2>/dev/null) || got="missing"
  [ "$got" = "$want" ] || { echo "$dir resolves @stellar/stellar-sdk $got, expected $want"; exit 1; }
  echo "   $dir: $got"
done <<'PAIRS'
. 17.4.0
packages/stellar 17.4.0
packages/facilitator 17.4.0
packages/conformance 17.4.0
packages/mesh 17.4.0
packages/mcp 17.4.0
packages/demo 17.4.0
packages/scheme-batch-settlement 17.4.0
web 17.4.0
PAIRS
# Nothing else in the install (for example @x402/stellar) may pull in a second SDK or TypeScript.
if [ -d node_modules/.pnpm ]; then
  for pkg in '@stellar+stellar-sdk' 'typescript'; do
    # Store folders are <name>@<version>[_<peer suffix>]; keep only <version>.
    versions=$(find node_modules/.pnpm -mindepth 1 -maxdepth 1 -name "$pkg@*" -printf '%f\n' \
      | while read -r d; do v=${d#"$pkg@"}; echo "${v%%_*}"; done | sort -u)
    [ "$(printf '%s\n' "$versions" | grep -c .)" = 1 ] || { echo "more than one $pkg installed: $(echo $versions)"; exit 1; }
    echo "   $pkg: $versions (one version)"
  done
fi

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
