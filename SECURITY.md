# Security policy

AgentHive types into running agents and reads all Claude Code session files on your machine. A security hole in it can expose your code and prompts, or run commands. Report it in private.

## Report a vulnerability

Use GitHub private vulnerability reporting: open the **Security** tab of this repo and click **Report a vulnerability**. Only you and the maintainer can see the report.

Do not open a public issue, pull request or discussion about a security hole.

Put this in the report:

- What an attacker can do, and what the attacker needs first (for example, a web page that the user opens, or a program on the same machine).
- The steps to reproduce it, and the AgentHive commit (`git rev-parse --short HEAD` in your clone).
- Made-up data only: no real session text, tokens or keys.

## What happens next

Each report gets an answer. AgentHive has one maintainer, so there is no fixed answer time. When a fix is ready, it goes to main, and the advisory is published with credit to you, if you want it.

## Supported versions

Only the latest commit on main gets security fixes.

## Scope

In scope:

- The dashboard and the data service, which listen on 127.0.0.1.
- The checks on requests that type into agents: the Host, Origin and Sec-Fetch-Site headers, and the token that each start creates.
- `scripts/install.sh` and the `agenthive` command.
- Data that goes out in a way that the README does not list.

Out of scope, because the README says that AgentHive does not protect against them:

- Other programs or other users on the same machine.
- AgentHive on a shared machine, behind a proxy or with a forwarded port.

A hole in Claude Code, tmux, Node.js or a dependency goes to that project.

See also [Security and privacy](README.md#security-and-privacy) in the README.
