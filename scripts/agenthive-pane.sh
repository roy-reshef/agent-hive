#!/usr/bin/env bash
# agenthive-pane.sh <env-file> <command> [args ...]
# WHAT: the first process in a pane that `agenthive claude` opens. It clears
#       the env the pane got from the tmux server, loads the env of the
#       calling shell from <env-file>, deletes the file, and then runs the
#       command in its place.
# WHY: see write_env_file in agenthive-cli.sh. Clearing first matters: the
#      tmux server's env comes from the shell that started the server. A var
#      set there and unset in the calling shell (CLAUDE_CONFIG_DIR!) would
#      otherwise leak into this claude and pick the wrong profile. Only the
#      pane's own TMUX, TMUX_PANE and TERM stay. The file can hold secrets, so
#      it is deleted before the command starts.
#      The file can also set AGENTHIVE_PROMPT (not exported): the first prompt
#      of a new claude, added as the last argument. WHY "--" before it: a
#      prompt that starts with "-" is not an option. WHY not a tmux argument:
#      see startAgentSession in ingest/terminal/agent.ts.
set -u
env_file="$1"
shift
for var in $(compgen -e); do
  case "$var" in
    TMUX | TMUX_PANE | TERM) ;;
    *) unset "$var" 2>/dev/null ;;
  esac
done
# shellcheck disable=SC1090
source "$env_file" 2>/dev/null
rm -f "$env_file"
exec "$@" ${AGENTHIVE_PROMPT:+-- "$AGENTHIVE_PROMPT"}
