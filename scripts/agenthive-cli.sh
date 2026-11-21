#!/usr/bin/env bash
# agenthive: the user-level command. scripts/install.sh links it into ~/.local/bin.
#
# Usage:
#   agenthive serve <claude-dir> [<claude-dir> ...]
#       Run the dashboard on this host at http://127.0.0.1:3030, with terminal
#       control. One profile per dir.
#   agenthive start <claude-dir> [<claude-dir> ...]
#       Run serve in the background. Log: ~/.agenthive/serve.log.
#   agenthive stop | status | logs
#       Stop the dashboard, show if it runs, follow its log.
#   agenthive claude [claude args ...]
#       Run claude in a tmux session that the dashboard can attach to.
#       e.g. alias claude-personal='CLAUDE_CONFIG_DIR=~/.claude-personal agenthive claude'
#   agenthive attach [<session-id> | <tmux-session>]
#       Attach this terminal to a running claude again. No argument: list them.
#   agenthive kill <session-id> | <tmux-session> | --all
#       End one claude, or all of them (not from inside an agenthive pane).
#   agenthive doctor
#       Check the tools, the build, the command link and the ports.
set -euo pipefail

# Resolve symlinks so the repo is found when run via ~/.local/bin/agenthive.
CLI_DIR="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")" && pwd)"
REPO_ROOT="$(dirname "$CLI_DIR")"
readonly REPO_ROOT
# Dashboard port.
readonly PORT=3030
# The tmux server of agenthive (tmux -L), apart from the user's own tmux.
readonly TMUX_SOCKET="agenthive"
readonly TMUX_CONF="$REPO_ROOT/scripts/tmux/agenthive.tmux.conf"
# Ingest port: the default of bin/agenthive.js.
readonly INGEST_PORT=8078
# scripts/install.sh writes the path of the node it built with into this file.
readonly NODE_FILE="$REPO_ROOT/.agenthive-node"
# Env vars that belong to the outer terminal. The tmux pane keeps its own.
readonly TERMINAL_VARS=(TMUX TMUX_PANE TERM TERM_PROGRAM TERM_PROGRAM_VERSION WEZTERM_PANE COLUMNS LINES)

# usage: print the command summary to stderr.
usage() {
  sed -n '2,20p' "$CLI_DIR/agenthive-cli.sh" | sed 's/^# \{0,1\}//' >&2
}

# installed_node
# WHAT: print the node binary that scripts/install.sh built with.
# WHY: native modules (better-sqlite3, node-pty) load only in the Node major
#      that built them. Another node on PATH fails with NODE_MODULE_VERSION.
installed_node() {
  if [[ ! -s "$NODE_FILE" ]]; then
    echo "agenthive: not built yet; run $REPO_ROOT/scripts/install.sh" >&2
    return 1
  fi
  local node
  node="$(<"$NODE_FILE")"
  if [[ ! -x "$node" ]]; then
    echo "agenthive: $node is gone; run $REPO_ROOT/scripts/install.sh again" >&2
    return 1
  fi
  echo "$node"
}

# resolve_projects_dir <dir>
# WHAT: print the absolute, symlink-free sessions dir for <dir>: a Claude config
#       dir (~/.claude-personal) gives its projects/ subdir; a projects dir is
#       used as is. Fail if the result is not a dir.
# WHY: ingest runs in another working dir, so the path must be absolute. A
#      missing dir fails here, so a typo does not give an empty dashboard
#      with no error.
resolve_projects_dir() {
  local dir="$1"
  [[ "$(basename "$dir")" == "projects" ]] || dir="$dir/projects"
  if [[ ! -d "$dir" ]]; then
    echo "error: not a directory: $dir" >&2
    return 1
  fi
  (cd "$dir" && pwd -P)
}

# profile_name <projects-dir>
# WHAT: name a profile after its config dir: ~/.claude-personal -> personal,
#       ~/.claude -> default, /data/work -> work. Characters other than
#       letters, digits, dot, dash and underscore become "-".
# WHY: the same rule as profileNameFromRoot() in ingest/config/tool-dirs.ts,
#      so the header shows the same names with agenthive serve and in dev. The
#      character rule keeps "," and "=" out of CLAUDE_PROFILES (name=dir,...).
profile_name() {
  local base
  base="$(basename "$(dirname "$1")")"
  base="${base#"${base%%[!.]*}"}"
  base="${base#claude-}"
  [[ -z "$base" || "$base" == "claude" ]] && base="default"
  echo "${base//[^A-Za-z0-9._-]/-}"
}

# profiles_env <claude-dir> [<claude-dir> ...]
# WHAT: print the CLAUDE_PROFILES value for the dirs: name=<config-dir>,...
# WHY: ingest adds projects/ to each dir. Two dirs with one name would mix
#      their sessions, so that fails.
profiles_env() {
  local dir projects name names=" " out=""
  for dir in "$@"; do
    projects="$(resolve_projects_dir "$dir")" || return
    name="$(profile_name "$projects")"
    if [[ "$names" == *" $name "* ]]; then
      echo "error: two dirs give the same profile name: $name" >&2
      return 1
    fi
    names+="$name "
    out+="${out:+,}$name=$(dirname "$projects")"
  done
  echo "$out"
}

# new_token: print 32 random hex characters.
new_token() {
  od -An -tx1 -N16 /dev/urandom | tr -d ' \n'
}

# cmd_serve <claude-dir> [<claude-dir> ...]
# WHAT: run ingest and the dashboard on this host, the dashboard on
#       127.0.0.1:$PORT, with terminal control on.
# WHY only 127.0.0.1: terminal control types into agents, so it must not
#     listen on the network. A new random token per start: ingest accepts
#     terminal requests only from the dashboard it started with.
cmd_serve() {
  if [[ $# -eq 0 ]]; then
    echo "usage: agenthive serve <claude-dir> [<claude-dir> ...]" >&2
    return 2
  fi
  local node profiles
  node="$(installed_node)" || return
  profiles="$(profiles_env "$@")" || return
  echo "agenthive: profiles $profiles" >&2
  echo "agenthive: http://127.0.0.1:$PORT" >&2
  # export, not a VAR=x prefix: PORT is readonly, and a token
  # in a command line would show in `ps`. Ingest listens on loopback too, and
  # the dashboard calls it by IP, so "localhost" resolving to ::1 cannot miss it.
  export CLAUDE_PROFILES="$profiles" HOSTNAME=127.0.0.1 PORT \
    INGEST_HOST=127.0.0.1 INGEST_URL="http://127.0.0.1:$INGEST_PORT" \
    AGENTHIVE_CONTROL_TOKEN="$(new_token)" AGENTHIVE_TMUX_SOCKET="$TMUX_SOCKET"
  # exec keeps this pid, so status and stop also find a foreground serve.
  mkdir -p "$(state_dir)"
  echo "$$" >"$(state_dir)/serve.pid"
  exec "$node" "$REPO_ROOT/bin/agenthive.js"
}

# state_dir: print the dir of serve.pid and serve.log. A function, so tests can set HOME.
state_dir() {
  echo "$HOME/.agenthive"
}

# server_pid
# WHAT: print the pid in serve.pid when that process is bin/agenthive.js.
#       Fail when the file is missing or the process is gone.
# WHY check the command line: after a crash or a reboot the pid can belong to
#     another process, and stop must never kill that one.
server_pid() {
  local file pid
  file="$(state_dir)/serve.pid"
  [[ -s "$file" ]] || return 1
  pid="$(<"$file")"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  ps -ww -p "$pid" -o args= 2>/dev/null | grep -q 'bin/agenthive\.js' || return 1
  echo "$pid"
}

# alive <pid>
# WHAT: true when the process runs. A zombie does not count.
# WHY: kill -0 succeeds on a zombie, so a crashed process that its parent has
#     not reaped yet would look alive.
alive() {
  local stat
  stat="$(ps -p "$1" -o stat= 2>/dev/null)" || return 1
  stat="${stat// /}"
  [[ -n "$stat" && "$stat" != Z* ]]
}

# port_open <port>: true when a program listens on 127.0.0.1:<port>.
# WHY bash /dev/tcp: it needs no curl or nc.
port_open() {
  (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null
}

# launch_serve <log> <claude-dir> [...]
# WHAT: start `agenthive serve` in the background, its output in <log>. Print its pid.
# WHY setsid: the dashboard gets its own session, so Ctrl+C or a closed
#     terminal does not stop it. nohup where there is no setsid (macOS).
launch_serve() {
  local log="$1"
  shift
  local -a detach=(nohup)
  command -v setsid >/dev/null && detach=(setsid)
  "${detach[@]}" "$CLI_DIR/agenthive-cli.sh" serve "$@" >"$log" 2>&1 </dev/null &
  echo "$!"
}

# cmd_start <claude-dir> [<claude-dir> ...]
# WHAT: run the dashboard in the background and wait up to 15 s until its
#       port answers. Fail when it already runs or exits early.
# WHY: serve holds its terminal, and it has no stop. The node and the dirs
#      are checked here first, so their errors show in this terminal and
#      not only in the log.
cmd_start() {
  if [[ $# -eq 0 ]]; then
    echo "usage: agenthive start <claude-dir> [<claude-dir> ...]" >&2
    return 2
  fi
  local pid child log i
  if pid="$(server_pid)"; then
    echo "agenthive: already running (pid $pid), http://127.0.0.1:$PORT" >&2
    return 1
  fi
  if port_open "$PORT"; then
    echo "agenthive: port $PORT is in use by another program" >&2
    return 1
  fi
  installed_node >/dev/null || return
  profiles_env "$@" >/dev/null || return
  mkdir -p "$(state_dir)"
  log="$(state_dir)/serve.log"
  child="$(launch_serve "$log" "$@")"
  for ((i = 0; i < 60; i++)); do
    if pid="$(server_pid)" && port_open "$PORT"; then
      echo "agenthive: running (pid $pid), http://127.0.0.1:$PORT" >&2
      return 0
    fi
    if ! alive "$child"; then
      echo "agenthive: the dashboard exited. Last lines of $log:" >&2
      tail -n 20 "$log" >&2
      return 1
    fi
    sleep 0.25
  done
  echo "agenthive: started (pid $child), but port $PORT does not answer yet; see agenthive logs" >&2
}

# cmd_stop
# WHAT: send SIGTERM to the dashboard and wait up to 10 s until it exits.
#       Not running is not an error.
# WHY SIGTERM: bin/agenthive.js then stops ingest and Next.js too. The claude
#     sessions run on the tmux server, so they keep running.
cmd_stop() {
  local pid i
  if ! pid="$(server_pid)"; then
    rm -f "$(state_dir)/serve.pid"
    echo "agenthive: not running" >&2
    return 0
  fi
  kill -TERM "$pid"
  for ((i = 0; i < 40; i++)); do
    if ! alive "$pid"; then
      rm -f "$(state_dir)/serve.pid"
      echo "agenthive: stopped (pid $pid)" >&2
      return 0
    fi
    sleep 0.25
  done
  echo "agenthive: pid $pid did not stop in 10 s" >&2
  return 1
}

# cmd_status: print if the dashboard runs, and if its port answers. Exit 1 when it does not run.
cmd_status() {
  local pid
  if ! pid="$(server_pid)"; then
    echo "agenthive: not running"
    return 1
  fi
  if port_open "$PORT"; then
    echo "agenthive: running (pid $pid), http://127.0.0.1:$PORT"
  else
    echo "agenthive: running (pid $pid), port $PORT does not answer yet"
  fi
}

# cmd_logs: follow the log of the background dashboard.
cmd_logs() {
  local log
  log="$(state_dir)/serve.log"
  if [[ ! -e "$log" ]]; then
    echo "agenthive: no log yet; agenthive start writes it" >&2
    return 1
  fi
  exec tail -n 50 -f "$log"
}

# session_name <dir>
# WHAT: print a tmux session name for a claude started in <dir>:
#       claude-<folder>-<4 hex>.
# WHY: readable in `agenthive attach`, unique when two claudes share a folder.
#      Only [A-Za-z0-9_-]: tmux changes "." and ":" in names.
session_name() {
  local base
  base="$(basename "$1")"
  base="${base//[^A-Za-z0-9_-]/-}"
  echo "claude-${base:-root}-$(od -An -tx1 -N2 /dev/urandom | tr -d ' \n')"
}

# hook_settings
# WHAT: print the --settings JSON that adds the agenthive SessionStart hook
#       for this one claude run.
# WHY --settings: its hooks merge with the user's own hooks, and no
#     settings.json of any profile changes.
hook_settings() {
  local cmd
  cmd="bash $(printf '%q' "$REPO_ROOT/scripts/agenthive-hook.sh")"
  cmd="${cmd//\\/\\\\}"
  cmd="${cmd//\"/\\\"}"
  printf '{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"%s"}]}]}}' "$cmd"
}

# in_agenthive_tmux: true when this shell runs in a pane of the agenthive tmux server.
in_agenthive_tmux() {
  [[ -n "${TMUX:-}" && "$(basename "${TMUX%%,*}")" == "$TMUX_SOCKET" ]]
}

# write_env_file
# WHAT: write the exported env of this shell, without the terminal's own vars,
#       to a new file that only this user can read. Print its path.
# WHY: a tmux pane takes its env from the tmux server, and the server started
#      once, from some other shell. The pane loads this file, so claude gets
#      the env of the shell that ran `agenthive claude`: CLAUDE_CONFIG_DIR
#      (the profile), PATH, API settings. TERM and the TMUX vars stay the pane's.
write_env_file() {
  local file
  file="$(mktemp "${TMPDIR:-/tmp}/agenthive-env.XXXXXX")"
  (unset "${TERMINAL_VARS[@]}"; export -p) >"$file"
  echo "$file"
}

# cmd_claude [claude args ...]
# WHAT: run claude in a new session of the agenthive tmux server, attached to
#       this terminal. Inside an agenthive pane already, run claude in place.
# WHY: the dashboard attaches to the same tmux session, so the browser and
#      this terminal show one claude process. `env -u TMUX` lets it start from
#      inside your own tmux too (agenthive has no prefix key, so they do not clash).
cmd_claude() {
  if ! command -v tmux >/dev/null; then
    echo "agenthive: tmux not found; install it (apt install tmux, brew install tmux)" >&2
    return 1
  fi
  local settings
  settings="$(hook_settings)"
  if in_agenthive_tmux; then
    exec claude --settings "$settings" "$@"
  fi
  local name env_file status=0
  name="$(session_name "$PWD")"
  env_file="$(write_env_file)"
  env -u TMUX tmux -L "$TMUX_SOCKET" -f "$TMUX_CONF" new-session -s "$name" -c "$PWD" -- \
    bash "$REPO_ROOT/scripts/agenthive-pane.sh" "$env_file" claude --settings "$settings" "$@" || status=$?
  # The pane deletes the file when it starts; this covers a pane that never started.
  rm -f "$env_file"
  return "$status"
}

# list_panes: print "<tmux-session> <session-id> <cwd>" per pane of the agenthive server.
list_panes() {
  env -u TMUX tmux -L "$TMUX_SOCKET" list-panes -a \
    -F '#{session_name} #{?@agenthive_session,#{@agenthive_session},-} #{pane_current_path}' 2>/dev/null
}

# cmd_attach [<session-id> | <tmux-session>]
# WHAT: attach this terminal to a running claude. No argument: list them.
# WHY: closing the terminal tab only detaches; claude keeps running. This is
#      how you get back to it in a terminal, from the id the dashboard shows.
cmd_attach() {
  if [[ $# -eq 0 ]]; then
    list_panes || echo "agenthive: no claude sessions" >&2
    return 0
  fi
  exec env -u TMUX tmux -L "$TMUX_SOCKET" attach-session -t "=$(session_target "$1")"
}

# session_target <session-id | tmux-session>
# WHAT: print the tmux session that runs the claude session id, or the
#       argument itself when no pane has that id.
# WHY: attach and kill take the id the dashboard shows or the tmux name.
session_target() {
  local target
  target="$(list_panes | awk -v id="$1" '$2 == id { print $1; exit }')"
  echo "${target:-$1}"
}

# cmd_kill <session-id | tmux-session | --all>
# WHAT: end one claude session, or with --all all of them (the agenthive tmux server).
# WHY refuse --all inside an agenthive pane: it would also end the claude
#     that you type in.
cmd_kill() {
  case "${1:-}" in
    "")
      echo "usage: agenthive kill <session-id> | <tmux-session> | --all" >&2
      return 2
      ;;
    --all)
      if in_agenthive_tmux; then
        echo "agenthive: this shell runs in an agenthive pane, so --all would end it too. Run it from another terminal." >&2
        return 1
      fi
      if env -u TMUX tmux -L "$TMUX_SOCKET" kill-server 2>/dev/null; then
        echo "agenthive: ended all claude sessions" >&2
      else
        echo "agenthive: no claude sessions" >&2
      fi
      ;;
    *)
      env -u TMUX tmux -L "$TMUX_SOCKET" kill-session -t "=$(session_target "$1")"
      ;;
  esac
}

# doctor_line <FAIL|warn> <label> <hint> <command ...>
# WHAT: run the command quietly. Print "ok <label>" when it succeeds, else
#       "<level> <label>: <hint>". Return 1 only for a failed FAIL check.
doctor_line() {
  local level="$1" label="$2" hint="$3"
  shift 3
  if "$@" >/dev/null 2>&1; then
    echo "ok   $label"
    return 0
  fi
  echo "$level $label: $hint"
  [[ "$level" != FAIL ]]
}

# build_done: true when the ingest and dashboard builds that serve runs exist.
build_done() {
  [[ -f "$REPO_ROOT/.next/standalone/server.js" && -f "$REPO_ROOT/ingest/dist/index.js" ]]
}

# link_done: true when ~/.local/bin/agenthive points at this clone.
link_done() {
  [[ "$(readlink -f "$HOME/.local/bin/agenthive")" == "$(readlink -f "$CLI_DIR/agenthive-cli.sh")" ]]
}

# local_bin_on_path: true when ~/.local/bin is on PATH.
local_bin_on_path() {
  [[ ":$PATH:" == *":$HOME/.local/bin:"* ]]
}

# port_free_or_ours <port>: true when the port is free or the running dashboard holds it.
port_free_or_ours() {
  server_pid >/dev/null || ! port_open "$1"
}

# cmd_doctor
# WHAT: check what start and the live terminal need, one line per check.
#       Exit 1 when a FAIL check fails; warn lines do not change the exit code.
# WHY: one place to see why start fails, instead of reading the log.
cmd_doctor() {
  local fails=0
  doctor_line FAIL "node of scripts/install.sh" "run scripts/install.sh" installed_node || fails=$((fails + 1))
  doctor_line FAIL "tmux" "install it (apt install tmux, brew install tmux)" command -v tmux || fails=$((fails + 1))
  doctor_line warn "claude on PATH" "agenthive claude needs it" command -v claude
  doctor_line FAIL "build output" "run scripts/install.sh" build_done || fails=$((fails + 1))
  doctor_line warn "link $HOME/.local/bin/agenthive" "run scripts/install.sh" link_done
  doctor_line warn "$HOME/.local/bin on PATH" "add it to PATH in ~/.bashrc" local_bin_on_path
  doctor_line FAIL "port $PORT" "another program uses it" port_free_or_ours "$PORT" || fails=$((fails + 1))
  doctor_line FAIL "port $INGEST_PORT" "another program uses it" port_free_or_ours "$INGEST_PORT" || fails=$((fails + 1))
  [[ $fails -eq 0 ]]
}

# cli_main <command> [args ...]: run one subcommand.
cli_main() {
  local cmd="${1:-}"
  [[ $# -gt 0 ]] && shift
  case "$cmd" in
    serve) cmd_serve "$@" ;;
    start) cmd_start "$@" ;;
    stop) cmd_stop ;;
    status) cmd_status ;;
    logs) cmd_logs ;;
    claude) cmd_claude "$@" ;;
    attach) cmd_attach "$@" ;;
    kill) cmd_kill "$@" ;;
    doctor) cmd_doctor ;;
    *) usage; return 2 ;;
  esac
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  cli_main "$@"
fi
