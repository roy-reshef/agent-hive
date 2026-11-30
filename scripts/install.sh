#!/usr/bin/env bash
# install.sh: build AgentHive from this clone and link the `agenthive` command
# into ~/.local/bin (user level, no root).
#
# Usage: scripts/install.sh               install, or update after `git pull`
#        scripts/install.sh --uninstall   remove the ~/.local/bin/agenthive link
#
# It changes files only in this clone and the one link. It never edits shell
# rc files and never installs system packages: it tells you what is missing.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/.." && pwd)"
readonly REPO_ROOT
readonly TARGET="$REPO_ROOT/scripts/agenthive-cli.sh"
readonly NODE_FILE="$REPO_ROOT/.agenthive-node"
NODE_MAJOR="$(tr -dc '0-9' <"$REPO_ROOT/.nvmrc")"
readonly NODE_MAJOR

# link_path: print the path of the command link. A function, so tests can set HOME.
link_path() {
  echo "$HOME/.local/bin/agenthive"
}

# node_major <node>: print the major version of a node binary, or nothing.
node_major() {
  "$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || true
}

# find_node
# WHAT: print a node binary with the major version of .nvmrc: the node on
#       PATH when it matches, else the newest matching nvm install.
# WHY: native modules must be built and run by the same Node major.
find_node() {
  local candidate
  candidate="$(command -v node || true)"
  if [[ -n "$candidate" && "$(node_major "$candidate")" == "$NODE_MAJOR" ]]; then
    echo "$candidate"
    return 0
  fi
  while IFS= read -r candidate; do
    if [[ -x "$candidate" && "$(node_major "$candidate")" == "$NODE_MAJOR" ]]; then
      echo "$candidate"
      return 0
    fi
  done < <(printf '%s\n' "${NVM_DIR:-$HOME/.nvm}"/versions/node/v"$NODE_MAJOR".*/bin/node | sort -V -r)
  echo "error: Node $NODE_MAJOR not found. Install it, for example: nvm install $NODE_MAJOR" >&2
  return 1
}

# os_name: print the kernel name (Linux, Darwin). A function, so tests can fake it.
os_name() {
  uname -s
}

# missing_commands <command>...: print the commands that are not on PATH, space-separated.
missing_commands() {
  local cmd out=""
  for cmd in "$@"; do
    command -v "$cmd" >/dev/null || out+="${out:+ }$cmd"
  done
  echo "$out"
}

# has_corepack <node>: true when corepack is on PATH with the dir of <node>
# first, the same PATH that build() uses.
has_corepack() {
  PATH="$(dirname "$1"):$PATH" command -v corepack >/dev/null
}

# prereq_line <FAIL|warn> <label> <hint> <command ...>
# WHAT: run the command quietly. Print "ok   <label>" when it succeeds, else
#       "<level> <label>: <hint>". Return 1 only for a failed FAIL item.
prereq_line() {
  local level="$1" label="$2" hint="$3"
  shift 3
  if "$@" >/dev/null 2>&1; then
    echo "ok   $label"
    return 0
  fi
  echo "$level $label: $hint"
  [[ "$level" != FAIL ]]
}

# check_prereqs
# WHAT: check every tool that the build and `agenthive claude` need, one line
#       per item. A missing item shows how to install it. Return 1 when a FAIL
#       item is missing; warn items do not change the result.
# WHY: the user sees all missing items at once, before a build of some
#      minutes. Without this check the build fails late, one tool at a time.
#      Linux needs a C/C++ toolchain: node-pty has no Linux prebuild, so the
#      install compiles it with node-gyp.
check_prereqs() {
  local node toolchain failed=0
  node="$(find_node 2>/dev/null)" || node=""
  prereq_line FAIL "node $NODE_MAJOR" \
    "not found (node on PATH: $(node -v 2>/dev/null || echo none)). Install it, for example: nvm install $NODE_MAJOR" \
    test -n "$node" || failed=1
  if [[ -n "$node" ]]; then
    prereq_line FAIL corepack "not found next to $node. It ships with Node $NODE_MAJOR; or: npm install -g corepack" \
      has_corepack "$node" || failed=1
  fi
  prereq_line FAIL tmux "not found. Debian/Ubuntu: sudo apt install tmux; macOS: brew install tmux" \
    command -v tmux || failed=1
  if [[ "$(os_name)" == Linux ]]; then
    toolchain="$(missing_commands python3 make g++)"
    prereq_line FAIL "build tools (python3 make g++)" \
      "missing: $toolchain. Debian/Ubuntu: sudo apt install python3 make g++; Fedora: sudo dnf install python3 make gcc-c++" \
      test -z "$toolchain" || failed=1
  fi
  prereq_line warn claude "not on PATH. Install Claude Code: agenthive claude needs it" command -v claude
  prereq_line warn git "not on PATH. make update needs it (git pull)" command -v git
  if ((failed)); then
    echo "install: install the FAIL items above, then run scripts/install.sh again" >&2
    return 1
  fi
}

# clear_dev_types <repo>
# WHAT: delete <repo>/.next/dev/types, the route types that `pnpm dev` wrote.
# WHY: `next build` type-checks that folder too (tsconfig includes it). After a
#      route is deleted, its old types there point at a missing file and the
#      build fails. `pnpm dev` writes the folder again when it starts.
clear_dev_types() {
  rm -rf "$1/.next/dev/types"
}

# build <node>
# WHAT: install the deps and build ingest and the dashboard with <node>, then
#       put the static files where the standalone server reads them.
# WHY: `agenthive serve` runs the production build, which starts fast. The
#      standalone server serves .next/static and public only from inside
#      .next/standalone. A
#      node_modules built by another Node is rebuilt, or ingest fails to load
#      better-sqlite3 and node-pty.
build() {
  (
    cd "$REPO_ROOT"
    export PATH="$(dirname "$1"):$PATH" COREPACK_ENABLE_DOWNLOAD_PROMPT=0
    corepack pnpm install --frozen-lockfile
    node -e "require('better-sqlite3')(':memory:').close(); require('node-pty')" 2>/dev/null ||
      corepack pnpm rebuild better-sqlite3 node-pty
    clear_dev_types "$REPO_ROOT"
    # WHY not `build:all`: it calls a bare `pnpm`, which is not on PATH when
    # corepack has no pnpm shim (e.g. after nvm installs a new Node).
    corepack pnpm build
    corepack pnpm build:ingest
    rm -rf .next/standalone/.next/static .next/standalone/public
    cp -r .next/static .next/standalone/.next/static
    cp -r public .next/standalone/public
  )
}

# link_command
# WHAT: point the command link at scripts/agenthive-cli.sh.
# WHY a symlink: the command follows this clone. It replaces only a link (such
#     as an old link), never a real file.
link_command() {
  local link
  link="$(link_path)"
  mkdir -p "$(dirname "$link")"
  if [[ -e "$link" && ! -L "$link" ]]; then
    echo "error: $link exists and is not a link; move it away first" >&2
    return 1
  fi
  ln -sfn "$TARGET" "$link"
}

# path_hint: print how to add ~/.local/bin to PATH when PATH does not have it.
path_hint() {
  local dir
  dir="$(dirname "$(link_path)")"
  case ":$PATH:" in
    *":$dir:"*) ;;
    *) echo "note: $dir is not on PATH. Add to ~/.bashrc: export PATH=\"\$HOME/.local/bin:\$PATH\"" ;;
  esac
}

# uninstall: remove the command link, only when it points at this clone.
uninstall() {
  local link
  link="$(link_path)"
  if [[ -L "$link" && "$(readlink -f "$link")" == "$(readlink -f "$TARGET")" ]]; then
    rm "$link"
    echo "removed $link"
  else
    echo "nothing to remove: $link is not a link to this clone" >&2
  fi
}

# install_main [--uninstall]
install_main() {
  case "${1:-}" in
    --uninstall) uninstall; return 0 ;;
    "") ;;
    *) echo "usage: scripts/install.sh [--uninstall]" >&2; return 2 ;;
  esac
  echo "install: checking prerequisites"
  check_prereqs || return 1
  local node
  node="$(find_node)"
  echo "install: building with $node ($("$node" -v))"
  build "$node"
  echo "$node" >"$NODE_FILE"
  link_command
  echo "install: $(link_path) -> $TARGET"
  path_hint
  cat <<EOF

Done. Next:
  agenthive serve ~/.claude          # dashboard on http://127.0.0.1:3030
  agenthive claude                   # claude in tmux; the dashboard can attach
Run scripts/install.sh again after git pull.
EOF
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  install_main "$@"
fi
