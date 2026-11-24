/**
 * Session shell tests.
 *
 * WHY: the shell runs commands on the user's machine. It must start in the
 * session's directory from the DB, never get the control token or ingest's
 * settings, use the session's profile, start once per session, and leave no
 * env file behind when tmux fails.
 */

import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import {
  configDirOfSessionFile,
  ensureShellSession,
  envFileText,
  newShellName,
  resolveShellTarget,
  shellEnv,
  shellSessionName,
  type ShellDeps,
} from './shell.js';
import { SHELL_NAME_REGEX } from '../../types/terminal.js';

/** A test env. The cast: Next's types make NODE_ENV a required key. */
const env = (vars: Record<string, string>) => vars as NodeJS.ProcessEnv;

describe('shellSessionName', () => {
  it('keeps tmux-safe characters only', () => {
    expect(shellSessionName('6f1c-22ab')).toBe('shell-6f1c-22ab');
    expect(shellSessionName('a.b:c')).toBe('shell-a-b-c');
  });
});

describe('newShellName', () => {
  it('names the folder with tmux-safe characters, and is never a session shell name', () => {
    expect(newShellName('/w/my.app', () => 'ab12')).toBe('term-my-app-ab12');
    expect(newShellName('/', () => 'ab12')).toBe('term-root-ab12');
    expect(SHELL_NAME_REGEX.test(newShellName('/w/app'))).toBe(true);
    expect(SHELL_NAME_REGEX.test(shellSessionName('6f1c-22ab'))).toBe(false);
  });
});

describe('configDirOfSessionFile', () => {
  const roots = ['/h/.claude-personal/projects', '/h/.claude/projects', '/data/sessions'];
  it('gives the parent of the projects root that holds the file', () => {
    expect(configDirOfSessionFile('/h/.claude-personal/projects/-w-app/s.jsonl', roots)).toBe('/h/.claude-personal');
    expect(configDirOfSessionFile('/h/.claude/projects/-w/s.jsonl', roots)).toBe('/h/.claude');
  });
  it('is null for no file, no matching root, or a root not named projects', () => {
    expect(configDirOfSessionFile(null, roots)).toBeNull();
    expect(configDirOfSessionFile('/elsewhere/s.jsonl', roots)).toBeNull();
    expect(configDirOfSessionFile('/data/sessions/s.jsonl', roots)).toBeNull();
    // A prefix of a root name is not that root.
    expect(configDirOfSessionFile('/h/.claude-personal/projects-old/s.jsonl', roots)).toBeNull();
  });
});

describe('shellEnv', () => {
  const ingestEnv = env({
    PATH: '/usr/bin',
    HOME: '/h',
    ANTHROPIC_API_KEY: 'k',
    AGENTHIVE_CONTROL_TOKEN: 'secret-token-0123456789',
    AGENTHIVE_ROOT: '/repo',
    INGEST_PORT: '8078',
    CLAUDE_PROFILES: 'personal=/h/.claude-personal',
    NODE_ENV: 'production',
    PORT: '3030',
    TMUX: '/tmp/tmux-1000/default,1,0',
    WEZTERM_PANE: '3',
    CLAUDE_CONFIG_DIR: '/h/.claude-other',
  });
  it('drops the control token, ingest settings and terminal vars, and keeps the rest', () => {
    expect(shellEnv(ingestEnv, null, '/h')).toEqual({ PATH: '/usr/bin', HOME: '/h', ANTHROPIC_API_KEY: 'k' });
  });
  it('sets the profile config dir, but leaves ~/.claude to the default', () => {
    expect(shellEnv(ingestEnv, '/h/.claude-personal', '/h').CLAUDE_CONFIG_DIR).toBe('/h/.claude-personal');
    expect(shellEnv(ingestEnv, '/h/.claude', '/h').CLAUDE_CONFIG_DIR).toBeUndefined();
  });
  // WHY: `! make reinstall` in a claude prompt starts ingest with the vars of
  // that claude session. A claude that gets them is a child session, and a
  // child session saves no transcript, so the dashboard never finds it.
  it('drops the vars of the claude session that started ingest, but keeps your claude settings', () => {
    const fromSession = env({
      PATH: '/usr/bin',
      CLAUDECODE: '1',
      CLAUDE_CODE_CHILD_SESSION: '1',
      CLAUDE_CODE_SESSION_ID: 'fbac53a4',
      CLAUDE_CODE_SESSION_ATTENDED: '1',
      CLAUDE_CODE_ENTRYPOINT: 'cli',
      CLAUDE_CODE_EXECPATH: '/h/.local/share/claude/versions/2.1.326',
      CLAUDE_CODE_MESSAGING_SOCKET: '/tmp/s',
      CLAUDE_CODE_MESSAGING_TOKEN: 't',
      CLAUDE_CODE_LAUNCHED_BY_SESSION_IDS: 'fbac53a4',
      CLAUDE_CODE_CHILD_NOTES_DIR: '/tmp/n',
      CLAUDE_PID: '601542',
      CLAUDE_EFFORT: 'xhigh',
      CLAUDE_PROJECT_DIR: '/w',
      CLAUDE_CODE_USE_BEDROCK: '1',
    });
    expect(shellEnv(fromSession, null, '/h')).toEqual({ PATH: '/usr/bin', CLAUDE_CODE_USE_BEDROCK: '1' });
  });
});

describe('envFileText', () => {
  it('writes bash exports, quotes single quotes, and skips names bash cannot export', () => {
    const text = envFileText(env({ A: "it's", B: 'x y', 'BAD-NAME': '1' }));
    expect(text).toBe(`export A='it'\\''s'\nexport B='x y'\n`);
  });
});

describe('resolveShellTarget', () => {
  const db = new Database(':memory:');
  db.exec('CREATE TABLE sessions (id TEXT PRIMARY KEY, cwd TEXT, file_path TEXT)');
  const insert = db.prepare('INSERT INTO sessions (id, cwd, file_path) VALUES (?, ?, ?)');
  insert.run('s-1', '/work/app', '/h/.claude-personal/projects/-work-app/s-1.jsonl');
  insert.run('s-2', null, null);
  insert.run('s-3', 'relative/dir', null);
  insert.run('s-4', '/gone', null);
  const roots = ['/h/.claude-personal/projects'];
  const isDir = (dir: string) => dir === '/work/app';

  it('gives the directory and the profile of the session', () => {
    expect(resolveShellTarget('s-1', db, roots, isDir)).toEqual({
      name: 'shell-s-1', cwd: '/work/app', configDir: '/h/.claude-personal',
    });
  });
  it('says why there is no shell', () => {
    expect(resolveShellTarget('nope', db, roots, isDir)).toEqual({ error: 'Unknown session' });
    expect(resolveShellTarget('s-2', db, roots, isDir)).toEqual({ error: 'The session has no directory' });
    expect(resolveShellTarget('s-3', db, roots, isDir)).toEqual({ error: 'The session has no directory' });
    expect(resolveShellTarget('s-4', db, roots, isDir)).toEqual({ error: 'The session directory is gone' });
  });
});

describe('ensureShellSession', () => {
  const target = { name: 'shell-s-1', cwd: '/work/app', configDir: '/h/.claude-personal' };
  const size = { cols: 90, rows: 25 };

  /** Deps with a fake tmux: `running` says if the session exists; `failNew` makes new-session fail. */
  function deps(opts: { running: boolean[]; failNew?: boolean }) {
    const calls: Array<{ args: string[]; env: NodeJS.ProcessEnv }> = [];
    const removed: string[] = [];
    const answers = [...opts.running];
    const d: ShellDeps = {
      socket: 'agenthive',
      repoRoot: '/repo',
      shell: '/bin/zsh',
      env: env({ PATH: '/usr/bin', AGENTHIVE_CONTROL_TOKEN: 'secret-token-0123456789' }),
      run: async (_file, args, runEnv) => {
        calls.push({ args, env: runEnv });
        if (args[2] === 'has-session') {
          if (answers.shift()) return { stdout: '' };
          throw new Error('no session');
        }
        if (opts.failNew) throw new Error('tmux failed');
        return { stdout: '' };
      },
      writeEnvFile: vi.fn(() => '/tmp/agenthive-env.x'),
      removeFile: (file) => { removed.push(file); },
    };
    return { d, calls, removed };
  }

  it('does nothing when the shell runs already', async () => {
    const { d, calls } = deps({ running: [true] });
    await ensureShellSession(target, size, d);
    expect(calls.map((c) => c.args[2])).toEqual(['has-session']);
    expect(d.writeEnvFile).not.toHaveBeenCalled();
  });

  it('starts a detached session in the directory with the pane script and a clean env', async () => {
    const { d, calls, removed } = deps({ running: [false] });
    await ensureShellSession(target, size, d);
    expect(calls[1].args).toEqual([
      '-L', 'agenthive', '-f', '/repo/scripts/tmux/agenthive.tmux.conf',
      'new-session', '-d', '-s', 'shell-s-1', '-c', '/work/app', '-x', '90', '-y', '25',
      '--', 'bash', '/repo/scripts/agenthive-pane.sh', '/tmp/agenthive-env.x', '/bin/zsh',
    ]);
    // tmux itself never gets the token: a new server would keep it as its global env.
    expect(calls.every((c) => c.env.AGENTHIVE_CONTROL_TOKEN === undefined)).toBe(true);
    expect(d.writeEnvFile).toHaveBeenCalledWith(
      `export PATH='/usr/bin'\nexport CLAUDE_CONFIG_DIR='/h/.claude-personal'\n`,
    );
    // The pane deletes the file after it reads it.
    expect(removed).toEqual([]);
  });

  it('keeps the profile of a shell from the "+" dialog on its tmux session, in the same command', async () => {
    const { d, calls } = deps({ running: [false] });
    await ensureShellSession({ ...target, name: 'term-app-ab12', profile: 'personal' }, size, d);
    expect(calls[1].args.slice(-6)).toEqual([';', 'set-option', '-t', '=term-app-ab12:', '@agenthive_profile', 'personal']);
  });

  it('accepts a shell that another view started at the same time', async () => {
    const { d, removed } = deps({ running: [false, true], failNew: true });
    await expect(ensureShellSession(target, size, d)).resolves.toBeUndefined();
    expect(removed).toEqual(['/tmp/agenthive-env.x']);
  });

  it('fails and deletes the env file when tmux cannot start it', async () => {
    const { d, removed } = deps({ running: [false, false], failNew: true });
    await expect(ensureShellSession(target, size, d)).rejects.toThrow('tmux failed');
    expect(removed).toEqual(['/tmp/agenthive-env.x']);
  });
});
