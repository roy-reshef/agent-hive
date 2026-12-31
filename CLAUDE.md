# AgentHive

## Goal

Help one user run many agents and tasks at the same time. AgentHive shows all of them in one place and gives the user the tools to act on them, to reduce cognitive load and context switching.

Check every feature and design choice against this goal: does it reduce what the user must remember, check or switch to?

## Scope

A local dashboard for Claude Code sessions (`~/.claude*/projects/**/*.jsonl`): live view, replay, cost and terminal control. Claude Code is the only provider. README.md is the public product page: the features and the `agenthive` and `make` commands. CONTRIBUTING.md holds the development setup and the rules for fixtures.

## Commands

Use pnpm through corepack, not npm or yarn.

```bash
corepack pnpm dev                    # ingest :8077 + Next.js :3029, both on 127.0.0.1
corepack pnpm typecheck              # frontend
corepack pnpm typecheck:ingest       # ingest service
corepack pnpm test:run               # vitest
corepack pnpm lint
bash scripts/test_agenthive_cli.sh   # agenthive command, hook and pane script tests
bash scripts/test_install.sh         # installer tests
bash scripts/test_makefile.sh        # Makefile tests
make check                           # lint, typecheck and all tests
```

## Architecture

```text
browser -> Next.js (app/) -> BFF routes (app/api/agent-tools/[tool]/...) -> ingest (Hono, ingest/) -> SQLite
                                                                               ^
                                      chokidar watcher + JSONL parser (ingest/providers/claude-code/parser.ts)
```

| Path | What it holds |
| --- | --- |
| `app/(tool-shell)/[tool]/` | The pages. The URL has no route group: `/claude-code/missions` is the home page. |
| `components/<page>/`, `components/shell/` | The UI of each page, and the header, nav, bottom panel and Message center of every page. |
| `lib/agent-tools/` | The tool registry (UI definition) and `createSourceAdapter()` for the BFF routes. |
| `lib/hive/`, `lib/notifications/`, `lib/settings/` | The attention rule (which agent needs you), desktop notifications, the settings sections. |
| `ingest/sync/`, `ingest/turns/` | Discovery, skip cache and incremental cursors; turn assembly. |
| `ingest/metrics/` | The phase recorder: when each live agent works or waits, and the numbers of the Metrics tab from that log. |
| `ingest/providers/` | One module per provider (dirs, discovery, project names, parsers, live signals). Sync, the watcher and the API reach a provider only through `PROVIDERS`. |
| `ingest/api/live-agents.ts` | The live agents: state from the transcript, and permission and question dialogs from the tmux pane screen. |
| `ingest/api/terminal.ts`, `ingest/terminal/` | Live terminal: tmux lookup and node-pty. BFF: `lib/agent-tools/terminal-server.ts`. UI: `components/terminal/`. |
| `ingest/automation/`, `ingest/api/factory.ts`, `components/factory/`, `components/settings/automation-settings.tsx` | The software factory: the one list of its settings with their first defaults, the starter prompts, the loop agent of a work item with its subagents, the gate that its PreToolUse hook (`scripts/agenthive-gate.sh`) calls and the loops it counts, the repository, check and question lists of a plan, the checks that AgentHive runs before the code critic, the lessons and their learned rules, the work folder with the clones and worktrees of each item, and the headless runner and answer schema of the work agent. |
| `ingest/reminders/`, `lib/reminders/`, `components/reminders/` | Reminders: the scheduler that fires them and `notify-send` in ingest; the store, the Reminders tab and the alert in the browser. |
| `types/trace.ts` | `TRACE_SOURCES`, the one list of provider ids. |
| `scripts/` | The `agenthive` command, its tmux hook, pane and gate scripts, the installer, and their bash tests. The Makefile only calls them. |

## Add a provider

1. Add the id to `TRACE_SOURCES` in `types/trace.ts`. The compiler then lists each `Record` that needs an entry.
2. Implement `IngestProvider` (`ingest/providers/types.ts`) in `ingest/providers/<id>/index.ts`, and add it to `PROVIDERS`.
3. Add the UI definition in `lib/agent-tools/<id>/definition.ts`, and add it to `AGENT_TOOL_DEFINITIONS`.
4. Add fixture files to `CONTRACT_FIXTURES` in `ingest/providers/provider-contract.test.ts`. The suite checks that the append parser gives the same rows as the full parser.

## Rules

### Security

- The frontend never calls ingest. All requests go through the BFF routes.
- Terminal routes type into running agents. Keep the BFF check (`isTrustedControlRequest`) and the ingest token check on each new terminal route.

### Frontend

- Next.js is version 16, with breaking changes from older versions. Before you write Next.js code, read the guide in `node_modules/next/dist/docs/`, and follow its deprecation notices. `agentRules: false` in `next.config.ts` stops `next dev` from writing an `AGENTS.md`.
- Styles are plain CSS in `styles/` (no Tailwind): `tokens.css` (colors for light and dark, fonts, text sizes, radius), `base.css` (reset), `components.css` (shared), `shell.css`, and one file for each page. Components use semantic class names (`<component>-<part>`).
- No inline styles. The only exception: CSS custom properties for values from data (`style={{ '--c': color }}`).
- A clickable row that holds its own buttons (copy, delete) is a `<div role="button">`, not a `<button>`. A button inside a button breaks React hydration.

### Database

- The DB is an index of the session files, plus the user's own data: notes (`session_notes`), pins (`mission_pins`), reminders (`reminders`), automation settings (`automation_settings`), work items with the repositories and checks of their plans, their loop rounds and their proposed rules (`factory_items`, `factory_item_repos`, `factory_item_checks`, `factory_item_loops`, `factory_rules`) and the metrics log (`agent_phases`, `session_seen`). `ingest/db/schema.sql` is the complete schema; there are no migration steps.
- To change the schema, edit `schema.sql` and raise `SCHEMA_VERSION` in `ingest/db/index.ts`. At the next start, ingest drops the old tables except the metrics log, the reminders, the automation settings and the work items with their repositories, checks, loops and rules, runs `schema.sql`, puts the notes and pins back and indexes the session files again.
- Every statement in `schema.sql` is `IF NOT EXISTS`: ingest runs the file at each start.

### Documentation

- README.md is the public product page. A change that adds, changes or removes a feature, page, setting, command, make target, env var, file AgentHive writes, network request or requirement updates README.md in the same commit.
- Describe what the user gets, not the code.
- Before you say a task is done, check README.md against the diff. `tests/unit/readme.test.ts` checks the names, not the text.
- The pictures in `docs/images/` show made-up sessions. Never replace one with a picture of real sessions.
- `docs/software-factory-flow.html` is the flow diagram of the software factory, linked from README.md. A change to the factory flow (a step, an agent, a loop, a gate rule or a limit) updates the diagram and the Software factory section of README.md in the same commit.

### Language

- Write code, comments, docs and commit messages in English.
