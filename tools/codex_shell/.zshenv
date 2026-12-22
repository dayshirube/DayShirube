# zsh reads this first in the shells of a Codex chat (ZDOTDIR; tools/output_guard.py sets it up).
# A command of the AI starts again behind output_shell.py, which hides secrets in what it prints, also while it runs.
# Codex also starts shells to read the user's settings and to run hooks: those have no tool call and run as they are.
if [[ -n $DAYSHIRUBE_ZDOTDIR ]]; then export ZDOTDIR=$DAYSHIRUBE_ZDOTDIR; else unset ZDOTDIR; fi
if [[ -n $DAYSHIRUBE_BASH_ENV ]]; then export BASH_ENV=$DAYSHIRUBE_BASH_ENV; else unset BASH_ENV; fi
if [[ -n $CODEX_TOOL_CALL_ID && -n $DAYSHIRUBE_OUTPUT_SHELL ]] && (( ${+ZSH_EXECUTION_STRING} )); then
  () {
    local shell=/bin/zsh
    [[ $ZSH_ARGZERO == /*zsh && -x $ZSH_ARGZERO ]] && shell=$ZSH_ARGZERO
    [[ -x $shell ]] || shell=${commands[zsh]}
    local -a run=($DAYSHIRUBE_OUTPUT_PYTHON -ISB $DAYSHIRUBE_OUTPUT_SHELL $shell)
    [[ -o login ]] && run+=(-l)
    unset DAYSHIRUBE_OUTPUT_SHELL DAYSHIRUBE_OUTPUT_PYTHON DAYSHIRUBE_ZDOTDIR DAYSHIRUBE_BASH_ENV
    exec "$run[@]" -c "$ZSH_EXECUTION_STRING" "$ZSH_ARGZERO" "$@"
  } "$@"
  exit 126
fi
if [[ -r ${ZDOTDIR:-$HOME}/.zshenv ]]; then source "${ZDOTDIR:-$HOME}/.zshenv"; fi
