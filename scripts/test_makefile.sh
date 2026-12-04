#!/usr/bin/env bash
# Tests for the Makefile. Run: bash scripts/test_makefile.sh
# WHY make -n: it prints each recipe and runs none, so the tests check what a
# target calls without starting a dashboard or ending claude sessions. The
# guard tests run make for real: a guard exits before any line that changes
# state. A temp HOME keeps the real ~/.agenthive out of it.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FAILS=0
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
export HOME="$TMP/home"
mkdir -p "$HOME"
# A parent make (make test) passes its flags and variables down; drop them.
unset MAKEFLAGS MFLAGS MAKELEVEL DIRS ID CONFIRM INGEST_DB_PATH

# check <name> <expected> <actual>: compare and report one assertion.
check() {
  if [[ "$2" == "$3" ]]; then
    echo "PASS $1"
  else
    echo "FAIL $1: expected [$2] got [$3]"
    FAILS=$((FAILS + 1))
  fi
}

# yes_if <command...>: print yes when the command succeeds, else no.
yes_if() { "$@" && echo yes || echo no; }

# mk <args...>: run make in the repo; print stdout and stderr.
mk() { make --no-print-directory -C "$ROOT" "$@" 2>&1; }

# --- help ---
check "make with no target prints help" "$(mk help)" "$(mk)"
targets="$(mk help | awk '/^  [a-z]/ { print $1 }' | tr '\n' ' ')"
check "help lists every target" \
  "help start stop restart status logs serve install reinstall uninstall update sessions kill-session kill-sessions deps dev test typecheck lint check doctor clean db-reset " \
  "$targets"

# --- every target has a recipe that make accepts ---
for t in $targets; do
  mk -n "$t" ID=x CONFIRM=yes >/dev/null
  check "make -n $t exits 0" 0 $?
done

# --- what the targets call ---
mkdir -p "$HOME/.claude"
check "start: default DIRS skip a profile dir that does not exist" yes \
  "$(yes_if grep -qx "scripts/agenthive-cli.sh start $HOME/.claude" <<<"$(mk -n start)")"
mkdir -p "$HOME/.claude-personal"
check "start: default DIRS are both profiles" yes \
  "$(yes_if grep -qx "scripts/agenthive-cli.sh start $HOME/.claude-personal $HOME/.claude" <<<"$(mk -n start)")"
check "start: DIRS overrides the profiles" yes \
  "$(yes_if grep -qx 'scripts/agenthive-cli.sh start /a /b' <<<"$(mk -n start DIRS='/a /b')")"
check "restart: stop, then start" "$(printf '%s\n' 'scripts/agenthive-cli.sh stop' 'scripts/agenthive-cli.sh start /a')" \
  "$(mk -n restart DIRS=/a)"
check "kill-session: passes ID" yes \
  "$(yes_if grep -qx 'scripts/agenthive-cli.sh kill "s-1"' <<<"$(mk -n kill-session ID=s-1)")"
check "kill-sessions: kills all" yes \
  "$(yes_if grep -qx 'scripts/agenthive-cli.sh kill --all' <<<"$(mk -n kill-sessions CONFIRM=yes)")"
check "db-reset: deletes the DB and its WAL files" yes \
  "$(yes_if grep -qx 'rm -f "/x/i.db" "/x/i.db-wal" "/x/i.db-shm"' <<<"$(INGEST_DB_PATH=/x/i.db mk -n db-reset CONFIRM=yes)")"
check "db-reset: default DB is the one of bin/agenthive.js" yes \
  "$(yes_if grep -q "rm -f \"$HOME/.agenthive/ingest.db\"" <<<"$(mk -n db-reset CONFIRM=yes)")"
check "reinstall: stop, install, then start with DIRS" \
  "$(printf '%s\n' 'scripts/agenthive-cli.sh stop' 'scripts/install.sh' 'scripts/agenthive-cli.sh start /a')" \
  "$(mk -n reinstall DIRS=/a | grep -v '^make ')"
check "uninstall: stops the dashboard first" "scripts/agenthive-cli.sh stop" "$(mk -n uninstall | head -1)"

# --- guards, run for real ---
out="$(mk kill-sessions)"
check "kill-sessions: no CONFIRM exits 2" 2 $?
check "kill-sessions: no CONFIRM tells how" yes "$(yes_if grep -q 'CONFIRM=yes' <<<"$out")"
mk kill-sessions CONFIRM=no >/dev/null
check "kill-sessions: CONFIRM other than yes exits 2" 2 $?
out="$(mk db-reset)"
check "db-reset: no CONFIRM exits 2" 2 $?
check "db-reset: no CONFIRM names the data that is lost" yes "$(yes_if grep -q 'notes, pins, reminders and metrics log' <<<"$out")"
out="$(mk kill-session)"
check "kill-session: no ID exits 2" 2 $?
check "kill-session: no ID prints usage" yes "$(yes_if grep -q 'usage: make kill-session ID=' <<<"$out")"
mk status >/dev/null
check "status: not running is not a make error" 0 $?

# --- node of scripts/install.sh first on PATH ---
cp "$ROOT/Makefile" "$TMP/Makefile"
echo /opt/node24/bin/node >"$TMP/.agenthive-node"
check "recipes get the installed node first on PATH" "/opt/node24/bin/" \
  "$(make --no-print-directory -C "$TMP" --eval 'print-path: ; @echo "$$PATH"' print-path | cut -d: -f1)"

echo "---"
[[ $FAILS -eq 0 ]] && echo "all tests passed" || { echo "$FAILS failed"; exit 1; }
