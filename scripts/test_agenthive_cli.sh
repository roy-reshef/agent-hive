#!/usr/bin/env bash
# Unit tests for agenthive-cli.sh, agenthive-hook.sh, agenthive-pane.sh and agenthive-gate.sh.
# Run: bash scripts/test_agenthive_cli.sh
# WHY fake tmux and claude on PATH: the tests check what the command sends to
# tmux and claude, without a tmux server and without starting claude.
set -uo pipefail

SCRIPTS="$(cd "$(dirname "$0")" && pwd)"
# shellcheck source=agenthive-cli.sh
source "$SCRIPTS/agenthive-cli.sh"
# shellcheck source=agenthive-hook.sh
source "$SCRIPTS/agenthive-hook.sh"
set +e

FAILS=0
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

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

# matches <regex> <text>: true when the text matches the extended regex.
matches() { [[ "$2" =~ $1 ]]; }

# --- REPO_ROOT ---
check "repo root is parent of scripts/" "$(cd "$SCRIPTS/.." && pwd -P)" "$REPO_ROOT"

# --- resolve_projects_dir ---
resolve_projects_dir "$TMP/missing" >/dev/null 2>&1
check "missing dir exits 1" 1 $?

mkdir -p "$TMP/real/projects"
ln -s "$TMP/real" "$TMP/link"
REAL="$(cd "$TMP/real/projects" && pwd -P)"
check "relative path becomes absolute" "$REAL" "$(cd "$TMP" && resolve_projects_dir real/projects)"
check "symlink is resolved" "$REAL" "$(resolve_projects_dir "$TMP/link/projects")"
check "config dir gives its projects subdir" "$REAL" "$(resolve_projects_dir "$TMP/real")"

# --- profile_name ---
check "suffix of .claude-<name>" personal "$(profile_name /h/.claude-personal/projects)"
check ".claude is default" default "$(profile_name /h/.claude/projects)"
check "other dir keeps its name" work "$(profile_name /data/work/projects)"
check "unsafe characters become -" "my-dir" "$(profile_name "/h/my dir/projects")"

# Fake tmux and claude: each writes its args, one per line, to $TMP/<name>.args.
mkdir -p "$TMP/bin"
for tool in tmux claude; do
  printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$@" > "%s/%s.args"\n' "$TMP" "$tool" >"$TMP/bin/$tool"
  chmod +x "$TMP/bin/$tool"
done
export PATH="$TMP/bin:$PATH"

# --- profiles_env ---
mkdir -p "$TMP/.claude-personal/projects" "$TMP/.claude/projects"
P="$(cd "$TMP/.claude-personal" && pwd -P)"
O="$(cd "$TMP/.claude" && pwd -P)"
check "one dir: name=config dir" "personal=$P" "$(profiles_env "$TMP/.claude-personal")"
check "two dirs, projects dir accepted" "personal=$P,default=$O" "$(profiles_env "$TMP/.claude-personal" "$TMP/.claude/projects")"
profiles_env "$TMP/.claude" "$TMP/.claude/projects" >/dev/null 2>&1
check "duplicate profile name fails" 1 $?
profiles_env "$TMP/missing" >/dev/null 2>&1
check "missing dir fails" 1 $?

# --- new_token / session_name ---
check "token is 32 hex chars" yes "$(yes_if matches '^[0-9a-f]{32}$' "$(new_token)")"
check "session name: folder and 4 hex" yes "$(yes_if matches '^claude-agent-hive-[0-9a-f]{4}$' "$(session_name /w/agent-hive)")"
check "session name: unsafe characters become -" yes "$(yes_if matches '^claude-my-app-v2-[0-9a-f]{4}$' "$(session_name '/w/my.app:v2')")"

# --- hook_settings ---
settings="$(hook_settings)"
check "hook settings is valid JSON with one SessionStart command" "bash $SCRIPTS/agenthive-hook.sh" \
  "$(node -e 'const s=JSON.parse(process.argv[1]); console.log(s.hooks.SessionStart[0].hooks[0].command)' "$settings" 2>&1)"

# --- in_agenthive_tmux ---
check "TMUX of agenthive server" yes "$(TMUX=/tmp/tmux-1000/agenthive,123,0 yes_if in_agenthive_tmux)"
check "TMUX of own server" no "$(TMUX=/tmp/tmux-1000/default,123,0 yes_if in_agenthive_tmux)"
check "no TMUX" no "$(TMUX='' yes_if in_agenthive_tmux)"

# --- write_env_file ---
# Exported as in a real shell: a VAR=x prefix on a function call comes back after unset.
env_file="$(export TERM=xterm-256color TMUX=/tmp/x,1,0 WEZTERM_PANE=7 CLAUDE_CONFIG_DIR=/h/.claude-personal; write_env_file)"
check "env file: only the user can read it" 600 "$(stat -c %a "$env_file")"
check "env file: keeps CLAUDE_CONFIG_DIR" yes "$(yes_if grep -q 'CLAUDE_CONFIG_DIR="/h/.claude-personal"' "$env_file")"
check "env file: drops TERM, TMUX, WEZTERM_PANE" no "$(yes_if grep -qE ' (TERM|TMUX|WEZTERM_PANE)=' "$env_file")"
rm -f "$env_file"

# --- agenthive-pane.sh ---
printf 'declare -x PATH="%s"\ndeclare -x PANE_TEST_VAR="from file"\n' "$PATH" >"$TMP/pane.env"
check "pane: loads the env file and runs the command" "from file" \
  "$(bash "$SCRIPTS/agenthive-pane.sh" "$TMP/pane.env" bash -c 'echo "$PANE_TEST_VAR"')"
check "pane: deletes the env file" no "$(yes_if test -e "$TMP/pane.env")"
printf 'declare -x PATH="%s"\ndeclare -x CLAUDE_CONFIG_DIR="/h/.claude-personal"\n' "$PATH" >"$TMP/pane.env"
check "pane: a var only the tmux server had is dropped, the pane's own stay" "/h/.claude-personal||%9|tmux-256color" \
  "$(STALE_SERVER_VAR=x TMUX_PANE=%9 TERM=tmux-256color CLAUDE_CONFIG_DIR=/h/.claude \
    bash "$SCRIPTS/agenthive-pane.sh" "$TMP/pane.env" bash -c 'echo "$CLAUDE_CONFIG_DIR|${STALE_SERVER_VAR:-}|$TMUX_PANE|$TERM"')"

# The prompt must reach the command as written: a final ";", quotes, several lines, a leading "-".
show_args='printf "%s|" "$@" "${AGENTHIVE_PROMPT:-not in env}"'
printf 'declare -x PATH="%s"\nAGENTHIVE_PROMPT=%q\n' "$PATH" $'-fix "it";\n$HOME;' >"$TMP/pane.env"
check "pane: the first prompt is the last argument, as written, and not in the env" $'--model|opus|--|-fix "it";\n$HOME;|not in env|' \
  "$(bash "$SCRIPTS/agenthive-pane.sh" "$TMP/pane.env" bash -c "$show_args" show --model opus)"
printf 'declare -x PATH="%s"\n' "$PATH" >"$TMP/pane.env"
check "pane: no prompt adds no argument" "--model|opus|not in env|" \
  "$(AGENTHIVE_PROMPT=stale bash "$SCRIPTS/agenthive-pane.sh" "$TMP/pane.env" bash -c "$show_args" show --model opus)"
printf 'declare -x PATH="%s"\nAGENTHIVE_ARGS=(%q %q)\nAGENTHIVE_PROMPT=%q\n' "$PATH" --agents '{"a": "b c"}' 'go on' >"$TMP/pane.env"
check "pane: the extra arguments come before the prompt, each as one argument" '--model|opus|--agents|{"a": "b c"}|--|go on|not in env|' \
  "$(bash "$SCRIPTS/agenthive-pane.sh" "$TMP/pane.env" bash -c "$show_args" show --model opus)"

# --- agenthive-gate.sh ---
# A fake curl: GATE_CURL_OUT is its answer, GATE_CURL_EXIT its exit code; it keeps its stdin.
mkdir -p "$TMP/gatebin"
printf '#!/usr/bin/env bash\necho "$*" >"%s/curl.args"\ncat >"%s/curl.stdin"\nprintf "%%s" "${GATE_CURL_OUT:-}"\nexit "${GATE_CURL_EXIT:-0}"\n' "$TMP" "$TMP" >"$TMP/gatebin/curl"
chmod +x "$TMP/gatebin/curl"
out="$(echo '{"tool_name":"Agent"}' | PATH="$TMP/gatebin:$PATH" GATE_CURL_OUT='{}' bash "$SCRIPTS/agenthive-gate.sh" http://127.0.0.1:1/gate)"
check "gate: prints the answer of AgentHive" '{}' "$out"
check "gate: sends the hook input" '{"tool_name":"Agent"}' "$(cat "$TMP/curl.stdin")"
check "gate: waits 10 seconds by default" yes "$(yes_if matches '--max-time 10 ' "$(cat "$TMP/curl.args")")"
echo '{}' | PATH="$TMP/gatebin:$PATH" GATE_CURL_OUT='{}' bash "$SCRIPTS/agenthive-gate.sh" http://127.0.0.1:1/gate 1860 >/dev/null
check "gate: waits the given seconds, for the checks" yes "$(yes_if matches '--max-time 1860 ' "$(cat "$TMP/curl.args")")"
err="$(echo '{}' | PATH="$TMP/gatebin:$PATH" GATE_CURL_EXIT=7 bash "$SCRIPTS/agenthive-gate.sh" http://127.0.0.1:1/gate 2>&1 >/dev/null)"
check "gate: no answer blocks the call (exit 2)" 2 "$(echo '{}' | PATH="$TMP/gatebin:$PATH" GATE_CURL_EXIT=7 bash "$SCRIPTS/agenthive-gate.sh" http://127.0.0.1:1/gate >/dev/null 2>&1; echo $?)"
check "gate: no answer tells claude why" yes "$(yes_if matches 'gate of this work item is closed' "$err")"

# --- session_id_from_json (hook) ---
check "hook: compact JSON" "abc-123" "$(session_id_from_json '{"session_id":"abc-123","source":"startup"}')"
check "hook: pretty JSON" "ef09c211-b2ef" "$(session_id_from_json $'{\n  "session_id": "ef09c211-b2ef",\n  "cwd": "/w"\n}')"
check "hook: bad characters give nothing" "" "$(session_id_from_json '{"session_id":"a;rm -rf"}')"
check "hook: no field gives nothing" "" "$(session_id_from_json '{"cwd":"/w"}')"

# --- hook_main ---
out="$(echo '{"session_id":"s-1"}' | TMUX_PANE=%3 hook_main)"
check "hook: prints nothing" "" "$out"
check "hook: tags the pane" "$(printf '%s\n' set-option -p -t %3 @agenthive_previous '' ';' set-option -p -t %3 @agenthive_session s-1)" "$(cat "$TMP/tmux.args")"
rm -f "$TMP/tmux.args"
echo '{"session_id":"s-1"}' | TMUX_PANE='' hook_main
check "hook: outside tmux does nothing" no "$(yes_if test -e "$TMP/tmux.args")"

# --- next_previous (hook) ---
check "hook: the first session of a pane has no earlier ids" "" "$(next_previous "" "" s-1)"
check "hook: /clear adds the old id" "s-1" "$(next_previous "" s-1 s-2)"
check "hook: the same id again changes nothing" "s-1" "$(next_previous s-1 s-2 s-2)"
check "hook: /resume of an earlier id takes it out and adds the current one" "s-1 s-3" "$(next_previous "s-1 s-2" s-3 s-2)"
check "hook: an id is in the list once, at its newest place" "s-2 s-1" "$(next_previous "s-1 s-2" s-1 s-3)"
many="$(seq -f 'p%g' 1 24 | tr '\n' ' ')"
check "hook: the list keeps only the newest $PREVIOUS_MAX ids" "$(seq -f 'p%g' 6 25 | tr '\n' ' ' | sed 's/ $//')" "$(next_previous "$many" p25 x)"

# --- hook_main after /clear ---
# A fake tmux that answers display-message with $FAKE_PANE_STATE and keeps the other call's args.
mkdir -p "$TMP/hookbin"
printf '#!/usr/bin/env bash\nif [[ "$1" == display-message ]]; then echo "$FAKE_PANE_STATE"; exit 0; fi\nprintf "%%s\\n" "$@" > "%s/hook-tmux.args"\n' "$TMP" >"$TMP/hookbin/tmux"
chmod +x "$TMP/hookbin/tmux"
echo '{"session_id":"s-3"}' | PATH="$TMP/hookbin:$PATH" FAKE_PANE_STATE='s-2|s-1' TMUX_PANE=%3 hook_main
check "hook: /clear keeps the old id in @agenthive_previous and tags the new one" \
  "$(printf '%s\n' set-option -p -t %3 @agenthive_previous 's-1 s-2' ';' set-option -p -t %3 @agenthive_session s-3)" \
  "$(cat "$TMP/hook-tmux.args")"

# A temp HOME from here on: serve, start and stop write to ~/.agenthive.
export HOME="$TMP/home"
mkdir -p "$HOME/.agenthive" "$HOME/.local/bin"

# --- cmd_serve, with exec stubbed ---
serve_stubbed() {
  (
    exec() { env | grep -E '^(CLAUDE_PROFILES|HOSTNAME|PORT|INGEST_HOST|INGEST_URL|AGENTHIVE_TMUX_SOCKET|AGENTHIVE_CONTROL_TOKEN)=' | sort; echo "RUN $*"; }
    installed_node() { echo /opt/node24/bin/node; }
    cmd_serve "$@"
  )
}
out="$(serve_stubbed "$TMP/.claude-personal" 2>/dev/null)"
check "serve: binds 127.0.0.1" yes "$(yes_if grep -qx 'HOSTNAME=127.0.0.1' <<<"$out")"
check "serve: exports the dashboard port" yes "$(yes_if grep -qx "PORT=$PORT" <<<"$out")"
check "serve: ingest listens on loopback" yes "$(yes_if grep -qx 'INGEST_HOST=127.0.0.1' <<<"$out")"
check "serve: the dashboard calls ingest by IP" yes "$(yes_if grep -qx "INGEST_URL=http://127.0.0.1:$INGEST_PORT" <<<"$out")"
check "serve: passes the profiles" yes "$(yes_if grep -qx "CLAUDE_PROFILES=personal=$P" <<<"$out")"
check "serve: names the tmux server" yes "$(yes_if grep -qx 'AGENTHIVE_TMUX_SOCKET=agenthive' <<<"$out")"
check "serve: sets a random control token" yes "$(yes_if grep -qE '^AGENTHIVE_CONTROL_TOKEN=[0-9a-f]{32}$' <<<"$out")"
check "serve: runs bin/agenthive.js with the installed node" "RUN /opt/node24/bin/node $REPO_ROOT/bin/agenthive.js" "$(tail -1 <<<"$out")"
check "serve: writes the pid that exec keeps to serve.pid" "$$" "$(cat "$HOME/.agenthive/serve.pid")"
rm -f "$HOME/.agenthive/serve.pid"
serve_stubbed >/dev/null 2>&1
check "serve: no dirs exits 2" 2 $?

# --- alive / server_pid ---
# A fake dashboard: its command line holds bin/agenthive.js, as the real one does.
FAKE="$TMP/fake/bin/agenthive.js"
mkdir -p "$(dirname "$FAKE")"
cat >"$FAKE" <<'EOF'
trap 'kill $! 2>/dev/null; exit 0' TERM
sleep 30 &
wait
EOF
# start_fake: run the fake dashboard detached (init reaps it), write its pid to serve.pid.
start_fake() {
  (bash "$FAKE" >/dev/null 2>&1 & echo $! >"$HOME/.agenthive/serve.pid")
  for _ in {1..40}; do server_pid >/dev/null && return 0; sleep 0.05; done
}
check "alive: this shell" yes "$(yes_if alive $$)"
check "alive: no such pid" no "$(yes_if alive 999999999)"
server_pid >/dev/null
check "server_pid: no serve.pid fails" 1 $?
echo junk >"$HOME/.agenthive/serve.pid"
server_pid >/dev/null
check "server_pid: not a number fails" 1 $?
echo $$ >"$HOME/.agenthive/serve.pid"
server_pid >/dev/null
check "server_pid: the pid of another program fails" 1 $?

# --- cmd_status / cmd_stop ---
out="$(cmd_status)"
check "status: not running exits 1" "1 agenthive: not running" "$? $out"
start_fake
pid="$(<"$HOME/.agenthive/serve.pid")"
check "server_pid: the dashboard's pid" "$pid" "$(server_pid)"
check "status: running, port answers" "agenthive: running (pid $pid), http://127.0.0.1:$PORT" \
  "$(port_open() { return 0; }; cmd_status)"
check "status: running, port does not answer" "agenthive: running (pid $pid), port $PORT does not answer yet" \
  "$(port_open() { return 1; }; cmd_status)"
cmd_start "$TMP/.claude" >/dev/null 2>&1
check "start: already running exits 1" 1 $?
cmd_stop 2>/dev/null
check "stop: exits 0" 0 $?
check "stop: the dashboard is gone" no "$(yes_if alive "$pid")"
check "stop: removes serve.pid" no "$(yes_if test -e "$HOME/.agenthive/serve.pid")"
cmd_stop 2>/dev/null
check "stop: not running is not an error" 0 $?

# --- cmd_start, with launch_serve stubbed ---
# start_stubbed <dirs...>: cmd_start with a fake launch. The port answers once serve.pid exists.
start_stubbed() {
  (
    installed_node() { echo /opt/node24/bin/node; }
    port_open() { [[ -s "$HOME/.agenthive/serve.pid" ]]; }
    launch_serve() { start_fake; cat "$HOME/.agenthive/serve.pid"; }
    cmd_start "$@"
  )
}
cmd_start 2>/dev/null
check "start: no dirs exits 2" 2 $?
(port_open() { return 0; }; cmd_start "$TMP/.claude") 2>/dev/null
check "start: port used by another program exits 1" 1 $?
out="$(start_stubbed "$TMP/.claude" 2>&1)"
check "start: waits until the port answers" "0 agenthive: running (pid $(cat "$HOME/.agenthive/serve.pid")), http://127.0.0.1:$PORT" "$? $out"
cmd_stop 2>/dev/null
out="$(
  installed_node() { echo /opt/node24/bin/node; }
  port_open() { return 1; }
  launch_serve() { (echo "boom: EADDRINUSE" >"$1") & echo $!; }
  cmd_start "$TMP/.claude" 2>&1
)"
check "start: an early exit fails" 1 $?
check "start: an early exit shows the log" yes "$(yes_if grep -q 'boom: EADDRINUSE' <<<"$out")"

# --- launch_serve, with a fake CLI ---
mkdir -p "$TMP/fakecli"
printf '#!/usr/bin/env bash\necho "$* sid=$(ps -o sid= -p $$ | tr -d " ") pid=$$"\n' >"$TMP/fakecli/agenthive-cli.sh"
chmod +x "$TMP/fakecli/agenthive-cli.sh"
child="$(CLI_DIR="$TMP/fakecli" launch_serve "$TMP/launch.log" "$TMP/.claude")"
for _ in {1..40}; do [[ -s "$TMP/launch.log" ]] && break; sleep 0.05; done
check "launch_serve: runs serve with the dirs, output to the log" yes "$(yes_if grep -q "^serve $TMP/.claude " "$TMP/launch.log")"
check "launch_serve: prints the pid of serve" yes "$(yes_if grep -q " pid=$child\$" "$TMP/launch.log")"
check "launch_serve: serve has its own session" yes "$(yes_if grep -q "sid=$child " "$TMP/launch.log")"

# --- cmd_logs ---
rm -f "$HOME/.agenthive/serve.log"
cmd_logs 2>/dev/null
check "logs: no log exits 1" 1 $?
touch "$HOME/.agenthive/serve.log"
check "logs: follows serve.log" "RUN tail -n 50 -f $HOME/.agenthive/serve.log" "$(exec() { echo "RUN $*"; }; cmd_logs)"

# --- doctor ---
check "doctor_line: ok" "ok   thing" "$(doctor_line FAIL thing hint true)"
check "doctor_line: FAIL text" "FAIL thing: fix it" "$(doctor_line FAIL thing "fix it" false)"
doctor_line FAIL thing hint false >/dev/null
check "doctor_line: FAIL returns 1" 1 $?
doctor_line warn thing hint false >/dev/null
check "doctor_line: warn returns 0" 0 $?
check "port_free_or_ours: another program uses it" no "$(port_open() { return 0; }; yes_if port_free_or_ours 3030)"
check "port_free_or_ours: free" yes "$(port_open() { return 1; }; yes_if port_free_or_ours 3030)"
check "link_done: no link" no "$(yes_if link_done)"
ln -s "$SCRIPTS/agenthive-cli.sh" "$HOME/.local/bin/agenthive"
check "link_done: link to this clone" yes "$(yes_if link_done)"
check "local_bin_on_path: on PATH" yes "$(PATH="$HOME/.local/bin:/usr/bin" yes_if local_bin_on_path)"
check "local_bin_on_path: not on PATH" no "$(PATH=/usr/bin yes_if local_bin_on_path)"
(installed_node() { return 1; }; cmd_doctor) >/dev/null
check "doctor: a failed FAIL check exits 1" 1 $?

# --- cmd_claude ---
(cd "$TMP" && TMUX='' CLAUDE_CONFIG_DIR=/h/.claude-personal cmd_claude --resume abc >/dev/null 2>&1)
args="$(cat "$TMP/tmux.args")"
check "claude: new session on the agenthive server with its config" \
  "$(printf '%s\n' -L agenthive -f "$TMUX_CONF" new-session -s)" "$(head -6 <<<"$args")"
check "claude: starts in the current dir" "$(printf '%s\n' -c "$(cd "$TMP" && pwd)" --)" "$(sed -n '8,10p' <<<"$args")"
check "claude: runs the pane script" \
  "$(printf '%s\n' bash "$REPO_ROOT/scripts/agenthive-pane.sh")" "$(sed -n '11,12p' <<<"$args")"
check "claude: claude with the hook, then the user args" \
  "$(printf '%s\n' claude --settings "$(hook_settings)" --resume abc)" "$(sed -n '14,18p' <<<"$args")"
check "claude: env file removed after tmux returns" no "$(yes_if test -e "$(sed -n 13p <<<"$args")")"

exec() { echo "RUN $*"; }
out="$(TMUX=/tmp/tmux-1000/agenthive,1,0 cmd_claude -c)"
check "claude: inside an agenthive pane runs claude in place" "RUN claude --settings $(hook_settings) -c" "$out"
unset -f exec

# --- cmd_attach ---
printf '#!/usr/bin/env bash\nif [[ "$*" == *list-panes* ]]; then echo "claude-w-1a2b s-42 /w"; else printf "%%s\\n" "$@" > "%s/tmux.args"; fi\n' "$TMP" >"$TMP/bin/tmux"
check "attach: no arg lists sessions" "claude-w-1a2b s-42 /w" "$(cmd_attach)"
(cmd_attach s-42)
check "attach: by session id" "=claude-w-1a2b" "$(tail -1 "$TMP/tmux.args")"
(cmd_attach claude-other)
check "attach: by tmux name" "=claude-other" "$(tail -1 "$TMP/tmux.args")"

# --- cmd_kill ---
rm -f "$TMP/tmux.args"
cmd_kill 2>/dev/null
check "kill: no arg exits 2" 2 $?
cmd_kill s-42
check "kill: by session id" "$(printf '%s\n' -L agenthive kill-session -t =claude-w-1a2b)" "$(cat "$TMP/tmux.args")"
cmd_kill claude-other
check "kill: by tmux name" "=claude-other" "$(tail -1 "$TMP/tmux.args")"
rm -f "$TMP/tmux.args"
TMUX=/tmp/tmux-1000/agenthive,1,0 cmd_kill --all 2>/dev/null
check "kill --all: refuses inside an agenthive pane" 1 $?
check "kill --all: inside a pane sends nothing to tmux" no "$(yes_if test -e "$TMP/tmux.args")"
TMUX='' cmd_kill --all 2>/dev/null
check "kill --all: kills the agenthive tmux server" "$(printf '%s\n' -L agenthive kill-server)" "$(cat "$TMP/tmux.args")"

# --- cli_main / usage ---
cli_main nope 2>/dev/null
check "unknown command exits 2" 2 $?
check "usage: lists the last command" yes "$(yes_if grep -q '^  agenthive doctor$' <<<"$(usage 2>&1)")"

echo "---"
[[ $FAILS -eq 0 ]] && echo "all tests passed" || { echo "$FAILS failed"; exit 1; }
