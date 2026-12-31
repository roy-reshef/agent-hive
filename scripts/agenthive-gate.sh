#!/usr/bin/env bash
# agenthive-gate.sh <url> [max seconds]: the PreToolUse hook of the loop agent of a work item.
# WHAT: sends the hook input (stdin) to the gate of the item in AgentHive
#       (ingest/automation/gate.ts), and prints its answer: {} lets the call
#       go on, a "deny" answer stops it, with the reason for claude.
# WHY fail closed (exit 2): when AgentHive does not answer, no one checks the
#     plan approval and the round limit, so the call must not run. Claude
#     gets the stderr text as the reason.
# WHY curl: the hook runs in the pane, and bash has no HTTP client.
# WHY a long time limit: before the code critic, the gate runs the checks of
#     the plan. It must be shorter than the time limit of the hook, because a
#     hook that runs out of time lets the call go on.

# gate_main <url> [max seconds]: ask the gate; exit 2 when it does not answer.
gate_main() {
  local answer
  answer="$(curl -sS --fail --max-time "${2:-10}" -H 'Content-Type: application/json' --data-binary @- "$1")" || {
    echo "AgentHive did not answer, so the gate of this work item is closed. Tell the user, and stop." >&2
    return 2
  }
  printf '%s\n' "$answer"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  gate_main "$@"
  exit $?
fi
