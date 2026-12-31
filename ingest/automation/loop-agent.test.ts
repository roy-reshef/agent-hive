/**
 * Loop agent tests
 *
 * WHY: these arguments decide what the agents of a work item may do. The mode
 * and the rules must hold for the whole item, git push must always be denied,
 * each agent must get its own prompt with the directives, its tools and its
 * turn limit. The critic must run as two agents with their own criteria, the
 * learned rules must come below each prompt, and the gate hook must see every
 * call that it checks, with a time limit longer than a check.
 */

import { describe, expect, it } from 'vitest';
import { hookSettings } from '../terminal/agent.js';
import { ALWAYS_DENIED } from './run-args.js';
import { automationValues } from './settings.js';
import {
  ARG_MAX_CHARS,
  GATE_CURL_SECONDS,
  GATE_HOOK_SECONDS,
  GATE_MATCHER,
  LOOP_AGENTS,
  itemPrompt,
  loopAgentArgs,
  loopSettings,
  loopSubagents,
  loopTmuxName,
  newItemId,
} from './loop-agent.js';
import { AGENT_NAME_REGEX } from '../../types/terminal.js';

const defaults = automationValues(new Map());

/** The arguments after a flag, up to the next flag. */
function after(args: string[], flag: string): string[] {
  const start = args.indexOf(flag);
  if (start < 0) return [];
  const end = args.findIndex((each, index) => index > start && each.startsWith('--'));
  return args.slice(start + 1, end < 0 ? undefined : end);
}

/** The arguments of a snapshot; fails on a refusal. */
function argsOf(values: Record<string, string | number | boolean>): string[] {
  const args = loopAgentArgs(values);
  if ('error' in args) throw new Error(args.error);
  return args;
}

describe('loopSubagents', () => {
  it('defines the five agents, each with its prompt and the directives, its tools and its turn limit', () => {
    const agents = loopSubagents({ ...defaults, directives: 'Be brief.', 'plan.prompt': 'Plan it.', 'plan.model': 'haiku' });
    expect(Object.keys(agents)).toEqual(Object.values(LOOP_AGENTS));
    expect(agents.planner).toEqual({
      description: expect.any(String),
      prompt: 'Plan it.\n\nBe brief.',
      tools: ['Read', 'Grep', 'Glob'],
      model: 'haiku',
      maxTurns: 50,
    });
  });

  it('gives an agent with no tools every tool, and the profile model when its model is empty', () => {
    const coder = loopSubagents(defaults).coder;
    expect(coder).not.toHaveProperty('tools');
    expect(coder).not.toHaveProperty('model');
  });

  it('runs the critic as plan-critic and code-critic, each with its own criteria below the prompt', () => {
    const agents = loopSubagents({ ...defaults, directives: '', 'critic.prompt': 'Judge it.', 'critic.planCriteria': '- P', 'critic.codeCriteria': '- C' });
    expect(agents['plan-critic'].prompt).toBe('Judge it.\n\n## What to check\n\n- P');
    expect(agents['code-critic'].prompt).toBe('Judge it.\n\n## What to check\n\n- C');
    expect(agents['code-critic'].tools).toEqual(['Read', 'Grep', 'Glob', 'Bash']);
  });

  it('adds the learned rules of an agent below its prompt, before the directives', () => {
    const agents = loopSubagents({ ...defaults, directives: 'D', 'code.prompt': 'Code it.', 'code.learnedRules': 'Rule one. (from A, 2026-12-30)\n\nRule two.' });
    expect(agents.coder.prompt).toBe('Code it.\n\n## Learned rules\n\n- Rule one. (from A, 2026-12-30)\n- Rule two.\n\nD');
  });
});

describe('loopAgentArgs', () => {
  it('passes the mode, the system prompt, the agents and the rules of the item', () => {
    const args = argsOf({ ...defaults, directives: 'D', 'loop.prompt': 'L', 'loop.learnedRules': 'Ask first.' });
    expect(after(args, '--permission-mode')).toEqual(['acceptEdits']);
    expect(after(args, '--append-system-prompt')).toEqual(['D\n\nL\n\n## Learned rules\n\n- Ask first.']);
    expect(Object.keys(JSON.parse(after(args, '--agents')[0]))).toEqual(['sanitizer', 'planner', 'plan-critic', 'coder', 'code-critic']);
    expect(after(args, '--allowedTools')).toContain('Bash(git commit:*)');
    expect(after(args, '--disallowedTools')).toEqual(expect.arrayContaining(['Read(~/.ssh/**)', ...ALWAYS_DENIED]));
    expect(args).not.toContain('--model');
  });

  it('gives no allowed tools when the item allows all tools, and still denies git push', () => {
    const args = argsOf({ ...defaults, 'loop.permissionMode': 'bypassPermissions', 'loop.model': 'opus' });
    expect(after(args, '--permission-mode')).toEqual(['bypassPermissions']);
    expect(after(args, '--model')).toEqual(['opus']);
    expect(args).not.toContain('--allowedTools');
    expect(after(args, '--disallowedTools')).toContain('Bash(git push:*)');
  });

  it('lets the agents read the picked work folder, except in bypassPermissions, which reads no rules', () => {
    expect(after(loopAgentArgs(defaults, '/w/work') as string[], '--allowedTools')).toContain('Read(//w/work/**)');
    expect(loopAgentArgs({ ...defaults, 'loop.permissionMode': 'bypassPermissions' }, '/w/work')).not.toContain('--allowedTools');
  });

  it('leaves out an empty system prompt', () => {
    expect(argsOf({ ...defaults, directives: ' ', 'loop.prompt': '' })).not.toContain('--append-system-prompt');
  });

  it('refuses prompts too long for one argument', () => {
    const long = 'x'.repeat(ARG_MAX_CHARS);
    expect(loopAgentArgs({ ...defaults, 'loop.prompt': long })).toEqual({ error: expect.stringContaining('too long') });
  });
});

describe('loopSettings', () => {
  it('keeps the SessionStart hook and adds the gate for the calls it checks', () => {
    const settings = JSON.parse(loopSettings('/repo', 'http://127.0.0.1:8078/api/v1/factory/items/a-1/gate', false));
    expect(settings.permissions).toBeUndefined();
    expect(settings.hooks.SessionStart).toEqual(JSON.parse(hookSettings('/repo')).hooks.SessionStart);
    expect(settings.hooks.PreToolUse).toEqual([{
      matcher: GATE_MATCHER,
      hooks: [{
        type: 'command',
        command: `bash /repo/scripts/agenthive-gate.sh 'http://127.0.0.1:8078/api/v1/factory/items/a-1/gate' ${GATE_CURL_SECONDS}`,
        timeout: GATE_HOOK_SECONDS,
      }],
    }]);
    for (const tool of ['Agent', 'SendMessage', 'Bash', 'Edit', 'Write', 'NotebookEdit']) expect(new RegExp(`^(${GATE_MATCHER})$`).test(tool), tool).toBe(true);
  });

  it('gives curl less time than the hook, and both more than the longest check', () => {
    expect(GATE_CURL_SECONDS).toBeGreaterThan(30 * 60);
    expect(GATE_HOOK_SECONDS).toBeGreaterThan(GATE_CURL_SECONDS);
  });

  it('blocks writes outside the worktree when the setting is on', () => {
    expect(JSON.parse(loopSettings('/repo', 'http://x/gate', true)).permissions).toEqual({ blockWritesOutsideWorkingDirectories: true });
  });
});

describe('itemPrompt', () => {
  const where = {
    workFolder: '/w/work', planFile: '/w/work/.agenthive-worktrees/RES-1/plan.md', lessonsFile: '/w/work/.agenthive-worktrees/RES-1/lessons.md',
  };

  it('gives the item, the work folder, the plan file, the repositories there and the details', () => {
    const repos = [{ path: 'app', remote: 'git@github.com:org/app.git' }, { path: 'team/tools', remote: '' }];
    expect(itemPrompt({ key: 'RES-1', title: 'Add a button', link: 'https://x/RES-1', details: 'On the home page.', ...where, repos })).toBe([
      '## Work item\n\nId: RES-1\nTitle: Add a button\nLink: https://x/RES-1\nWork folder (read only): /w/work',
      'Plan file: /w/work/.agenthive-worktrees/RES-1/plan.md',
      'Lessons file: /w/work/.agenthive-worktrees/RES-1/lessons.md',
      '\n## Repositories in the work folder\n\n- app (git@github.com:org/app.git)\n- team/tools',
      '\n## Details\n\nOn the home page.',
    ].join('\n'));
  });

  it('leaves out an empty link and details, and says when the work folder has no repository', () => {
    expect(itemPrompt({ key: 'a-1', title: 'T', link: '', details: '', ...where, repos: [] })).toBe(
      '## Work item\n\nId: a-1\nTitle: T\nWork folder (read only): /w/work\nPlan file: /w/work/.agenthive-worktrees/RES-1/plan.md'
      + '\nLessons file: /w/work/.agenthive-worktrees/RES-1/lessons.md'
      + '\n\n## Repositories in the work folder\n\nNone yet.',
    );
  });
});

describe('newItemId and loopTmuxName', () => {
  it('makes a safe id from the key or the title, with a random end', () => {
    expect(newItemId('RES-190', 'ab12')).toBe('RES-190-ab12');
    expect(newItemId('Fix the v2.1 login!', 'ab12')).toBe('Fix-the-v2-1-login-ab12');
    expect(newItemId('???', 'ab12')).toBe('item-ab12');
    expect(newItemId('x'.repeat(100), 'ab12')).toHaveLength(65);
  });

  it('names the tmux session as a claude of the dashboard', () => {
    expect(loopTmuxName('RES-190-ab12')).toBe('claude-factory-RES-190-ab12');
    expect(AGENT_NAME_REGEX.test(loopTmuxName(newItemId('x'.repeat(100), 'ab12')))).toBe(true);
  });
});
