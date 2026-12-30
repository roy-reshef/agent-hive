/**
 * New agent tests.
 *
 * WHY: the dashboard starts claude on the user's machine. It must start in
 * the chosen directory with the chosen profile, never pass the control token,
 * add the SessionStart hook so the dashboard finds it, and leave no env file
 * behind when tmux fails. The first prompt must reach claude as you wrote it.
 */

import { describe, expect, it, vi } from 'vitest';
import { AGENT_PROMPT_MAX_CHARS } from '../../types/terminal.js';
import {
  agentSessionName,
  hookSettings,
  parseAgentTask,
  profileConfigDir,
  resolveAgentDir,
  startAgentSession,
  type AgentDeps,
} from './agent.js';

/** A test env. The cast: Next's types make NODE_ENV a required key. */
const env = (vars: Record<string, string>) => vars as NodeJS.ProcessEnv;

describe('agentSessionName', () => {
  it('names it as agenthive claude does', () => {
    expect(agentSessionName('/w/my.app', () => 'ab12')).toBe('claude-my-app-ab12');
    expect(agentSessionName('/', () => 'ab12')).toBe('claude-root-ab12');
    expect(agentSessionName('/w/app')).toMatch(/^claude-app-[0-9a-f]{4}$/);
  });
});

describe('resolveAgentDir', () => {
  const isDir = (dir: string) => dir === '/h/dev/app' || dir === '/h';
  it('expands ~ and needs an existing directory', () => {
    expect(resolveAgentDir('~/dev/app', '/h', isDir)).toEqual({ dir: '/h/dev/app' });
    expect(resolveAgentDir(' ~ ', '/h', isDir)).toEqual({ dir: '/h' });
    expect(resolveAgentDir('/h/dev/app/', '/h', isDir)).toEqual({ dir: '/h/dev/app' });
  });
  it('says what is wrong', () => {
    expect(resolveAgentDir('', '/h', isDir)).toEqual({ error: 'Enter a directory' });
    expect(resolveAgentDir(42, '/h', isDir)).toEqual({ error: 'Enter a directory' });
    expect(resolveAgentDir('dev/app', '/h', isDir)).toEqual({ error: 'Enter a full path, such as ~/dev/app' });
    expect(resolveAgentDir('/h/gone', '/h', isDir)).toEqual({ error: 'No such directory: /h/gone' });
  });
});

describe('profileConfigDir', () => {
  const profiles = [
    { name: 'personal', root: '/h/.claude-personal/projects' },
    { name: 'default', root: '/h/.claude/projects/' },
    { name: 'odd', root: '/data/sessions' },
  ];
  it('gives the parent of the projects root of a served profile', () => {
    expect(profileConfigDir('personal', profiles)).toEqual({ configDir: '/h/.claude-personal' });
    expect(profileConfigDir('default', profiles)).toEqual({ configDir: '/h/.claude' });
  });
  it('refuses an unknown profile and a root not named projects', () => {
    expect(profileConfigDir('nope', profiles)).toEqual({ error: 'Unknown profile' });
    expect(profileConfigDir('odd', profiles)).toEqual({ error: 'The profile has no config dir' });
  });
});

describe('parseAgentTask', () => {
  it('leaves out what is missing or blank', () => {
    expect(parseAgentTask(undefined, undefined)).toEqual({});
    expect(parseAgentTask(' \n ', '')).toEqual({});
    expect(parseAgentTask(42, null)).toEqual({});
  });
  it('keeps the task without the space around it, and a known model', () => {
    expect(parseAgentTask('  fix the bug;\nthen test\n', 'haiku')).toEqual({ prompt: 'fix the bug;\nthen test', model: 'haiku' });
  });
  it('refuses an unknown model and a task that is too long', () => {
    expect(parseAgentTask('x', '--dangerously-skip-permissions')).toEqual({ error: 'Unknown model' });
    expect(parseAgentTask('x'.repeat(AGENT_PROMPT_MAX_CHARS), undefined)).toHaveProperty('prompt');
    expect(parseAgentTask('x'.repeat(AGENT_PROMPT_MAX_CHARS + 1), undefined)).toEqual({ error: 'The task is longer than 32000 characters' });
  });
});

describe('hookSettings', () => {
  it('adds the agenthive SessionStart hook, as the CLI does', () => {
    expect(JSON.parse(hookSettings('/repo'))).toEqual({
      hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'bash /repo/scripts/agenthive-hook.sh' }] }] },
    });
    expect(JSON.parse(hookSettings("/my repo/it's")).hooks.SessionStart[0].hooks[0].command)
      .toBe(`bash '/my repo/it'\\''s/scripts/agenthive-hook.sh'`);
  });
});

describe('startAgentSession', () => {
  const target = { name: 'claude-app-ab12', cwd: '/w/app', configDir: '/h/.claude-personal' };

  function deps(fail = false) {
    const calls: Array<{ args: string[]; env: NodeJS.ProcessEnv }> = [];
    const removed: string[] = [];
    const d: AgentDeps = {
      socket: 'agenthive',
      repoRoot: '/repo',
      env: env({ PATH: '/usr/bin', AGENTHIVE_CONTROL_TOKEN: 'secret-token-0123456789', CLAUDE_CONFIG_DIR: '/h/.claude-other' }),
      run: async (_file, args, runEnv) => {
        calls.push({ args, env: runEnv });
        if (fail) throw new Error('tmux failed');
        return { stdout: '' };
      },
      writeEnvFile: vi.fn(() => '/tmp/agenthive-env.x'),
      removeFile: (file) => { removed.push(file); },
    };
    return { d, calls, removed };
  }

  it('starts claude with the hook in a detached session, in the directory, with the profile', async () => {
    const { d, calls, removed } = deps();
    await startAgentSession(target, { cols: 100, rows: 30 }, d, '/h');
    expect(calls[0].args).toEqual([
      '-L', 'agenthive', '-f', '/repo/scripts/tmux/agenthive.tmux.conf',
      'new-session', '-d', '-s', 'claude-app-ab12', '-c', '/w/app', '-x', '100', '-y', '30',
      '--', 'bash', '/repo/scripts/agenthive-pane.sh', '/tmp/agenthive-env.x',
      'claude', '--settings', hookSettings('/repo'),
    ]);
    // Neither tmux nor claude gets the token.
    expect(calls[0].env.AGENTHIVE_CONTROL_TOKEN).toBeUndefined();
    expect(d.writeEnvFile).toHaveBeenCalledWith(`export PATH='/usr/bin'\nexport CLAUDE_CONFIG_DIR='/h/.claude-personal'\n`);
    expect(removed).toEqual([]);
  });

  // WHY not in the tmux arguments: tmux cuts a final ";" and refuses a long command.
  it('gives the model as an option, and the first prompt in the env file only', async () => {
    const { d, calls } = deps();
    await startAgentSession({ ...target, model: 'opus', prompt: "fix it's\nbug;" }, { cols: 100, rows: 30 }, d, '/h');
    expect(calls[0].args.slice(-5)).toEqual(['claude', '--settings', hookSettings('/repo'), '--model', 'opus']);
    expect(d.writeEnvFile).toHaveBeenCalledWith(
      `export PATH='/usr/bin'\nexport CLAUDE_CONFIG_DIR='/h/.claude-personal'\nAGENTHIVE_PROMPT='fix it'\\''s\nbug;'\n`,
    );
  });

  it('takes its own settings, and puts the extra arguments in the env file as one array', async () => {
    const { d, calls } = deps();
    await startAgentSession({ ...target, settings: '{"hooks":{}}', args: ['--agents', '{"a": "it\'s"}'], prompt: 'go' }, { cols: 100, rows: 30 }, d, '/h');
    expect(calls[0].args.slice(-3)).toEqual(['claude', '--settings', '{"hooks":{}}']);
    expect(d.writeEnvFile).toHaveBeenCalledWith(
      `export PATH='/usr/bin'\nexport CLAUDE_CONFIG_DIR='/h/.claude-personal'\nAGENTHIVE_ARGS=(--agents '{"a": "it'\\''s"}')\nAGENTHIVE_PROMPT=go\n`,
    );
  });

  it('resumes a session when the target names one', async () => {
    const { d, calls } = deps();
    await startAgentSession({ ...target, resume: '11a32a84-08c7-4a66-8789-da26afe3fd2e' }, { cols: 100, rows: 30 }, d, '/h');
    expect(calls[0].args.slice(-5)).toEqual([
      'claude', '--settings', hookSettings('/repo'), '--resume', '11a32a84-08c7-4a66-8789-da26afe3fd2e',
    ]);
  });

  it('leaves CLAUDE_CONFIG_DIR unset for ~/.claude', async () => {
    const { d } = deps();
    await startAgentSession({ ...target, configDir: '/h/.claude' }, { cols: 100, rows: 30 }, d, '/h');
    expect(d.writeEnvFile).toHaveBeenCalledWith(`export PATH='/usr/bin'\n`);
  });

  it('deletes the env file and fails when tmux fails', async () => {
    const { d, removed } = deps(true);
    await expect(startAgentSession(target, { cols: 100, rows: 30 }, d, '/h')).rejects.toThrow('tmux failed');
    expect(removed).toEqual(['/tmp/agenthive-env.x']);
  });
});
