#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# PreToolUse guard for Bash (ENGINEERING.md section 8).
# Blocks commits, pushes, publishing, outreach via gh, mainnet writes, ALLOW_MAINNET,
# edits to protected files through the shell, and test runs piped without pipefail.
set -euo pipefail
cmd=$(jq -r '.tool_input.command // empty')
[ -z "$cmd" ] && exit 0

deny() {
  jq -n --arg r "$1" '{hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:$r}}'
  exit 0
}
has() { printf '%s' "$cmd" | grep -Eq -- "$1"; }

has '(^|[^[:alnum:]_-])git([[:space:]]+[^;&|[:space:]]+)*[[:space:]]+(commit|push)([[:space:]]|$)' \
  && deny "Agents do not commit or push; the user does (CLAUDE.md, programme AGENT_GUIDE)."
has '(^|[^[:alnum:]_-])gh[[:space:]]+(pr|issue|release|repo|gist)[[:space:]]+(create|comment|edit|merge|close|reopen|review|delete|fork)' \
  && deny "No GitHub writes or outreach by agents (G-OUTREACH). Draft the text in drafts/ instead."
has '(^|[^[:alnum:]_-])gh[[:space:]]+api([[:space:]].*)?[[:space:]](-X|--method)[[:space:]]*(POST|PUT|PATCH|DELETE)' \
  && deny "No GitHub API writes by agents (G-OUTREACH)."
has '(^|[^[:alnum:]_-])(npm|pnpm|yarn|cargo)[[:space:]]+publish([[:space:]]|$)' \
  && deny "No package publishing by agents; publishing is a release step for the user."
has 'ALLOW_MAINNET[[:space:]]*=[[:space:]]*["'"'"']?(1|true|TRUE|yes)' \
  && deny "ALLOW_MAINNET is never set by agents (G-VALUE)."
if has '(^|[^[:alnum:]_-])stellar[[:space:]]+(contract[[:space:]]+(deploy|invoke|upload|install|extend|restore)|tx[[:space:]]+(send|submit|sign)|keys[[:space:]]+fund)' \
   && has '(mainnet|pubnet|--network[[:space:]=]+public|Public Global Stellar Network)'; then
  deny "No mainnet writes (G-VALUE). Mainnet is read-only for agents."
fi
if has '(scoreboard/(targets|optouts)\.yaml|ENGINEERING\.md|CLAUDE\.md|\.claude/|docs/GATES\.md)' \
   && has '(>|[[:space:]]tee[[:space:]]|sed[[:space:]]+-i|perl[[:space:]]+-[a-z]*i|[[:space:]](mv|cp|rm|truncate)[[:space:]])'; then
  deny "Protected files are not changed through the shell either (ENGINEERING.md section 8)."
fi
if has '(cargo[[:space:]]+(test|nextest|clippy)|(pnpm|npm|yarn)[[:space:]]+(run[[:space:]]+)?(test|check|e2e|conformance)|node[[:space:]]+--test|scripts/(check|test|lint)\.sh|vitest|playwright[[:space:]]+test)' \
   && has '(^|[^|])\|([^|]|$)' && ! has 'pipefail'; then
  deny "Test or check command piped without 'set -o pipefail' hides failures (ENGINEERING.md principle 3). Prefix with 'set -o pipefail;' or write the full output to a log file."
fi
exit 0
