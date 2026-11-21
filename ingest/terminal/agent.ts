/**
 * New agent: a claude that the dashboard starts in the agenthive tmux server.
 *
 * WHAT: checks the profile and the directory from the dashboard's dialog,
 * then starts claude in a new detached tmux session. The pane runs the same
 * command as `agenthive claude` from a terminal: the pane script with an env
 * file, then `claude --settings <SessionStart hook>`.
 * WHY not the agenthive CLI in the pane: the CLI knows only the "agenthive"
 * tmux socket. On another socket (tests) it would start claude in the user's
 * real tmux server.
 * WHY the session shell's clean env: the pane must not get the control token
 * or ingest's settings, and CLAUDE_CONFIG_DIR must be the chosen profile.
 *
 * @module ingest/terminal/agent
 */

import { randomBytes } from 'crypto';
import os from 'os';
import path from 'path';
import type { Profile } from '../config/tool-dirs.js';
import { envFileText, shellEnv, type ShellDeps } from './shell.js';

/** Where a new claude runs. */
export interface AgentTarget {
  /** tmux session name, claude-<folder>-<4 hex> */
  name: string;
  /** Its working directory */
  cwd: string;
  /** CLAUDE_CONFIG_DIR of the chosen profile */
  configDir: string;
  /** A session id to continue with `claude --resume`; absent for a new conversation (see terminal/continue.ts) */
  resume?: string;
}

/** What startAgentSession needs: the shell deps without the user's shell. */
export type AgentDeps = Omit<ShellDeps, 'shell'>;

/**
 * The tmux session name of a new claude, as `agenthive claude` names it.
 *
 * WHY the same name: `agenthive attach` and tmux show the same names for the
 * claudes started from a terminal and from the dashboard.
 *
 * @param dir    - The working directory
 * @param random - Four hex characters; a fake in tests
 */
export function agentSessionName(dir: string, random: () => string = () => randomBytes(2).toString('hex')): string {
  const base = path.basename(dir).replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 100);
  return `claude-${base || 'root'}-${random()}`;
}

/**
 * The directory from the dialog, as a full path.
 *
 * WHAT: expands a leading ~, needs a full path, and needs an existing directory.
 *
 * @param input - The dialog's value
 * @param home  - The user's home directory
 * @param isDir - True when a path is a directory
 */
export function resolveAgentDir(
  input: unknown,
  home: string,
  isDir: (dir: string) => boolean,
): { dir: string } | { error: string } {
  if (typeof input !== 'string' || !input.trim()) return { error: 'Enter a directory' };
  const raw = input.trim();
  const expanded = raw === '~' ? home : raw.startsWith('~/') ? path.join(home, raw.slice(2)) : raw;
  if (!path.isAbsolute(expanded)) return { error: 'Enter a full path, such as ~/dev/app' };
  const dir = path.resolve(expanded);
  return isDir(dir) ? { dir } : { error: `No such directory: ${dir}` };
}

/**
 * The config dir of a served profile: the parent of its projects root.
 *
 * WHY refuse a root not named projects: its config dir is unknown, and
 * claude without CLAUDE_CONFIG_DIR would write to another profile.
 *
 * @param name     - The profile name from the dialog
 * @param profiles - The served profiles
 */
export function profileConfigDir(name: unknown, profiles: readonly Profile[]): { configDir: string } | { error: string } {
  const profile = profiles.find((p) => p.name === name);
  if (!profile) return { error: 'Unknown profile' };
  const root = profile.root.replace(/\/+$/, '');
  if (path.basename(root) !== 'projects') return { error: 'The profile has no config dir' };
  return { configDir: path.dirname(root) };
}

/**
 * The --settings value that adds the agenthive SessionStart hook.
 *
 * WHY: the hook tags the pane with the session id, so the dashboard finds the
 * new claude. Keep it the same as hook_settings in scripts/agenthive-cli.sh.
 *
 * @param repoRoot - The agenthive repo
 */
export function hookSettings(repoRoot: string): string {
  const command = `bash ${shellQuote(path.join(repoRoot, 'scripts', 'agenthive-hook.sh'))}`;
  return JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command }] }] } });
}

/** A path as one shell word. */
function shellQuote(text: string): string {
  return /^[A-Za-z0-9_./-]+$/.test(text) ? text : `'${text.replace(/'/g, `'\\''`)}'`;
}

/**
 * Start a new claude in a detached tmux session.
 *
 * WHAT: writes the clean env (with the profile's CLAUDE_CONFIG_DIR) to an env
 * file, and starts the pane script with claude. The pane deletes
 * the file after it reads it; on a tmux failure this function deletes it.
 *
 * @param target - Name, directory, profile, and the session to resume, if any
 * @param size   - The first size of the pane; the browser resizes it when it attaches
 * @param deps   - tmux, env and files; fakes in tests
 * @param home   - The user's home directory (shellEnv leaves ~/.claude to the default)
 */
export async function startAgentSession(
  target: AgentTarget,
  size: { cols: number; rows: number },
  deps: AgentDeps,
  home: string = os.homedir(),
): Promise<void> {
  const env = shellEnv(deps.env, target.configDir, home);
  const envFile = deps.writeEnvFile(envFileText(env));
  try {
    await deps.run('tmux', [
      '-L', deps.socket,
      '-f', path.join(deps.repoRoot, 'scripts', 'tmux', 'agenthive.tmux.conf'),
      'new-session', '-d', '-s', target.name, '-c', target.cwd,
      '-x', String(size.cols), '-y', String(size.rows),
      '--', 'bash', path.join(deps.repoRoot, 'scripts', 'agenthive-pane.sh'), envFile,
      'claude', '--settings', hookSettings(deps.repoRoot),
      ...(target.resume ? ['--resume', target.resume] : []),
    ], env);
  } catch (error) {
    deps.removeFile(envFile);
    throw error;
  }
}
