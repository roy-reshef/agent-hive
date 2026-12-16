# Contributing to AgentHive

Read [CLAUDE.md](CLAUDE.md) first: it holds the goal, the architecture, how to add a provider, and the rules for security, frontend, database and documentation. They apply to people and to agents.

To report a security hole, do not open an issue: see [SECURITY.md](SECURITY.md).

## Contributor License Agreement

Before your first pull request can be merged, you agree to the [Contributor License Agreement](CLA.md). To agree, add this line to the description of that pull request:

```text
I have read CLA.md and I agree to it for all my contributions to AgentHive.
```

- You keep the copyright in your work.
- The agreement lets the maintainer use your work in AgentHive and release it under any license, also under terms other than AGPL-3.0.
- The maintainer alone decides what goes into AgentHive, its direction and its license. A pull request is a proposal: the maintainer can change it, decline it or replace it.

## Set up

You need the [prerequisites](README.md#prerequisites) of the README. Use pnpm through corepack, not npm or yarn.

```bash
make deps     # corepack pnpm install
make dev      # data service on :8077 + Next.js on :3029, both on 127.0.0.1
```

Open <http://127.0.0.1:3029>. With `make dev`, terminal control is off. To test it, run `make reinstall` and use <http://127.0.0.1:3030>.

## Check your change

| Command | What it runs |
| --- | --- |
| `make check` | Lint, typecheck and all tests |
| `make lint` | eslint |
| `make typecheck` | The frontend and the data service |
| `make test` | vitest and the bash suites |
| `corepack pnpm test:run` | vitest only, one pass |
| `bash scripts/test_agenthive_cli.sh` | The agenthive command, hook and pane scripts |
| `bash scripts/test_install.sh` | The installer |
| `bash scripts/test_makefile.sh` | The Makefile |

`make lint` reports no errors on main. Keep it so: a lint error fails CI. Warnings do not fail it.

CI (`.github/workflows/ci.yml`) runs on each push to main and on each pull request: a gitleaks scan of the whole history, a Semgrep static analysis, `make lint`, `make typecheck`, `make test` and the build. When gitleaks reports a made-up value in a test, add an exception to `.gitleaks.toml`, limited to the files that use it. When Semgrep reports a false positive, put `// nosemgrep: <rule id>` on the line before it, and the reason on the line above that.

Add unit tests to new functions, and document why a function exists and what it does.

## Keep the README current

[README.md](README.md) is the public page of the product. Update it in the same commit as your change when you add, change or remove a feature, page, setting, command, make target, environment variable, file that AgentHive writes, network request or requirement. `tests/unit/readme.test.ts` fails when one of the checkable ones is missing.

The pictures in `docs/images/` show made-up sessions. Never use a picture of real sessions.

## Fixtures from real sessions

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
