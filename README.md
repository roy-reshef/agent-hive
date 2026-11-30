# AgentHive

AgentHive helps one user run many agents and tasks at the same time. It shows all of them in one place and gives you the tools to act on them, so you remember less, check less and switch less.

Today it is a local dashboard for Claude Code sessions: live view, replay, cost and terminal control.

## How it works

```text
~/.claude*/projects/**/*.jsonl          Claude Code writes one file per session
        |
        v  file watcher + parser
ingest (Hono, on 127.0.0.1) --> SQLite index (~/.agenthive/ingest.db)
        ^
        |  BFF routes (app/api/...)
dashboard (Next.js, 127.0.0.1:3030) <--> browser
        |
        v  agenthive serve only
tmux -L agenthive --> the claude sessions you started with `agenthive claude`
```

- The index keeps the last 30 days of sessions (`INGEST_RETENTION_DAYS`).
- New and changed session files show in the browser at once (server-sent events).
- ingest logs when each live agent works or waits for you, and when you look at a session page, for the coming metrics page. A re-index keeps this log.
- Cost is an estimate from a built-in price table (`ingest/pricing/model-pricing.ts`). Claude Code does not record cost in its session files.

## Features

### Pages

| Page | What it shows |
| --- | --- |
| Missions (home page) | One card for each mission: a session you named with `/rename`, and each session that runs in an agenthive pane, named or not, from the profile picked in the header (all profiles when none is picked). A session you did not name shows the name it has in the left nav: Claude's title, or its folder. Outside a pane it shows only while it needs you, or when you pinned it. Sessions with the same name in one profile are one mission; the card shows the newest, and an older one that runs in a pane has a card of its own with no facts. A claude with no prompt yet shows in every profile. Each card shows what it does now (a question, a permission prompt or a finished turn you did not see shows in red; a wait of 5 min or more in the warning color), claude's latest recap, your last prompt, the agent's last reply, and the prompts and files changed since you last looked at its session page. A card shows one line of each; with the pointer on it, it opens over the cards below with all the text, the times and the changed files. The missions that need you come first, two cards in a row, left to right, over the full page width. Above the cards, a timeline (2 h, 8 h or 24 h) has one lane for each mission with work in that time: a dot for your prompt, a diamond for a cron, a /loop wake-up or a background job's end notice, a bar for the agent's work after it, and a thin bar for each background job (bash, monitor, background agent). Hover a bar for its time and text. After 15 min with no use of the app (no key, click or pointer move), it opens this page by itself. A mission leaves the page after 7 days with no activity, unless it still runs in agenthive tmux. A click on a card or a lane opens its terminal, or its session page when it does not run in agenthive tmux. When the agent of a card shows a permission prompt or a question in agenthive tmux, the card holds that dialog: a button for each option, and a field for your own answer (the reason for "No", or "Type something."). AgentHive types it into the pane only while the pane still shows the same dialog. |
| Hive | The live agents as voxel bees over a honeycomb, one color per profile. A bee holds the tool it uses, flies out of the hive to a flower for each MCP server on the meadow beside it, wears a crown for a loaded skill and shows a "!" when it needs you. A bee that waits is dimmed. Subagents fly out as small bees, the honey in each cell is the context fill, and the sky follows your 5-hour plan usage. |
| Sessions | All sessions, with search, a period, recent or live sessions only, grouping by project and sorting by column. |
| Session replay | Every turn of one session: tool calls (input and output), thinking blocks, subagent links, injected context, system events and the tokens of each turn. |
| Profile colors | With 2 or more profiles, each profile has one color: the dot in the profile filter, the tile around its agent and shell icons in the left nav (the icons turn black on it), the top row of its session and shell pages, and its Hive bees. |
| Settings | One section per topic. Notifications is the first. The settings stay in this browser and apply at once. |

### On every page

| Part | What it holds |
| --- | --- |
| Header | The plan usage, the indexing status while ingest syncs, the profile filter (with 2 or more profiles, a color dot on each profile) and a clock. |
| Left nav | Missions, Hive and Sessions. The Missions item has a dot when an agent needs you. Below them, one icon for each claude in agenthive tmux, with its state as the ring: a click opens its terminal, a right-click opens the End session menu. Under those, one square icon for each shell from the "+": a click opens it, a right-click opens the Close shell menu. The "+" starts a new claude or a plain shell, in the folder and profile you pick. At the bottom: the bottom panel switch (while the panel is closed, a badge counts the agents that wait for your answer), Settings and Help. |
| Bottom panel | Five tabs. Token usage: cost and token totals, and tokens per hour or day. Models & projects: the top models and projects by tokens or cost. Metrics: how long agents waited for you, for the profile and a period (Today, 7D, 30D). Turn done to seen is the median time from a finished turn to your first look at its session page; Waited for your answer is the median time from a question or a permission prompt to your answer; both name the late ones (5 min or more). Most not seen at once and Most agents live at once are the highest numbers at one moment of the period. With 7D and 30D, a click on a number shows its bar for each day. A wait counts on the day it starts; a restart of AgentHive does not split it, and the time AgentHive was off counts too. Days before the log started have no bar; a muted session counts like any other. Chat: the hive log, and while agents wait for your answer, "Waiting for you" cards at its left with each dialog (up to 3 side by side, more in rows below), to answer it from any page (as on a Missions card). Jobs: the background jobs, crons and `/loop` wake-ups of the live sessions, with when each cron and `/loop` last ran and runs next, each with Cancel. You can resize the panel. |
| Tab title | The count of agents that need you, for example "(2) AgentHive". |

### Desktop notifications

- A browser notification shows when an agent asks a question or waits for your approval of a tool. You can also get one when an agent finishes its turn.
- No notification shows for the agent whose page you look at, or when you answer within the wait time (15 s by default).
- A click opens the agent's terminal.
- They work only while a dashboard tab is open. They are off by default: turn them on in Settings, and the browser asks for permission.
- The Notify switch of a session page (next to End) turns off every signal of that session: no notification, no red ring, no dot, no count. Its icon shows a gray stop sign. The switch is on by default and stays in this browser.

### Live terminal

- The session page has a Replay | Terminal switch. Terminal shows the live terminal of a claude that you started with `agenthive claude`.
- It is the same process as your terminal tab: you can type in either one and continue from the same point.
- For a session without a terminal, a short reason shows next to Terminal. Click Terminal to continue it: Resume or Start new when the conversation can resume, else a new claude in its folder. Both use the session's own profile and folder.
- The "+" in the left nav can also open a plain shell, apart from any session. It runs in agenthive tmux with the profile's `CLAUDE_CONFIG_DIR`, so a claude that you start in it uses that profile. It keeps running when you leave its page. Close on its page, Close shell on its icon, or `exit` in it ends it, and the programs that run in it. `agenthive attach term-<folder>-<hex>` opens it in a terminal tab.
- With `pnpm dev`, terminal control is off and Terminal is grayed out.

## Install

You install AgentHive from a clone of this repo.

### Prerequisites

| Tool | Why | Required | How to install |
| --- | --- | --- | --- |
| Node.js 24 (`.nvmrc`) | Builds and runs the app. The native modules load only in the Node major that built them. | Yes | `nvm install 24` |
| corepack | Runs the pnpm version that `package.json` sets. | Yes | Comes with Node 24 |
| tmux | `agenthive claude` and the live terminal. | Yes | Debian/Ubuntu: `sudo apt install tmux`; macOS: `brew install tmux` |
| python3, make, g++ | Compile `node-pty`, which has no Linux prebuild. | Linux only | Debian/Ubuntu: `sudo apt install python3 make g++`; Fedora: `sudo dnf install python3 make gcc-c++` |
| Claude Code (`claude`) | `agenthive claude` starts it. | No (warning) | Install Claude Code |
| git | Clone, and `make update`. | No (warning) | Your package manager |

The first install needs network access: corepack downloads pnpm, and pnpm downloads the packages.

### Steps

```bash
git clone https://github.com/roy-reshef/agent-hive.git
cd agent-hive
scripts/install.sh              # or: make install
agenthive doctor                # check node, tmux, claude, the build, the link and the ports
```

The installer:

1. Checks the prerequisites and prints one line for each: `ok`, `FAIL` (required, missing) or `warn` (optional, missing), with how to install a missing item. On a `FAIL` it stops before the build.
2. Finds Node 24: the `node` on PATH when it is Node 24, else the newest Node 24 under nvm.
3. Installs the packages (`pnpm install --frozen-lockfile`) and builds ingest and the dashboard.
4. Links `~/.local/bin/agenthive` to `scripts/agenthive-cli.sh`. When `~/.local/bin` is not on PATH, it prints the line to add to `~/.bashrc`.

It changes only the clone and that one link. It does not need root, edit shell rc files or install system packages.

### Update and uninstall

```bash
git pull && scripts/install.sh  # update; or: make update (it also restarts a running dashboard)
scripts/install.sh --uninstall  # remove the link; or: make uninstall (it also stops the dashboard)
```

Uninstall keeps the index (`~/.agenthive/ingest.db`) and the build. To remove all, also delete `~/.agenthive` and the clone.

## Run

[Install](#install) first. The dashboard runs on <http://127.0.0.1:3030>. Each Claude config dir is one profile, named from the dir (`~/.claude-personal` is `personal`, `~/.claude` is `default`).

```bash
agenthive serve ~/.claude-personal ~/.claude   # in the foreground; or: agenthive start ... (background)
agenthive claude                               # claude in agenthive tmux, with the same args as claude
alias claude-personal='CLAUDE_CONFIG_DIR=~/.claude-personal agenthive claude'
```

- `agenthive claude` runs claude on its own tmux server (`tmux -L agenthive`). Your own tmux and `~/.tmux.conf` stay as they are. There is no prefix key, so every key goes to claude.
- Close the terminal tab to leave: claude keeps running. `agenthive attach` lists the running ones; `agenthive attach <session-id>` brings one back.
- In the browser terminal, Shift+Enter or Ctrl+J adds a line. Shift+drag selects text and Ctrl+Shift+C copies it; Ctrl+C stays the interrupt. Keys that the browser keeps (Ctrl+W, Ctrl+T, F11) do not reach claude.
- Sessions that you started with plain `claude`, subagents and IDE sessions are read-only.

| Command | What it does |
| --- | --- |
| `agenthive start <dir>...`, `stop`, `status`, `logs` | Run the dashboard in the background. Log: `~/.agenthive/serve.log`. |
| `agenthive kill <session-id>`, `agenthive kill --all` | End one claude, or the agenthive tmux server. |
| `agenthive doctor` | Check node, tmux, claude, the build, the link and the ports. |

### Make targets

`make` lists all targets. The Makefile only calls `scripts/` and pnpm, so each target has an `agenthive` command or a pnpm script with the same result.

| Target | What it does |
| --- | --- |
| `make install`, `make update`, `make uninstall` | Install, update (`git pull` first, then restart a running dashboard) or remove the link. |
| `make reinstall` | Stop the dashboard, install, and start it again: run it after a code change. |
| `make start`, `make stop`, `make restart`, `make status`, `make logs` | The dashboard in the background. |
| `make serve` | The dashboard in the foreground. |
| `make sessions` | List the claude sessions in agenthive tmux. |
| `make kill-session ID=<id>`, `make kill-sessions CONFIRM=yes` | End one claude, or all of them. |
| `make doctor` | Check the install. |
| `make check` | Lint, typecheck and all tests. |
| `make db-reset CONFIRM=yes` | Delete the index. The next start indexes the last 30 days again. |

`DIRS` sets the profiles, for example `make start DIRS=~/.claude`. The default is `~/.claude-personal ~/.claude`. `restart`, `reinstall` and `update` also use `DIRS`, not the dirs of the last start.

## Development

Use pnpm through corepack, not npm or yarn. Node.js 24 is the pinned version (`.nvmrc`).

```bash
corepack pnpm install
corepack pnpm dev                    # ingest on :8077 + Next.js on :3029, both on 127.0.0.1; open http://127.0.0.1:3029
corepack pnpm typecheck              # frontend
corepack pnpm typecheck:ingest       # ingest service
corepack pnpm test:run               # vitest, one pass
corepack pnpm lint
bash scripts/test_agenthive_cli.sh   # agenthive command, hook and pane script tests
bash scripts/test_install.sh         # installer tests
bash scripts/test_makefile.sh        # Makefile tests
```

### Fixtures from real sessions

`tests/fixtures/real-shape/claude/` holds short lines from real Claude Code session files, so that the parser tests use the real record shape. These files go into git, so remove all private data first.

Do not commit:

- A full session file, also when you redact it.
- Real prompts, messages or tool output.
- Real paths, file names, branch names, keys, tokens or other secrets.

Redact these fields:

| Field | Value to use |
| --- | --- |
| `uuid`, `parentUuid` | A label such as `"rs-tool-use-01"`; keep the parent and child links correct |
| `message.content` (text), `tool_use.input` values | `"[REDACTED]"` or a short made-up label |
| `tool_result.content` | `"[REDACTED output]"` |
| `cwd`, `gitBranch` | `/redacted/path`, `redacted-branch`, or remove them |
| `session.id`, `tool_use_id` | Made-up ids such as `"rs-session-01"`, `"toolu_rs01"` |
| `timestamp` | A made-up ISO time |

Keep these fields with the correct type, because the parser needs them: `type`, `uuid`, `parentUuid`, `tool_use_id`, `timestamp`, `isCompactSummary` and `compact.truncatedUuids`.

To add a fixture: copy the fewest lines that show the behavior, redact them, save them as a new `.jsonl` file in that folder, and add a test in `tests/fixtures/parser-regression/real-shape.test.ts`.

## Privacy

AgentHive runs only on your machine. No data leaves it.

- The session files go into a local SQLite index.
- The dashboard shows the recorded tool calls. It never runs them again.
- The live terminal types into the claude sessions that you started with `agenthive claude`. Only the dashboard's own page can do that: ingest needs a token that `agenthive serve` makes at each start, and both services listen on 127.0.0.1 only.
