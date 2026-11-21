#!/usr/bin/env bash
# agenthive-hook.sh: the SessionStart hook that `agenthive claude` adds with --settings.
# WHAT: tag this tmux pane with the session id from the hook input (pane option
#       @agenthive_session), so the dashboard finds the pane of a session.
# WHY a pane option, not a file: the tag lives and dies with the pane, so no
#     entry goes stale. The hook runs again after /clear, /resume and /compact
#     and sets the id that claude uses from then on. It prints nothing: Claude
#     Code adds SessionStart stdout to the model's context.
#     The pane also keeps its earlier session ids (@agenthive_previous), so the
#     dashboard can open this claude from the page of an earlier session.

# How many earlier session ids a pane keeps.
readonly PREVIOUS_MAX=20

# session_id_from_json <json>
# WHAT: print the session_id value of the hook input, or nothing.
# WHY sed, not jq: jq is not always installed. The input may be pretty-printed,
#     so newlines are removed first. Only the characters of a session id pass.
session_id_from_json() {
  tr -d '\n' <<<"$1" |
    sed -n 's/.*"session_id"[[:space:]]*:[[:space:]]*"\([A-Za-z0-9:._-]\{1,256\}\)".*/\1/p'
}

# next_previous <previous> <current> <new>
# WHAT: print the pane's earlier session ids after the pane moves from
#       <current> to <new>, oldest first: <current> goes at the end, <new>
#       comes out, each id is in it once (at its newest place), and only the
#       newest PREVIOUS_MAX stay.
# WHY: /clear and /resume give the same claude a new session id. The page of
#      the old id then finds this pane here, and opens this claude instead of
#      starting a second one with --resume.
next_previous() {
  local -a ids kept=()
  local i
  read -ra ids <<<"$1 $2"
  # Newest first, so the newest copy of an id is the one that stays.
  for ((i = ${#ids[@]} - 1; i >= 0 && ${#kept[@]} < PREVIOUS_MAX; i--)); do
    [[ "${ids[i]}" == "$3" || " ${kept[*]} " == *" ${ids[i]} "* ]] && continue
    kept=("${ids[i]}" "${kept[@]}")
  done
  echo "${kept[*]}"
}

# hook_main: read the hook input from stdin and tag the pane. Never fails claude.
hook_main() {
  local id state current previous
  id="$(session_id_from_json "$(cat)")"
  [[ -n "$id" && -n "${TMUX_PANE:-}" ]] || return 0
  # In a pane, tmux finds its own server through $TMUX. One read gives the
  # current tag and the earlier ids; "|" is not in a session id, and a
  # whitespace separator would drop an empty first field.
  state="$(tmux display-message -p -t "$TMUX_PANE" '#{@agenthive_session}|#{@agenthive_previous}' 2>/dev/null)" || state=""
  IFS='|' read -r current previous <<<"$state"
  # One tmux call sets both options (";" separates tmux commands).
  tmux set-option -p -t "$TMUX_PANE" @agenthive_previous "$(next_previous "$previous" "$current" "$id")" \; \
    set-option -p -t "$TMUX_PANE" @agenthive_session "$id" >/dev/null 2>&1 || true
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  hook_main
  exit 0
fi
