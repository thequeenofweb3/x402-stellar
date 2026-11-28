#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# PreToolUse guard for Edit/Write/MultiEdit/NotebookEdit (ENGINEERING.md section 8).
# Blocks edits to rule files, the scoreboard target and opt-out lists, and locked tests.
# The user changes these by hand.
set -euo pipefail
input=$(cat)
root="${CLAUDE_PROJECT_DIR:-$(cd "$(dirname "$0")/../.." && pwd)}"
path=$(printf '%s' "$input" | jq -r '.tool_input.file_path // .tool_input.notebook_path // empty')
[ -z "$path" ] && exit 0
case "$path" in /*) abs="$path" ;; *) abs="$root/$path" ;; esac
abs=$(realpath -m -- "$abs")
rel="${abs#"$root"/}"

deny() {
  jq -n --arg r "$1" '{hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:$r}}'
  exit 0
}

# Only guard files inside this project.
[ "$rel" = "$abs" ] && exit 0

case "$rel" in
  .claude/*|CLAUDE.md|AGENTS.md|ENGINEERING.md|docs/GATES.md)
    deny "Protected file ($rel): agent rules change only by the user (ENGINEERING.md section 8)." ;;
  scoreboard/targets.yaml|scoreboard/optouts.yaml)
    deny "Protected file ($rel): only the user adds scoreboard targets or records opt-outs (ENGINEERING.md rule S9)." ;;
esac

# Locked tests: any path listed in work/*/tests.lock ("<sha256>  <path>").
shopt -s nullglob
for lock in "$root"/work/*/tests.lock; do
  while read -r _hash lpath; do
    [ -z "${lpath:-}" ] && continue
    lpath="${lpath#\*}"
    if [ "$(realpath -m -- "$root/$lpath")" = "$abs" ]; then
      deny "Locked test ($rel) is listed in ${lock#"$root"/}. Changing a locked test needs the user's approval (ENGINEERING.md step 3)."
    fi
  done < "$lock"
done
exit 0
