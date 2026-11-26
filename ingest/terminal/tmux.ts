/**
 * tmux lookups for terminal control.
 *
 * WHAT: find the tmux pane of each Claude Code session on the agenthive tmux
 * server, list the shells from the "+" dialog, and build the args that attach
 * a new tmux client to a tmux session.
 *
 * WHY a pane option: the SessionStart hook (scripts/agenthive-hook.sh) tags
 * each pane with @agenthive_session, and keeps the ids the pane ran before in
 * @agenthive_previous. A pane that closes takes its tags with it, so the map
 * is always current and nothing goes stale.
 *
 * @module ingest/terminal/tmux
 */

import { execFile } from 'child_process';
import { promisify } from 'util';
import { SHELL_NAME_REGEX, type ShellInfo } from '../../types/terminal.js';

/** The pane of one Claude Code session. */
export interface SessionPane {
  /** tmux pane id, such as %3 */
  paneId: string;
  /** tmux session that holds the pane; `attach-session` targets it */
  tmuxSession: string;
  /** When that tmux session started (epoch ms); 0 when tmux did not say */
  createdAtMs: number;
  /** Session ids this pane ran before (/clear, /resume), oldest first */
  previousSessionIds: string[];
  /** The folder of the pane now, which is the folder of its claude; absent when tmux did not say */
  cwd?: string;
}

/** Runs a command and gives its stdout. Tests pass a fake. */
export type RunCommand = (file: string, args: string[]) => Promise<{ stdout: string }>;

/**
 * Tab-separated: pane id, tmux session name, Claude Code session id, tmux
 * session start (epoch s), earlier session ids (space-separated), the pane
 * folder now.
 */
export const PANE_LIST_FORMAT = '#{pane_id}\t#{session_name}\t#{@agenthive_session}\t#{session_created}\t#{@agenthive_previous}\t#{pane_current_path}';

const execFileAsync = promisify(execFile);

/** The default runner: execFile with a short timeout, so a hung tmux cannot block a request. */
const runTmux: RunCommand = (file, args) => execFileAsync(file, args, { timeout: 3_000, env: tmuxEnv() });

/**
 * The env for tmux commands and clients: this process's env without TMUX.
 *
 * WHY: when `agenthive serve` starts inside tmux, TMUX is set, and tmux then
 * refuses to attach ("sessions should be nested with care").
 */
export function tmuxEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const rest = { ...env };
  delete rest.TMUX;
  delete rest.TMUX_PANE;
  return rest;
}

/**
 * Parse `tmux list-panes -a -F PANE_LIST_FORMAT` output into session id -> pane.
 *
 * Panes without a tag (no hook ran, or a plain shell) are skipped. When two
 * panes claim one session id, the first one wins: tmux lists panes in a
 * stable order.
 *
 * @param stdout - The command output
 */
export function parsePaneList(stdout: string): Map<string, SessionPane> {
  const panes = new Map<string, SessionPane>();
  for (const line of stdout.split('\n')) {
    const [paneId, tmuxSession, sessionId, created, previous, cwd] = line.split('\t');
    if (!paneId || !tmuxSession || !sessionId) continue;
    const createdAtMs = Number(created) * 1000 || 0;
    const previousSessionIds = (previous ?? '').split(' ').filter(Boolean);
    if (!panes.has(sessionId)) panes.set(sessionId, { paneId, tmuxSession, createdAtMs, previousSessionIds, ...(cwd && { cwd }) });
  }
  return panes;
}

/**
 * The claude that ran a session earlier and runs another session now.
 *
 * WHAT: the pane whose earlier ids hold the session, and the session id that
 * pane runs now. Null when the session has its own pane, or no pane ran it.
 * When two panes ran it, the first one wins, as in parsePaneList.
 * WHY: /clear and /resume give the same claude a new session id. The old
 * session then has no pane, but its claude still runs: the dashboard must
 * open that claude, not start a second one with --resume.
 *
 * @param panes     - session id -> pane, from listSessionPanes
 * @param sessionId - The session to look for
 */
export function movedSessionPane(
  panes: ReadonlyMap<string, SessionPane>,
  sessionId: string,
): { sessionId: string; pane: SessionPane } | null {
  if (panes.has(sessionId)) return null;
  for (const [current, pane] of panes) {
    if (pane.previousSessionIds.includes(sessionId)) return { sessionId: current, pane };
  }
  return null;
}

/**
 * The tagged panes of the agenthive tmux server.
 *
 * @param socket - tmux server name (tmux -L)
 * @param run    - Command runner (tests pass a fake)
 * @returns session id -> pane; empty when the server does not run or tmux is missing
 */
export async function listSessionPanes(socket: string, run: RunCommand = runTmux): Promise<Map<string, SessionPane>> {
  try {
    const { stdout } = await run('tmux', ['-L', socket, 'list-panes', '-a', '-F', PANE_LIST_FORMAT]);
    return parsePaneList(stdout);
  } catch {
    return new Map();
  }
}

/**
 * Tab-separated: tmux session name, its start folder, the folder of its pane
 * now, its start time (epoch s), and its profile (@agenthive_profile, set by
 * ensureShellSession; empty when not set).
 */
export const SHELL_LIST_FORMAT = '#{session_name}\t#{session_path}\t#{pane_current_path}\t#{session_created}\t#{@agenthive_profile}';

/**
 * Parse `tmux list-sessions -F SHELL_LIST_FORMAT` output into the shells from
 * the "+" dialog, oldest first.
 *
 * WHAT: keeps only the names that SHELL_NAME_REGEX takes, so claudes and
 * session shells (shell-<id>) stay out.
 * WHY oldest first: a new shell then goes to the end of the left bar, and the
 * icons you know do not move.
 *
 * @param stdout - The command output
 */
export function parseShellList(stdout: string): ShellInfo[] {
  return stdout.split('\n')
    .map((line) => line.split('\t'))
    .filter(([name]) => name !== undefined && SHELL_NAME_REGEX.test(name))
    .map(([name, startDir = '', currentDir = '', created = '', profile = '']) => ({
      shell: { name, startDir, currentDir: currentDir || startDir, ...(profile && { profile }) },
      created: Number(created) || 0,
    }))
    .sort((a, b) => a.created - b.created || a.shell.name.localeCompare(b.shell.name))
    .map(({ shell }) => shell);
}

/**
 * The shells from the "+" dialog that run on the agenthive tmux server.
 *
 * WHY from tmux: a shell writes no transcript, so tmux is the only record of
 * it. A shell that exits ends its tmux session, so the list never goes stale.
 *
 * @param socket - tmux server name (tmux -L)
 * @param run    - Runs tmux; a fake in tests
 * @returns The shells; empty when the server does not run or tmux is missing
 */
export async function listNewShells(socket: string, run: RunCommand = runTmux): Promise<ShellInfo[]> {
  try {
    const { stdout } = await run('tmux', ['-L', socket, 'list-sessions', '-F', SHELL_LIST_FORMAT]);
    return parseShellList(stdout);
  } catch {
    return [];
  }
}

/**
 * The text on a pane's screen now, or null when tmux cannot give it.
 *
 * WHY the screen only, no history: a dialog that waits for you sits at the
 * bottom of the screen.
 *
 * @param socket - tmux server name (tmux -L)
 * @param paneId - The pane, such as %3
 * @param run    - Runs tmux; a fake in tests
 */
export async function capturePaneScreen(socket: string, paneId: string, run: RunCommand = runTmux): Promise<string | null> {
  try {
    const { stdout } = await run('tmux', ['-L', socket, 'capture-pane', '-p', '-t', paneId]);
    return stdout;
  } catch {
    return null;
  }
}

/**
 * True when the tmux server runs a session with exactly this name.
 *
 * @param socket - tmux server name (tmux -L)
 * @param name   - tmux session name
 * @param run    - Runs tmux; a fake in tests
 */
export async function tmuxSessionExists(socket: string, name: string, run: RunCommand = runTmux): Promise<boolean> {
  try {
    await run('tmux', ['-L', socket, 'has-session', '-t', `=${name}`]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Kill one tmux session, such as a shell from the "+" dialog.
 *
 * WHAT: tmux sends SIGHUP to what runs in its panes, so the shell and the
 * programs it started end.
 *
 * @param socket - tmux server name (tmux -L)
 * @param name   - tmux session name; "=" makes it an exact match
 * @param run    - Runs tmux; a fake in tests
 * @returns False when no tmux session had that name
 */
export async function killTmuxSession(socket: string, name: string, run: RunCommand = runTmux): Promise<boolean> {
  try {
    await run('tmux', ['-L', socket, 'kill-session', '-t', `=${name}`]);
    return true;
  } catch {
    return false;
  }
}

/**
 * The args of a tmux client that attaches to one tmux session.
 *
 * WHY "=": an exact name match. Without it tmux also takes a name prefix
 * and could attach to another session.
 *
 * @param socket      - tmux server name (tmux -L)
 * @param tmuxSession - tmux session name
 */
export function attachArgs(socket: string, tmuxSession: string): string[] {
  return ['-L', socket, 'attach-session', '-t', `=${tmuxSession}`];
}
