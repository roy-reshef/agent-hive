# AgentHive

[![CI](https://github.com/roy-reshef/agent-hive/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/roy-reshef/agent-hive/actions/workflows/ci.yml)
[![License: AGPL-3.0-only](https://img.shields.io/badge/license-AGPL--3.0--only-blue)](LICENSE)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/roy-reshef/agent-hive/badge)](https://scorecard.dev/viewer/?uri=github.com/roy-reshef/agent-hive)

**Run many Claude Code agents at the same time, and see in one place which one needs you.**

AgentHive is a local dashboard for [Claude Code](https://docs.anthropic.com/en/docs/claude-code). It reads the session files that Claude Code writes, shows every live agent, and lets you answer, type and start agents from the browser. You remember less, check less and switch less.

AgentHive is an independent project. It is not affiliated with or endorsed by Anthropic.

![The Missions page: a timeline of the last hours, and one card for each mission, with the question or permission prompt of each agent that waits](docs/images/missions.png)

<sub>The screenshots show made-up sessions.</sub>

## Contents

- [What it solves](#what-it-solves)
- [Quick start](#quick-start)
- [Features](#features)
- [Install](#install)
- [Manage](#manage)
- [Configuration](#configuration)
- [How it works](#how-it-works)
- [Security and privacy](#security-and-privacy)
- [Limits](#limits)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)
- [License](#license)

## What it solves

| With many agents you | AgentHive |
| --- | --- |
| check each terminal to see who waits | marks every agent that needs you, on every page, in the tab title and as a desktop notification |
| switch to a terminal to answer one prompt | shows the prompt with a button for each option, where you are |
| forget what each agent was doing | shows its recap, your last prompt, its last reply and the files it changed since you last looked |
| lose a claude when you close its terminal | keeps it running in tmux; you open it again in the browser or in a terminal |
| do not know what it costs | shows tokens and estimated cost by hour, day, model and project |

## Quick start

You need Node.js 24, tmux and Claude Code. See [Prerequisites](#prerequisites) for the full list.

```bash
git clone https://github.com/roy-reshef/agent-hive.git
cd agent-hive
scripts/install.sh
agenthive start ~/.claude      # the dashboard, in the background
agenthive claude               # a claude that the dashboard can control
```

Open <http://127.0.0.1:3030>.

Sessions that you start with plain `claude` show too, but the dashboard cannot type into them.

## Features

### See what needs you

**Missions** is the home page. It has one card for each mission.

- A mission is a session that you named with `/rename`, or any session that runs in agenthive tmux. Sessions with the same name in one profile are one mission.
- The missions that need you come first: a question, a permission prompt, or a finished turn that you did not see. A wait of 5 minutes or more is marked.
- Each card shows what the agent does now, its latest recap, your last prompt, its last reply, and the prompts and changed files since you last looked. Point at a card to see all the text.
- The timeline (2, 8 or 24 hours) shows when you and each agent worked: your prompts, the agent's work, crons, `/loop` wake-ups and background jobs.
- **Pin** a mission to keep it on a shelf at the top. AgentHive keeps a copy of its newest transcript, so one click resumes it after Claude Code deleted the original.
- A mission leaves the page after 7 days with no activity, unless it is pinned or still runs.
- After 15 minutes with no use of the app, it opens this page by itself.

**The left nav** shows one icon for each claude in agenthive tmux, on every page.

| Ring or badge | Meaning |
| --- | --- |
| Red ring | Needs you |
| "?" | Asks a question or waits for an approval |
| Spinning yellow ring | Works |
| Orange ring | Background job, subagent or wake-up: work goes on without you |
| Green ring | Idle |
| Gray stop sign | You muted it |
| Triangle | Another live agent works in the same folder, so they can overwrite each other's files |

**Message center** is a panel on the right of every page. It has one card for each agent that needs you, the longest wait first: why it needs you, how long it waits, and the last 3 sentences of its reply. A question or a permission prompt has its answer buttons on the card. Under the cards are the earlier "needs you" messages. The button under the bottom panel button in the left nav opens and closes it, and shows the count while it is closed. Drag its left edge to change its width.

**Desktop notifications** tell you when an agent asks a question or waits for an approval, and, when you turn that on too, when it finishes its turn. They are off until you turn them on in Settings, and they work while a dashboard tab is open. You get none for the agent whose page you look at, or when you answer within the wait time (15 s by default). A click opens the agent.

**Notify** on a session page mutes one session: no notification, no red ring, no count.

**Tab title**: the count of agents that need you, such as "(2) AgentHive".

### Answer from anywhere

- A permission prompt or a question shows on the Missions card and in the **Message center**, with a button for each option and a field for your own text.
- AgentHive types your answer only while the terminal still shows that same prompt.

### Reminders

The **Reminders** tab of the bottom panel lists your reminders: the due ones first, then the coming ones by time, then a closed Done group.

- **New reminder**: a time, a title and details. Each row has Done, Postpone (10 minutes, 1 hour, tomorrow 09:00, or a time you pick), Edit and Delete. Reopen brings a done reminder back.
- At its time, a reminder opens in front of any page, in every open dashboard tab, until you act on it or close it. The tab shows how many reminders are due.
- When the dashboard tab is hidden, the browser also shows a desktop notification. It needs the browser's permission, which the Reminders tab asks for. The agent notification settings do not apply.
- When no dashboard tab is open, AgentHive shows a desktop notification with `notify-send` (Debian/Ubuntu package `libnotify-bin`).
- A reminder fires only while AgentHive runs. A reminder that came due while it was stopped fires at the next start, marked late.

### Run and control agents

- **New agent**: the "+" in the left nav starts a claude or a plain shell, in the profile and the folder that you pick. For a claude you can also pick the model and write its first task: it starts to work at once, or after you trust a folder that is new to it.
- **Folder browser**: the New agent dialog works as a file manager. A click selects a folder, a double click opens it, and there are Back, Forward, Up, the recent folders and a clickable path. **New folder** creates a folder there. You can also type a path; Tab completes it.
- **Live terminal**: a session page switches between Replay and Terminal. Terminal is the same process as your terminal tab, so you can continue in either one. Shift+Enter or Ctrl+J adds a line. Shift+drag selects text and Ctrl+Shift+C copies it.
- **Continue**: Terminal on a session that does not run offers Resume, or Start new, in the session's own profile and folder.
- **Shell**: a plain shell in the session's folder, next to the terminal or the replay.
- **Notes**: a scratch pad for each session that saves as you type. Add selection copies the selected terminal text into it.
- **End** stops a claude; **Close** stops a shell. Both ask first. They are also in the right-click menu of the left nav icons.
- **Delete** on a session page removes the session for good, also after its claude ended. A running claude in agenthive tmux ends first. Its transcript, subagents and rewind history go from Claude Code, and its notes, pin and metrics from AgentHive. It asks first, and there is no undo: `claude --resume` cannot open it again. Your prompts stay in Claude Code's prompt history (`history.jsonl`). A session that a claude outside agenthive tmux may still write cannot be deleted.
- **Jobs** tab: the background jobs, crons and `/loop` wake-ups of the live agents, with the last and next run and a Cancel button. Cancel types a stop request into the agent, so it costs one model turn.

### Software factory

The software factory is not complete yet. You start each work item yourself: the work agent, which finds work items and starts them on a schedule, does not run yet. [The flow diagram](docs/software-factory-flow.html) shows how the agents work on one work item. Open it in a browser: GitHub shows its source.

- **Work item**: the "+" dialog also starts a work item: a title, and if you want an id (such as a ticket key), a link and details. It works in the **work folder** of the profile (Settings > Automation > Git), the folder that holds your repositories. AgentHive makes a folder for the item there and starts the item's **loop agent** in it.
- **One plan, many repositories**: the planner reads the repositories of the work folder and picks the ones that the item changes. Its plan names a proof test for each requirement (for a bug, a test that shows it), asks the product choices it cannot decide as numbered open questions, and ends with a list of the repositories (one that is there, one to clone with its URL, or a new one) and the check command of each (such as `make check`). You see the repositories and their checks on the item's session page when you approve the plan. Then AgentHive clones what is missing into the work folder, gets the newest commits of origin, and makes a git worktree of each repository in the item folder, all on the same new branch from the main branch. A clone, a new repository, a check command or an open question always waits for your approval.
- **Your instructions come along**: the item folder sits in the work folder, so the loop agent and its agents load the same CLAUDE.md files of the folders above your repositories as your own sessions, and the CLAUDE.md of a repository when they work in it. CLAUDE.local.md and the other instruction files that git ignores are copied into each worktree.
- **Loop agent**: one claude in agenthive tmux runs the whole item, so it has a left nav icon (with a factory sign), a bee, Message center cards and a terminal, as every agent has. It gives the work to its subagents: sanitizer, planner, plan critic, coder and code critic. Their prompts, tools, models and turn limits are in Settings > Automation. When it is stuck, it asks you one question and waits.
- **Critic and feedback**: a critic checks the plan before you see it, and the commits after the coder. It runs as a new agent each round, against the plan criteria or the code criteria of its settings, so it does not grade its own earlier answer. After each critique the loop agent writes the instruction again: what was wrong, what to do now, and what not to change. At the end you get a report: each requirement with its proof test, the rounds of each loop, the assumptions, and what no one checked.
- **Checks**: before the code critic starts, AgentHive runs the check command of each repository in its worktree, with a time limit (Settings > Automation > Limits). When one fails, the code critic does not start, and the loop agent gives the end of the output to the coder.
- **Lessons**: at the end of an item, and after a general comment of yours, the loop agent proposes one rule for each problem that a later step caught, for the agent that should have caught it. Each rule waits on the item's session page (the Message center card says so) with **Approve** and **Reject**. An approved rule goes into the **Learned rules** of its agent in Settings > Automation > Agents, with the item and the day, and AgentHive adds it below that agent's prompt in every later item. You can change or delete it there. No rule is saved without you, because the text of a ticket reaches the loop agent.
- **Write only in the worktree**: the file tools of the agents cannot write outside the item folder and its worktrees, in every permission mode (a switch in Settings > Automation). They can read the work folder.
- **Gate**: AgentHive checks each call of the loop agent. The loop agent cannot change files, run commands or resume an agent itself, except to write the plan file and the lessons file, and can start only its five agents. AgentHive reads the repository and check lists from the plan file, and refuses a list that does not fit the work folder. The plan file waits for the plan critic. The coder starts only after you click **Approve plan** at the top of the item's session page (you can turn this off for plans with no clone, new repository, check or open question), after the worktrees are made, and again only after the checks ran. The gate counts the plan critic rounds, the check fix tries in a row and the code critic rounds, and stops each loop at its limit in Settings > Automation > Limits. The session page shows the rounds.
- No agent pushes: git push is denied in every permission mode.

### Watch the hive

**Hive** shows the live agents as bees over a honeycomb, one color for each profile. A bee holds the tool that it uses, flies to a flower for each MCP server, wears a crown for a loaded skill, and shows "!" when it needs you. Small bees are subagents, the honey is the context fill, and the sky follows your 5-hour plan usage. A click on a bee opens its card.

![The Hive page: bees over a honeycomb, and flowers for the MCP servers](docs/images/hive.png)

### Find and replay sessions

- **Sessions** lists all sessions, with search by title, project or id, a live and period filter, grouping by project, and sorting by turns, tokens, cost or last update.
- **Replay** shows every turn: prompts, replies, thinking, tool calls with input and output, subagents, injected context, system events and tokens. `j` and `k` move between turns. `/` searches prompts, replies and tool names.

![The replay of one session, with its turns and tool calls](docs/images/replay.png)

### Usage, cost and waiting time

| Where | What it shows |
| --- | --- |
| Header | 5-hour and weekly plan usage: the highest of the shown profiles. Point at it for each profile. |
| Token usage tab | Tokens and estimated cost, by hour (Today) or by day (7D, 30D) |
| Models & projects tab | The top models and projects, by tokens or cost |
| Metrics tab | How long agents waited for you: the median time from a finished turn to your look, and from a question or prompt to your answer, with the late ones (5 minutes or more). Also the most finished turns not seen, and the most agents live, at one moment. Click a number to see it per day (7D, 30D). |

Claude Code writes no cost in its session files. Cost is an estimate from a built-in price table (`ingest/pricing/model-pricing.ts`).

### Several accounts

Each Claude config dir is one **profile**. With two or more profiles, the header has a filter, and each profile has its own color everywhere. See [Profiles](#profiles).

### Settings

| Section | What it changes | Where it is kept |
| --- | --- | --- |
| Notifications | Which events notify you, the wait before a notification, sound, and how much detail shows | This browser |
| Plan usage | Turn on Live usage refresh (off by default) to show live plan usage instead of the reading Claude Code last saved | This browser |
| Session cleanup | How many days Claude Code keeps transcripts, for each profile (`cleanupPeriodDays`) | The profile's `settings.json` |
| Automation | The software factory of each profile: the work agent prompt and its interval; the prompt, model, permission mode (with an "allow all tools, no checks" choice) and allowed and denied tools of the loop agent of a work item, and whether its file tools write only in the worktree; the model, tools, turn limit, prompt and learned rules of its sanitizer, planner, coder and critic, and the plan and code criteria of the critic; the AgentHive directives; the limits (work items at once, plan usage, plan critic rounds, check fix tries, code critic rounds, learned rules of an agent, check time limit); the plan approval; and the work folder, the git branch and the worktree folder. The work agent is off by default. A change needs terminal control (`agenthive serve`). | The AgentHive database |

## Install

You install AgentHive from a clone of this repo. It is not on npm.

### Prerequisites

| Tool | Why | Required | How to install |
| --- | --- | --- | --- |
| Node.js 24 | Builds and runs the app. The native modules load only in the Node major that built them. | Yes | `nvm install 24` |
| corepack | Runs the pinned pnpm version. | Yes | Comes with Node 24 |
| tmux | `agenthive claude` and the live terminal. | Yes | Debian/Ubuntu: `sudo apt install tmux`; macOS: `brew install tmux` |
| python3, make, g++ | Compile `node-pty`, which has no Linux prebuild. | Linux only | Debian/Ubuntu: `sudo apt install python3 make g++`; Fedora: `sudo dnf install python3 make gcc-c++` |
| Claude Code | `agenthive claude` starts it. | Warning only | See the [Claude Code docs](https://docs.anthropic.com/en/docs/claude-code) |
| git | Clone and update, and the clones and worktrees of each work item. | Warning only | Your package manager |
| curl | The gate of a work item calls AgentHive with it. | Software factory only | Your package manager |

Platforms: Linux is supported. macOS is not tested. Windows is not supported.

The install needs network access: packages, pnpm, and the Google fonts that the build embeds.

### Install steps

```bash
scripts/install.sh     # or: make install
agenthive doctor       # check the install
```

The installer:

1. Checks the prerequisites and prints one line for each: `ok`, `FAIL` or `warn`, with how to install a missing one. On a `FAIL` it stops before the build.
2. Finds Node 24: the `node` on PATH, else the newest Node 24 under nvm.
3. Installs the packages and builds the dashboard.
4. Links `~/.local/bin/agenthive` to the clone. When that folder is not on PATH, it prints the line to add.

It changes only the clone, the package caches and that one link. It needs no root, edits no shell files and installs no system packages.

### Update

```bash
make update            # git pull, build, and restart the dashboard when it runs
```

### Uninstall

```bash
make uninstall         # stop the dashboard and remove the link
```

Your data in `~/.agenthive` and the clone stay. Delete them to remove everything. Your claude sessions in agenthive tmux keep running; `agenthive kill --all` ends them.

## Manage

### The dashboard

| Command | Make target | What it does |
| --- | --- | --- |
| `agenthive start <dir>...` | `make start` | Start in the background, with one profile for each Claude config dir |
| `agenthive serve <dir>...` | `make serve` | Run in the foreground; Ctrl+C stops it |
| `agenthive stop` | `make stop` | Stop it. Claude sessions keep running. |
| | `make restart` | Stop, then start |
| `agenthive status` | `make status` | Show if it runs |
| `agenthive logs` | `make logs` | Follow the log (`~/.agenthive/serve.log`) |
| `agenthive doctor` | `make doctor` | Check node, tmux, claude, the build, the link and the ports |

The make targets start the profiles in `DIRS`: by default the ones of `~/.claude-personal` and `~/.claude` that exist. Another set: `make start DIRS="~/.claude ~/.claude-work"`.

### Your claude sessions

| Command | Make target | What it does |
| --- | --- | --- |
| `agenthive claude [args]` | | Run claude in agenthive tmux, with the same arguments as `claude` |
| `agenthive attach` | `make sessions` | List the running sessions |
| `agenthive attach <id>` | | Open one in this terminal, also a shell from the dashboard |
| `agenthive kill <id>` | `make kill-session ID=<id>` | End one |
| `agenthive kill --all` | `make kill-sessions CONFIRM=yes` | End all of them |

- Claude runs on its own tmux server (`tmux -L agenthive`). Your own tmux and `~/.tmux.conf` stay as they are, and there is no prefix key.
- Close the terminal tab to leave: claude keeps running.

### Install and maintenance targets

| Target | What it does |
| --- | --- |
| `make help` | List all targets |
| `make install`, `make update`, `make uninstall` | See [Install](#install) |
| `make reinstall` | Stop, install and start again, after a code change |
| `make clean` | Stop, and remove the build. Run `make install` after it. |
| `make db-reset CONFIRM=yes` | Stop, and delete the database. **Your notes, pins, reminders, metrics log, automation settings and work items go with it and do not come back**, and neither do the transcript copies of pinned missions. The next start indexes the session files again. |

For `make deps`, `make dev`, `make test`, `make typecheck`, `make lint` and `make check`, see [CONTRIBUTING.md](CONTRIBUTING.md).

### Your data

| Path | What it holds | Comes back after you delete it |
| --- | --- | --- |
| `~/.agenthive/ingest.db` | The index of the session files | Yes, from the session files |
| same file | Notes, pins, reminders, the metrics log, the automation settings, and the work items with their checks, rounds and proposed rules | No |
| `.agenthive-worktrees/` in the work folder (the Worktree folder setting) | One folder for each work item: its plan file, its lessons file, and a git worktree of each repository of the plan, on the item's branch | No; its commits stay on the branch in each repository |
| The work folder of a profile | The repositories that a plan clones or makes new, after you approve it | No |
| `~/.agenthive/pinned/` | Transcript copies of pinned missions | No |
| `~/.agenthive/serve.log` | The log of the background dashboard | Not needed |
| The browser's localStorage | Notification settings, muted and seen sessions, panel sizes | No |

A session with no activity in the kept period leaves the index, and its note goes with it. The period is the longest `cleanupPeriodDays` of your profiles, and at least 30 days (see `INGEST_RETENTION_DAYS`). Pinned missions stay.

## Configuration

### Profiles

Give `agenthive start` one dir for each account. The profile name comes from the dir: `~/.claude-personal` is `personal`, and `~/.claude` is `default`.

```bash
agenthive start ~/.claude ~/.claude-work
alias claude-work='CLAUDE_CONFIG_DIR=~/.claude-work agenthive claude'
```

### Environment variables

Set these for `agenthive serve` or `agenthive start`.

| Variable | Default | What it does |
| --- | --- | --- |
| `INGEST_RETENTION_DAYS` | `30` | The fewest days of activity that the index keeps |
| `INGEST_DB_PATH` | `~/.agenthive/ingest.db` | The database file. The pinned copies go next to it. |
| `AGENTHIVE_LOG_LEVEL` | `warn` | `silent`, `error`, `warn`, `info` or `debug` |

The ports are fixed: 3030 for the dashboard and 8078 for its data service.

## How it works

```text
<claude dir>/projects/**/*.jsonl        Claude Code writes one file per session
        |
        v  file watcher + parser
ingest (Hono, 127.0.0.1:8078) --> SQLite (~/.agenthive/ingest.db)
        ^
        |  server routes (app/api/...)
dashboard (Next.js, 127.0.0.1:3030) <--> browser
        |
        v
tmux -L agenthive --> the claudes and shells that you started with AgentHive
```

- New and changed session files show in the browser at once (server-sent events).
- `agenthive claude` adds one SessionStart hook for that run, with `--settings`. It tags the tmux pane with the session id, so the dashboard finds it. Your settings files do not change.
- A permission prompt and a question are read from the screen of the tmux pane, because Claude Code does not write them to the session file until you answer.

## Security and privacy

AgentHive runs on your machine. There is no AgentHive server, account or analytics. Read these points before you use it.

**What it sends**

| Request | When | What goes out |
| --- | --- | --- |
| Plan usage | Only when you turn on Live usage refresh in Settings (off by default). Then at most once every 5 minutes for each profile. | The profile's Claude OAuth access token, read from its `.credentials.json`, to `https://api.anthropic.com/api/oauth/usage`. The token is never refreshed, stored or logged. The endpoint is undocumented. |
| Images in a replay | You open a session whose text has an image link | Your browser loads that image from its site |
| Build | Install and update | Downloads of packages and fonts. Next.js also sends its own anonymous build telemetry, unless `NEXT_TELEMETRY_DISABLED=1` is set. |

**What it can do**

- It types into claude sessions and shells in agenthive tmux. Every claude that you start with `agenthive claude` is open to it.
- It reads the session files, which hold your prompts, code and tool output, and copies their content into the database.
- It changes one value in Claude Code's files: `cleanupPeriodDays`, when you save it in Settings.
- It creates a folder where you ask for one with New folder in the New agent dialog. It does not rename or delete folders, except the folders of a session that you delete.
- When you click Delete on a session page and confirm, it deletes that session's files in its profile: the transcript, the session folder (subagents, tool results), `file-history/<id>` and `session-env/<id>`.
- For a work item, it creates a folder in the work folder of the profile and starts a claude there with the permission mode and tools of Settings > Automation. After you approve the plan, it clones the repositories that the plan names into the work folder (or makes new ones), runs git fetch in each repository of the plan, creates a git branch and worktree of each, and copies the instruction files that git ignores into them. Before the code critic of an item, it runs the check command of each repository of the approved plan in its worktree, with the env of a session shell (no control token) and a time limit. It does not push, and it does not delete worktrees, branches or clones.
- It runs `notify-send` to show a reminder as a desktop notification when no dashboard tab is open.

**What protects it**

- Both services listen on 127.0.0.1 only.
- A request that types into an agent must come from the dashboard's own page (Host, Origin and Sec-Fetch-Site headers), and the data service takes it only with a token that each start creates.
- With `pnpm dev`, terminal control is off.

**What does not protect it**

- The checks stop other web pages. They do not stop other programs or other users on the same machine, who can reach the dashboard's port and send the same headers.
- Do not run AgentHive on a shared machine, and do not put it behind a proxy or forward its port.

To report a security hole, see [SECURITY.md](SECURITY.md). Do not open a public issue.

## Limits

- Claude Code is the only agent.
- Prompts and questions are read from Claude Code's screen text. A Claude Code update can change that text; until AgentHive follows, a waiting agent can show as working.
- Sessions from plain `claude`, subagents and IDE sessions are read-only.
- Keys that the browser keeps (Ctrl+W, Ctrl+T, F11) do not reach claude in the browser terminal.
- Cost is an estimate.

## Troubleshooting

Run `agenthive doctor` first, then look at `agenthive logs`.

| Problem | What to do |
| --- | --- |
| `agenthive: command not found` | Add `~/.local/bin` to PATH |
| `not built yet`, or the saved Node is gone | Run `scripts/install.sh` again |
| `not a directory` on start | One of the dirs has no `projects` folder. Start claude with it once, or leave it out. |
| `two dirs give the same profile name` | Rename one of the dirs |
| `port 3030 is in use by another program` | Stop that program |
| `did not self-register` or `NODE_MODULE_VERSION` in the log | Another Node built the modules. Run `scripts/install.sh` again. |
| A session has no Terminal | Start it with `agenthive claude`, or use Terminal to resume it |
| No desktop notifications | Turn them on in Settings, allow them in the browser, and keep a dashboard tab open |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the development setup, the tests and the rules for test data. Before your first pull request can be merged, you agree to the [Contributor License Agreement](CLA.md).

## License

Copyright (C) 2026 Roy Reshef

AgentHive is free and open source software under the [GNU Affero General Public License, version 3 only](LICENSE) (`AGPL-3.0-only`). It comes with no warranty.

- You may use it, also at work, and you may change and share it.
- When you share it, keep the copyright and license notices and give the source code.
- When you share a changed version, say that you changed it, and give its source under this same license.
- When people use your changed version over a network, offer them its source too.

This list is a summary. The LICENSE file is what counts.
