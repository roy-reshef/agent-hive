/**
 * Session shells: a plain shell in the directory of a session, for the browser.
 *
 * WHAT: each session gets at most one detached tmux session, `shell-<id>`, on
 * the agenthive tmux server. Its pane runs the user's shell in the session's
 * directory, with the env of the session's profile. The browser attaches to it
 * like it attaches to the claude pane (see api/terminal.ts).
 *
 * WHY tmux and not a bare pty: the shell outlives the browser view. A reload
 * or a closed panel reattaches to the same shell, and `agenthive attach
 * shell-<id>` opens it in any terminal.
 *
 * WHY a clean env: the pane would else get ingest's env, which holds the
 * control token and internal settings (NODE_ENV=production breaks a
 * `pnpm install`). CLAUDE_CONFIG_DIR comes from the session's profile, so a
 * claude started in the shell uses the same profile as the session.
 *
 * @module ingest/terminal/shell
 */

import type Database from 'better-sqlite3';
import { randomBytes } from 'crypto';
import { rmSync, statSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';

/** Vars that ingest's launcher or the outer terminal set. The shell does not get them. */
const DROPPED_VARS = new Set([
  'CLAUDE_PROFILES', 'PORT', 'HOSTNAME', 'NODE_ENV', 'NEXT_TELEMETRY_DISABLED',
  'TMUX', 'TMUX_PANE', 'TERM', 'TERM_PROGRAM', 'TERM_PROGRAM_VERSION', 'WEZTERM_PANE', 'COLUMNS', 'LINES',
]);
/**
 * Vars that a running claude session gives the commands it runs.
 *
 * WHY: when ingest starts from a claude prompt (`! make reinstall`), it gets
 * them. A claude that inherits them is a child session: it saves no
 * transcript, so the dashboard never finds it, and it gets the messaging
 * socket and token of the other session.
 * WHY names and not the CLAUDE_CODE_ prefix: your own claude settings, such
 * as CLAUDE_CODE_USE_BEDROCK, use that prefix too, and the shell keeps them.
 */
const CLAUDE_SESSION_VARS = new Set([
  'CLAUDECODE', 'CLAUDE_PID', 'CLAUDE_EFFORT', 'CLAUDE_PROJECT_DIR',
  'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_EXECPATH', 'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_LAUNCHED_BY_SESSION_IDS', 'CLAUDE_CODE_CHILD_NOTES_DIR',
]);
/** Prefixes of ingest's own settings, the control token among them. */
const DROPPED_PREFIXES = ['AGENTHIVE_', 'INGEST_'];
/** A name that bash can export. */
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * The tmux session name of a session's shell.
 *
 * WHY only [A-Za-z0-9_-]: tmux changes "." and ":" in names, and the name
 * must stay the same for every lookup.
 *
 * @param sessionId - Session id
 */
export function shellSessionName(sessionId: string): string {
  return `shell-${sessionId.replace(/[^A-Za-z0-9_-]/g, '-')}`;
}

/**
 * The tmux session name of a shell from the "+" dialog: term-<folder>-<4 hex>.
 *
 * WHAT: a plain shell apart from any session; ensureShellSession starts it
 * like a session shell. The left bar finds it by the prefix (see listNewShells).
 * WHY the folder and random hex: readable in `agenthive attach`, and unique
 * when two shells share a folder, as agentSessionName does for claude.
 *
 * @param dir    - The folder the shell starts in
 * @param random - Four hex characters; a fake in tests
 */
export function newShellName(dir: string, random: () => string = () => randomBytes(2).toString('hex')): string {
  const base = path.basename(dir).replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 100);
  return `term-${base || 'root'}-${random()}`;
}

/**
 * The Claude config dir of a session file, from the profile root that holds it.
 *
 * WHY: a profile root is `<config dir>/projects`. A root without that last
 * part does not name a config dir, so the answer is null.
 *
 * @param filePath     - The session file (sessions.file_path)
 * @param profileRoots - Roots of the configured profiles
 * @returns The config dir, or null when no root holds the file
 */
export function configDirOfSessionFile(filePath: string | null, profileRoots: string[]): string | null {
  if (!filePath) return null;
  const root = profileRoots
    .filter((r) => filePath.startsWith(r.endsWith('/') ? r : `${r}/`))
    .sort((a, b) => b.length - a.length)[0];
  if (!root) return null;
  const clean = root.replace(/\/+$/, '');
  return path.basename(clean) === 'projects' ? path.dirname(clean) : null;
}

/**
 * The env of a session shell.
 *
 * Rules: drop ingest's own vars, the outer terminal's vars and the vars of a
 * claude session that started ingest; set
 * CLAUDE_CONFIG_DIR to the profile's config dir. For ~/.claude, and when the
 * profile is unknown, unset it: with CLAUDE_CONFIG_DIR set, claude reads
 * `.claude.json` from that dir, while the default profile keeps it in $HOME.
 *
 * @param env       - Ingest's env
 * @param configDir - The session's config dir, or null
 * @param home      - Home dir (tests pass their own)
 */
export function shellEnv(env: NodeJS.ProcessEnv, configDir: string | null, home: string = os.homedir()): NodeJS.ProcessEnv {
  // The cast: Next's types make NODE_ENV a required key, and the shell must not get it.
  const out = {} as NodeJS.ProcessEnv;
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined || DROPPED_VARS.has(name) || CLAUDE_SESSION_VARS.has(name)) continue;
    if (DROPPED_PREFIXES.some((prefix) => name.startsWith(prefix))) continue;
    out[name] = value;
  }
  delete out.CLAUDE_CONFIG_DIR;
  if (configDir && path.resolve(configDir) !== path.join(home, '.claude')) out.CLAUDE_CONFIG_DIR = configDir;
  return out;
}

/**
 * The env as a bash file of `export NAME='value'` lines, for scripts/agenthive-pane.sh.
 *
 * WHY a file: the pane script clears the env the pane got from the tmux
 * server and loads this one. Names bash cannot export are skipped.
 *
 * @param env - The env to write
 */
export function envFileText(env: NodeJS.ProcessEnv): string {
  return Object.entries(env)
    .filter(([name, value]) => value !== undefined && ENV_NAME.test(name))
    .map(([name, value]) => `export ${name}='${(value as string).replace(/'/g, `'\\''`)}'\n`)
    .join('');
}

/** Where the shell runs and with which profile. */
export interface ShellTarget {
  /** tmux session name (shellSessionName) */
  name: string;
  /** The session's directory */
  cwd: string;
  /** The session's Claude config dir, or null */
  configDir: string | null;
  /** The profile name, kept on the tmux session; set for a shell from the "+" dialog only */
  profile?: string;
}

/** True when the path is a directory. */
export function isDirectory(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Find where a session's shell runs: the session's directory and profile.
 *
 * WHY from the DB and not from the browser: the server picks the directory,
 * so a request can only name a session, never a path.
 *
 * @param sessionId    - Session id
 * @param database     - Open DB connection
 * @param profileRoots - Roots of the configured profiles
 * @param isDir        - Directory check (tests pass a fake)
 * @returns The target, or an error text for a 404
 */
export function resolveShellTarget(
  sessionId: string,
  database: Database.Database,
  profileRoots: string[],
  isDir: (dir: string) => boolean = isDirectory,
): ShellTarget | { error: string } {
  const row = database.prepare('SELECT cwd, file_path FROM sessions WHERE id = ?').get(sessionId) as
    | { cwd: string | null; file_path: string | null }
    | undefined;
  if (!row) return { error: 'Unknown session' };
  const cwd = row.cwd?.trim();
  if (!cwd || !path.isAbsolute(cwd)) return { error: 'The session has no directory' };
  if (!isDir(cwd)) return { error: 'The session directory is gone' };
  return { name: shellSessionName(sessionId), cwd, configDir: configDirOfSessionFile(row.file_path, profileRoots) };
}

/** What ensureShellSession needs. Tests pass fakes. */
export interface ShellDeps {
  /** tmux server name (tmux -L) */
  socket: string;
  /** The agenthive repo: holds scripts/agenthive-pane.sh and scripts/tmux/agenthive.tmux.conf */
  repoRoot: string;
  /** The user's shell */
  shell: string;
  /** Ingest's env, the base of the shell's env */
  env: NodeJS.ProcessEnv;
  /** Runs tmux; rejects on a non-zero exit */
  run: (file: string, args: string[], env: NodeJS.ProcessEnv) => Promise<{ stdout: string }>;
  /** Writes the env file (mode 600) and gives its path */
  writeEnvFile: (text: string) => string;
  /** Deletes a file; no error when it is gone */
  removeFile: (file: string) => void;
}

/**
 * Write an env file that only this user can read, in the temp dir.
 *
 * @param text - File content
 * @returns Its path
 */
export function writeEnvFile(text: string): string {
  const file = path.join(os.tmpdir(), `agenthive-env.${randomBytes(6).toString('hex')}`);
  writeFileSync(file, text, { mode: 0o600, flag: 'wx' });
  return file;
}

/** Delete a file; no error when it is gone. */
export function removeFile(file: string): void {
  rmSync(file, { force: true });
}

/**
 * Start the shell's tmux session, unless it runs already.
 *
 * WHY -f: the config applies only when this command starts the tmux server.
 * WHY the clean env for tmux too: when this command starts the server, the
 * server keeps that env as its global env, and every pane can read it.
 * WHY the pane deletes the env file: a detached new-session returns before
 * the pane reads the file. Only a failed start deletes it here.
 * WHY the profile as a tmux option in the same command: tmux is the only
 * record of a shell, and the left bar colors its icon by profile (see
 * listNewShells). One command, so the list never sees the shell without it.
 *
 * @param target - Name, directory and profile of the shell
 * @param size   - Size of the first window, in cells
 * @param deps   - tmux runner, files and settings
 */
export async function ensureShellSession(
  target: ShellTarget,
  size: { cols: number; rows: number },
  deps: ShellDeps,
): Promise<void> {
  const env = shellEnv(deps.env, target.configDir);
  const exists = () => deps.run('tmux', ['-L', deps.socket, 'has-session', '-t', `=${target.name}`], env).then(() => true, () => false);
  if (await exists()) return;
  const envFile = deps.writeEnvFile(envFileText(env));
  try {
    await deps.run('tmux', [
      '-L', deps.socket,
      '-f', path.join(deps.repoRoot, 'scripts', 'tmux', 'agenthive.tmux.conf'),
      'new-session', '-d', '-s', target.name, '-c', target.cwd,
      '-x', String(size.cols), '-y', String(size.rows),
      '--', 'bash', path.join(deps.repoRoot, 'scripts', 'agenthive-pane.sh'), envFile, deps.shell,
      // "=name:" is the exact session: set-option takes a pane target, where "=name" alone fails.
      ...(target.profile ? [';', 'set-option', '-t', `=${target.name}:`, '@agenthive_profile', target.profile] : []),
    ], env);
  } catch (error) {
    deps.removeFile(envFile);
    // Two views opened the shell at once: the other one started it.
    if (await exists()) return;
    throw error;
  }
}
