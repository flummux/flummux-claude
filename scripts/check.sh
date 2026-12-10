#!/usr/bin/env bash
# The full gate: everything CI runs, plus the checks that need Claude Code.
set -euo pipefail
cd "$(dirname "$0")/.."

npm run check

claude_bin=$(command -v claude || true)
if [[ -z "$claude_bin" && -x "$HOME/.local/bin/claude" ]]; then
  claude_bin="$HOME/.local/bin/claude"
fi
if [[ -z "$claude_bin" ]]; then
  echo "check.sh: claude not found; plugin validate and plugin test not run" >&2
  exit 1
fi
"$claude_bin" plugin validate .
if compgen -G 'tests/*.test.ts' >/dev/null || compgen -G 'tests/*.test.tsx' >/dev/null; then
  "$claude_bin" plugin test .
fi
