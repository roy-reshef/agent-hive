#!/usr/bin/env bash
# Unit tests for install.sh. Run: bash scripts/test_install.sh
# WHY fake node binaries and a temp HOME: the tests check which node the
# installer picks and what it does to ~/.local/bin, without a build and
# without touching the real home dir.
set -uo pipefail

# shellcheck source=install.sh
source "$(dirname "$0")/install.sh"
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

# fake_node <path> <version>: a script that answers like node -p for the major.
fake_node() {
  mkdir -p "$(dirname "$1")"
  printf '#!/usr/bin/env bash\necho %s\n' "${2%%.*}" >"$1"
  chmod +x "$1"
}

# --- find_node ---
fake_node "$TMP/path/node" 22
fake_node "$TMP/nvm/versions/node/v$NODE_MAJOR.1.0/bin/node" "$NODE_MAJOR"
fake_node "$TMP/nvm/versions/node/v$NODE_MAJOR.10.2/bin/node" "$NODE_MAJOR"
check "PATH node of another major: newest nvm install wins" \
  "$TMP/nvm/versions/node/v$NODE_MAJOR.10.2/bin/node" "$(PATH="$TMP/path:$PATH" NVM_DIR="$TMP/nvm" find_node)"
fake_node "$TMP/path24/node" "$NODE_MAJOR"
check "PATH node of the pinned major is used" "$TMP/path24/node" "$(PATH="$TMP/path24:$PATH" NVM_DIR="$TMP/nvm" find_node)"
(PATH="$TMP/path:/usr/bin:/bin" NVM_DIR="$TMP/none" find_node >/dev/null 2>&1)
check "no matching node fails" 1 $?

# --- link_command / uninstall ---
export HOME="$TMP/home"
link_command
check "link points at the CLI" "$TARGET" "$(readlink "$TMP/home/.local/bin/agenthive")"
ln -sfn /old/scripts/agenthive.sh "$TMP/home/.local/bin/agenthive"
link_command
check "an old link is replaced" "$TARGET" "$(readlink "$TMP/home/.local/bin/agenthive")"
rm "$TMP/home/.local/bin/agenthive"
echo "my own script" >"$TMP/home/.local/bin/agenthive"
link_command 2>/dev/null
check "a real file is never replaced" 1 $?
check "the real file is kept" "my own script" "$(cat "$TMP/home/.local/bin/agenthive")"
uninstall 2>/dev/null
check "uninstall keeps a file that is not our link" "my own script" "$(cat "$TMP/home/.local/bin/agenthive")"
rm "$TMP/home/.local/bin/agenthive"
link_command
uninstall >/dev/null
check "uninstall removes our link" no "$([[ -e "$TMP/home/.local/bin/agenthive" || -L "$TMP/home/.local/bin/agenthive" ]] && echo yes || echo no)"

# --- path_hint ---
check "no hint when ~/.local/bin is on PATH" "" "$(PATH="$HOME/.local/bin:/usr/bin" path_hint)"
check "hint when it is missing" yes "$([[ "$(PATH=/usr/bin path_hint)" == note:* ]] && echo yes || echo no)"

# --- check_prereqs ---
# tool_dir <dir> <tool>...: a PATH dir with bash, dirname and sort (the
# installer's own needs) plus stub tools that only exit 0.
tool_dir() {
  local dir="$1" tool
  shift
  mkdir -p "$dir"
  for tool in bash dirname sort; do ln -sf "$(command -v "$tool")" "$dir/$tool"; done
  for tool in "$@"; do
    printf '#!/usr/bin/env bash\nexit 0\n' >"$dir/$tool"
    chmod +x "$dir/$tool"
  done
}

# prereqs <os> <path-dir>: run check_prereqs on a fake OS with only <path-dir>
# on PATH. Print its output, then "exit=<code>".
prereqs() {
  (
    fake_os="$1"
    os_name() { echo "$fake_os"; }
    PATH="$2" NVM_DIR="$TMP/none" check_prereqs 2>&1
    echo "exit=$?"
  )
}

ALL_TOOLS=(corepack tmux python3 make g++ claude git)
tool_dir "$TMP/all" "${ALL_TOOLS[@]}"
fake_node "$TMP/all/node" "$NODE_MAJOR"
out="$(prereqs Linux "$TMP/all")"
check "all tools present passes" exit=0 "$(tail -1 <<<"$out")"
check "all tools present: no FAIL or warn line" 0 "$(grep -cE '^(FAIL|warn) ' <<<"$out")"
check "Linux checks the build tools" 1 "$(grep -c '^ok   build tools (python3 make g++)$' <<<"$out")"

tool_dir "$TMP/no-tmux-gxx" corepack python3 make claude git
fake_node "$TMP/no-tmux-gxx/node" "$NODE_MAJOR"
out="$(prereqs Linux "$TMP/no-tmux-gxx")"
check "missing tmux and g++ fails" exit=1 "$(tail -1 <<<"$out")"
check "lists missing tmux" 1 "$(grep -c '^FAIL tmux: ' <<<"$out")"
check "lists missing g++, not only the first missing item" 1 "$(grep -c '^FAIL build tools (python3 make g++): missing: g++\.' <<<"$out")"

tool_dir "$TMP/mac" corepack tmux claude git
fake_node "$TMP/mac/node" "$NODE_MAJOR"
check "macOS needs no build tools (prebuilds)" exit=0 "$(prereqs Darwin "$TMP/mac" | tail -1)"

tool_dir "$TMP/no-optional" corepack tmux python3 make g++
fake_node "$TMP/no-optional/node" "$NODE_MAJOR"
out="$(prereqs Linux "$TMP/no-optional")"
check "missing claude and git only warns" exit=0 "$(tail -1 <<<"$out")"
check "warns for claude and git" 2 "$(grep -cE '^warn (claude|git): ' <<<"$out")"

tool_dir "$TMP/no-node" "${ALL_TOOLS[@]}"
out="$(prereqs Linux "$TMP/no-node")"
check "missing node fails" exit=1 "$(tail -1 <<<"$out")"
check "missing node names the version and the fix" 1 "$(grep -c "^FAIL node $NODE_MAJOR: .*nvm install $NODE_MAJOR" <<<"$out")"
check "no corepack line without node" 0 "$(grep -c 'corepack' <<<"$out")"

tool_dir "$TMP/old-node" "${ALL_TOOLS[@]}"
fake_node "$TMP/old-node/node" 22
check "node of another major fails" exit=1 "$(prereqs Linux "$TMP/old-node" | tail -1)"

tool_dir "$TMP/no-corepack" tmux python3 make g++ claude git
fake_node "$TMP/no-corepack/node" "$NODE_MAJOR"
out="$(prereqs Linux "$TMP/no-corepack")"
check "missing corepack fails" exit=1 "$(tail -1 <<<"$out")"
check "lists missing corepack" 1 "$(grep -c '^FAIL corepack: ' <<<"$out")"

check "missing_commands prints only the missing ones" "nope-a nope-b" "$(missing_commands bash nope-a nope-b)"

# --- clear_dev_types ---
mkdir -p "$TMP/repo/.next/dev/types" "$TMP/repo/.next/dev/cache"
touch "$TMP/repo/.next/dev/types/validator.ts" "$TMP/repo/.next/dev/cache/keep"
clear_dev_types "$TMP/repo"
check "the dev route types are deleted" no "$([[ -e "$TMP/repo/.next/dev/types" ]] && echo yes || echo no)"
check "the rest of .next/dev is kept" yes "$([[ -e "$TMP/repo/.next/dev/cache/keep" ]] && echo yes || echo no)"
clear_dev_types "$TMP/no-repo"
check "a clone with no .next is not an error" 0 $?

# --- install_main ---
install_main --bogus 2>/dev/null
check "unknown option exits 2" 2 $?

echo "---"
[[ $FAILS -eq 0 ]] && echo "all tests passed" || { echo "$FAILS failed"; exit 1; }
