#!/bin/bash -p
# Claude Code passes every shell command it starts to this file as $1 (tools/output_guard.py sets it up).
# The AI's own commands run behind output_shell.py, which hides secrets in what they print.
# Hooks and MCP servers talk to Claude Code in their own format, so they run as they are.
run=/bin/bash
case "$1" in *"/shell-snapshots/snapshot-zsh-"*)
  run=/bin/zsh
  [ -x "$run" ] || run=$(command -v zsh);;
esac
case "$1" in *"/shell-snapshots/snapshot-"*|*" && pwd -P >| "*)
  exec "$DAYSHIRUBE_OUTPUT_PYTHON" -ISB "${0%/*}/output_shell.py" "$run" -c "$1";;
esac
exec "$run" -c "$1"
