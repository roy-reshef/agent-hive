/**
 * Software factory API tests (routes and the item store)
 *
 * WHY: a start runs a claude that changes code, so it needs the control token,
 * a work folder, and must keep to the limits. The gate must take the
 * Repositories list of the plan only from the plan file, refuse a list that
 * does not fit the work folder, and stop the coder until the plan is approved
 * and every worktree is made. A clone or a new repository must wait for your
 * approval. AgentHive must make one worktree for each repository, say why one
 * failed, and tell the loop agent. Before the code critic, AgentHive must run
 * the checks of the plan and send a failure back. The rules of the lessons
 * file must wait for you, and an approved rule must go into the learned rules
 * of its agent. A rebuild of the index must keep the items, their
 * repositories, checks, loops and rules.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rmSync } from 'fs';
import { randomUUID } from 'crypto';
import { tmpdir } from 'os';
import { join } from 'path';
import { closeDatabase, getDatabase, initSchema, openDatabase } from '../db/index.js';
import { writeAutomationSetting } from '../db/automation-settings.js';
import {
  addItemRules, factoryItemView, getFactoryItem, insertFactoryItem, itemLoopsOf, openItemRules, planChecksOf, planReposOf, planState, setPlanRepos,
  updateItemLoops, type FactoryItem, type ItemRepo,
} from '../db/factory-items.js';
import { readAutomationSettings } from '../db/automation-settings.js';
import { CONTROL_TOKEN_HEADER } from '../terminal/control.js';
import type { AgentTarget } from '../terminal/agent.js';
import type { SessionPane } from '../terminal/tmux.js';
import { createFactoryRoutes, fiveHourPercent, parseItemFields, readyText, reasonOf, workFolderOf, type FactoryDeps } from './factory.js';

const TOKEN = 'a'.repeat(32);
const PROFILE = { name: 'personal', root: '/h/.claude-personal/projects' };
const ITEM = '/w/.agenthive-worktrees/RES-1-ab12';
const PLAN_FILE = `${ITEM}/plan.md`;
let dbPath: string;

beforeEach(() => {
  dbPath = join(tmpdir(), `factory-${randomUUID()}.db`);
  openDatabase({ path: dbPath });
  initSchema();
  writeAutomationSetting(getDatabase(), 'personal', 'git.workFolder', '/w');
  // WHY off: most tests here are about the plan file; one test turns the plan critic on.
  writeAutomationSetting(getDatabase(), 'personal', 'limits.planCriticRounds', 0);
});

afterEach(() => {
  closeDatabase();
  for (const suffix of ['', '-shm', '-wal']) rmSync(`${dbPath}${suffix}`, { force: true });
});

/** Fake deps: a work folder /w with the repositories app and api, tmux panes by session name, and what each call got. */
function fakeDeps(overrides: Partial<FactoryDeps> = {}) {
  const started: Array<{ target: AgentTarget; size: { cols: number; rows: number } }> = [];
  const typed: Array<{ paneId: string; text: string }> = [];
  const panes = new Map<string, SessionPane>();
  const deps: FactoryDeps = {
    token: TOKEN,
    profiles: () => [PROFILE],
    home: '/h',
    isDir: (dir) => ['/w', '/w/app', '/w/app/.git', '/w/api', '/w/api/.git'].includes(dir),
    makeDir: vi.fn(async () => undefined),
    workRepos: vi.fn(async () => [{ path: 'app', remote: 'git@x:org/app.git' }, { path: 'api', remote: '' }]),
    cloneRepo: vi.fn(async () => undefined),
    initRepo: vi.fn(async () => undefined),
    fetchOrigin: vi.fn(async () => true),
    ensureWorktree: vi.fn(async () => ({ created: true })),
    copyInstructions: vi.fn(async () => []),
    runCommand: vi.fn(async () => ({ exitCode: 0, output: 'all good', timedOut: false })),
    startAgent: async (target, size) => {
      started.push({ target, size });
      panes.set(`s-${panes.size}`, { paneId: '%7', tmuxSession: target.name, createdAtMs: 0, previousSessionIds: [] });
    },
    listPanes: async () => panes,
    sendPrompt: async (paneId, text) => {
      typed.push({ paneId, text });
      return { sent: true };
    },
    planUsagePercent: async () => 10,
    gateUrl: (id) => `http://127.0.0.1:8078/api/v1/factory/items/${id}/gate`,
    repoRoot: '/repo',
    random: () => 'ab12',
    now: () => new Date('2026-12-30T10:00:00.000Z'),
    sleep: vi.fn(async () => undefined),
    ...overrides,
  };
  return { deps, started, typed, panes };
}

/** A POST request, with the token unless told otherwise. */
function post(path: string, body: unknown, token: string | null = TOKEN): Request {
  return new Request(`http://ingest${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { [CONTROL_TOKEN_HEADER]: token } : {}) },
    body: JSON.stringify(body),
  });
}

const START = { profile: 'personal', title: 'Add a button', key: 'RES-1', details: 'On the home page.' };
const plan = (list: string) => ({ tool_name: 'Write', tool_input: { file_path: PLAN_FILE, content: `# Plan\n\n## Repositories\n${list}\n` } });
const call = (name: string) => ({ tool_name: 'Agent', tool_input: { subagent_type: name, prompt: 'do it' } });
const coder = call('coder');
const codeCritic = call('code-critic');
const lessons = (text: string) => ({ tool_name: 'Write', tool_input: { file_path: `${ITEM}/lessons.md`, content: `## Lessons\n${text}\n` } });
const denied = (answer: { hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } }) =>
  answer.hookSpecificOutput?.permissionDecision === 'deny' ? answer.hookSpecificOutput.permissionDecisionReason : null;

/** Routes with a started item RES-1-ab12, and a call of its gate. */
async function startedItem(overrides: Partial<FactoryDeps> = {}) {
  const fake = fakeDeps(overrides);
  const routes = createFactoryRoutes(fake.deps);
  expect((await routes.fetch(post('/api/v1/factory/items', START))).status).toBe(201);
  const gate = async (body: unknown) => (await routes.fetch(post('/api/v1/factory/items/RES-1-ab12/gate', body, null))).json();
  const approve = () => routes.fetch(post('/api/v1/factory/items/RES-1-ab12/approve-plan', {}));
  const decide = (ruleId: number, decision: string, token: string | null = TOKEN) =>
    routes.fetch(post(`/api/v1/factory/items/RES-1-ab12/rules/${ruleId}`, { decision }, token));
  const state = () => planState(getFactoryItem(getDatabase(), 'RES-1-ab12')!, planReposOf(getDatabase(), 'RES-1-ab12'));
  return { ...fake, routes, gate, approve, decide, state };
}

describe('parseItemFields', () => {
  it('trims the fields and needs a title', () => {
    expect(parseItemFields({ title: ' T ', key: ' K ', link: '', details: 'd' })).toEqual({ title: 'T', key: 'K', link: '', details: 'd' });
    expect(parseItemFields({ title: '  ' })).toEqual({ error: 'Enter a title' });
    expect(parseItemFields({ title: 'x'.repeat(201) })).toHaveProperty('error');
  });
});

describe('fiveHourPercent', () => {
  const now = Date.parse('2026-12-30T10:00:00.000Z');
  it('gives the percent of a window that did not reset yet, else null', () => {
    expect(fiveHourPercent({ percent: 42, resetsAt: '2026-12-30T12:00:00.000Z' }, now)).toBe(42);
    expect(fiveHourPercent({ percent: 42, resetsAt: null }, now)).toBe(42);
    expect(fiveHourPercent({ percent: 42, resetsAt: '2026-12-30T09:00:00.000Z' }, now)).toBeNull();
    expect(fiveHourPercent(null, now)).toBeNull();
  });
});

describe('workFolderOf, reasonOf and readyText', () => {
  it('needs a work folder that is a folder, and reads ~/ as the home folder', () => {
    const isDir = (dir: string) => dir === '/h/w';
    expect(workFolderOf('~/w', '/h', isDir)).toEqual({ dir: '/h/w' });
    expect(workFolderOf('', '/h', isDir)).toEqual({ error: expect.stringContaining('Set the work folder') });
    expect(workFolderOf('/x', '/h', isDir)).toEqual({ error: expect.stringContaining('/x is not a folder') });
  });

  it('makes an error one short line', () => {
    expect(reasonOf(new Error('Command failed: git clone\nfatal:  no access'))).toBe('Command failed: git clone fatal: no access');
    expect(reasonOf('x'.repeat(400))).toHaveLength(301);
  });

  it('names the branch and the worktree of each repository', () => {
    const repos = [{ path: 'app', worktree: `${ITEM}/app` }, { path: 'api', worktree: `${ITEM}/api` }] as ItemRepo[];
    expect(readyText('factory/RES-1', repos)).toBe(
      `The plan is approved, and AgentHive made the worktrees of the plan, each on the branch factory/RES-1: app at ${ITEM}/app; api at ${ITEM}/api. Go on: give the item and the plan to the coder.`,
    );
  });
});

describe('POST /api/v1/factory/items', () => {
  it('makes the item folder in the work folder, stores the item and starts its loop agent there', async () => {
    const { deps, started } = fakeDeps();
    const res = await createFactoryRoutes(deps).fetch(post('/api/v1/factory/items', START));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ name: 'claude-factory-RES-1-ab12', id: 'RES-1-ab12' });
    expect(deps.makeDir).toHaveBeenCalledWith(ITEM);
    expect(deps.ensureWorktree).not.toHaveBeenCalled();
    const { target } = started[0];
    expect(target).toMatchObject({ name: 'claude-factory-RES-1-ab12', cwd: ITEM, configDir: '/h/.claude-personal' });
    expect(target.prompt).toContain(`Id: RES-1\nTitle: Add a button\nWork folder (read only): /w\nPlan file: ${ITEM}/plan.md\nLessons file: ${ITEM}/lessons.md`);
    expect(target.prompt).toContain('- app (git@x:org/app.git)\n- api');
    expect(target.args).toContain('--agents');
    expect(target.args).toContain('Read(//w/**)');
    const settings = JSON.parse(target.settings!);
    expect(settings.hooks.PreToolUse[0].hooks[0].command).toContain('/api/v1/factory/items/RES-1-ab12/gate');
    expect(settings.permissions).toEqual({ blockWritesOutsideWorkingDirectories: true });
    expect(getFactoryItem(getDatabase(), 'RES-1-ab12')).toMatchObject({
      key: 'RES-1', workFolder: '/w', folder: ITEM, branch: 'factory/RES-1-ab12', tmuxSession: 'claude-factory-RES-1-ab12', planApprovedAt: null,
    });
  });

  it('needs the control token', async () => {
    const { deps, started } = fakeDeps();
    expect((await createFactoryRoutes(deps).fetch(post('/api/v1/factory/items', START, null))).status).toBe(401);
    expect((await createFactoryRoutes({ ...deps, token: null }).fetch(post('/api/v1/factory/items', START))).status).toBe(403);
    expect(started).toEqual([]);
  });

  it('refuses an unknown profile and no title', async () => {
    const { deps } = fakeDeps();
    for (const body of [{ ...START, profile: 'nope' }, { ...START, title: '' }]) {
      expect((await createFactoryRoutes(deps).fetch(post('/api/v1/factory/items', body))).status).toBe(400);
    }
  });

  it('needs the work folder of the profile', async () => {
    const { deps, started } = fakeDeps();
    writeAutomationSetting(getDatabase(), 'personal', 'git.workFolder', '');
    const unset = await createFactoryRoutes(deps).fetch(post('/api/v1/factory/items', START));
    expect(await unset.json()).toEqual({ error: 'Set the work folder of this profile in Settings > Automation > Git.' });
    writeAutomationSetting(getDatabase(), 'personal', 'git.workFolder', '/gone');
    expect((await createFactoryRoutes(deps).fetch(post('/api/v1/factory/items', START))).status).toBe(400);
    expect(started).toEqual([]);
  });

  it('starts nothing while paused, at the item limit or above the plan usage limit', async () => {
    const paused = fakeDeps();
    writeAutomationSetting(getDatabase(), 'personal', 'paused', true);
    expect((await createFactoryRoutes(paused.deps).fetch(post('/api/v1/factory/items', START))).status).toBe(409);
    writeAutomationSetting(getDatabase(), 'personal', 'paused', false);

    const full = fakeDeps({ random: (() => { let n = 0; return () => `000${n++}`; })() });
    writeAutomationSetting(getDatabase(), 'personal', 'limits.pipelines', 1);
    expect((await createFactoryRoutes(full.deps).fetch(post('/api/v1/factory/items', START))).status).toBe(201);
    const second = await createFactoryRoutes(full.deps).fetch(post('/api/v1/factory/items', START));
    expect(second.status).toBe(409);
    expect((await second.json()).error).toMatch(/1 work items of this profile run/);

    const busy = fakeDeps({ planUsagePercent: async () => 90 });
    const res = await createFactoryRoutes(busy.deps).fetch(post('/api/v1/factory/items', START));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/plan usage .* 90%/);
  });

  it('turns the write block off with its setting', async () => {
    const { deps, started } = fakeDeps();
    writeAutomationSetting(getDatabase(), 'personal', 'loop.writeOnlyWorktree', false);
    await createFactoryRoutes(deps).fetch(post('/api/v1/factory/items', START));
    expect(JSON.parse(started[0].target.settings!).permissions).toBeUndefined();
  });

  it('says why the item folder failed, and forgets an item whose loop agent did not start', async () => {
    const dir = fakeDeps({ makeDir: async () => { throw new Error('EACCES: permission denied'); } });
    const made = await createFactoryRoutes(dir.deps).fetch(post('/api/v1/factory/items', START));
    expect(await made.json()).toEqual({ error: 'Could not make the folder of the item: EACCES: permission denied' });

    const tmux = fakeDeps({ startAgent: async () => { throw new Error('tmux failed'); } });
    expect((await createFactoryRoutes(tmux.deps).fetch(post('/api/v1/factory/items', START))).status).toBe(502);
    expect(getFactoryItem(getDatabase(), 'RES-1-ab12')).toBeUndefined();
  });
});

describe('POST /api/v1/factory/items/:id/gate', () => {
  it('takes the repositories of the plan file, then stops the coder until you approve', async () => {
    const { gate, state, deps } = await startedItem();
    expect(denied(await gate(coder))).toContain(PLAN_FILE);
    expect(await gate(plan('- app\n- api'))).toEqual({});
    expect(deps.workRepos).toHaveBeenCalledWith('/w');
    expect(planReposOf(getDatabase(), 'RES-1-ab12').map((repo) => repo.path)).toEqual(['app', 'api']);
    expect(state()).toBe('open');
    expect(denied(await gate(coder))).toContain('not approved');
  });

  it('refuses a plan whose repositories do not fit the work folder, and stores nothing', async () => {
    const { gate } = await startedItem();
    expect(denied(await gate(plan('- web')))).toContain('web is not a repository in the work folder');
    expect(denied(await gate({ ...plan('- app'), tool_input: { file_path: `${ITEM}/other.md`, content: 'x' } }))).toContain('except to write the plan file');
    expect(planReposOf(getDatabase(), 'RES-1-ab12')).toEqual([]);
  });

  it('makes the worktrees at once when the approval is off and every repository is there', async () => {
    writeAutomationSetting(getDatabase(), 'personal', 'approvals.afterPlan', false);
    const { gate, state, typed, deps } = await startedItem();
    expect(await gate(plan('- app'))).toEqual({});
    await vi.waitFor(() => expect(state()).toBe('ready'));
    expect(deps.ensureWorktree).toHaveBeenCalledWith('/w/app', `${ITEM}/app`, 'factory/RES-1-ab12');
    await vi.waitFor(() => expect(typed.at(-1)?.text).toContain('Go on'));
    expect(await gate(coder)).toEqual({});
  });

  it('waits for you when the plan clones or makes a repository, even with the approval off', async () => {
    writeAutomationSetting(getDatabase(), 'personal', 'approvals.afterPlan', false);
    const { gate, state } = await startedItem();
    expect(await gate(plan('- app\n- web: clone https://github.com/org/web.git'))).toEqual({});
    expect(state()).toBe('open');
  });

  it('needs the plan critic before the plan file, and counts its rounds', async () => {
    writeAutomationSetting(getDatabase(), 'personal', 'limits.planCriticRounds', 1);
    const { gate } = await startedItem();
    expect(denied(await gate(plan('- app')))).toContain('plan-critic first');
    expect(await gate(call('plan-critic'))).toEqual({});
    expect(denied(await gate(call('plan-critic')))).toContain('ran 1 times');
    expect(await gate(plan('- app'))).toEqual({});
  });

  it('runs the coder again only after the checks, counts the code critic rounds, and refuses a new plan after the approval', async () => {
    const { gate, approve, state, deps } = await startedItem();
    await gate({ ...plan('- app'), tool_input: { file_path: PLAN_FILE, content: '## Repositories\n- app\n## Checks\n- app: make check\n' } });
    expect(planChecksOf(getDatabase(), 'RES-1-ab12')).toEqual([{ path: 'app', command: 'make check' }]);
    expect(denied(await gate(codeCritic))).toContain('coder first');
    await approve();
    await vi.waitFor(() => expect(state()).toBe('ready'));
    expect(await gate(coder)).toEqual({});
    expect(denied(await gate(coder))).toContain('did not check its work yet');
    for (let round = 0; round < 3; round++) {
      expect(await gate(codeCritic)).toEqual({});
      expect(await gate(coder)).toEqual({});
    }
    expect(deps.runCommand).toHaveBeenCalledWith('make check', `${ITEM}/app`, 10 * 60_000);
    expect(denied(await gate(codeCritic))).toContain('ran 3 times');
    expect(itemLoopsOf(getDatabase(), 'RES-1-ab12')).toEqual({ planCriticRuns: 0, codeCriticRuns: 3, checkFails: 0, coderUnchecked: true });
    expect(getFactoryItem(getDatabase(), 'RES-1-ab12')?.coderRuns).toBe(4);
    expect(denied(await gate(plan('- api')))).toContain('The plan is approved');
  });

  it('sends failed checks back for the coder, and stops the coder at the limit of tries', async () => {
    const runCommand = vi.fn(async () => ({ exitCode: 2, output: 'FAIL src/a.test.ts', timedOut: false }));
    const { gate, approve, state } = await startedItem({ runCommand });
    await gate({ ...plan('- app'), tool_input: { file_path: PLAN_FILE, content: '## Repositories\n- app\n## Checks\n- app: make check\n' } });
    await approve();
    await vi.waitFor(() => expect(state()).toBe('ready'));
    for (let attempt = 1; attempt <= 3; attempt++) {
      expect(await gate(coder)).toEqual({});
      const reason = denied(await gate(codeCritic));
      expect(reason).toContain('FAIL src/a.test.ts');
      expect(reason).toContain(attempt < 3 ? `Try ${attempt} of 3` : 'Tell the user what still fails');
    }
    expect(denied(await gate(coder))).toContain('failed 3 times in a row');
    runCommand.mockResolvedValue({ exitCode: 0, output: '', timedOut: false });
    expect(await gate(codeCritic)).toEqual({});
    expect(itemLoopsOf(getDatabase(), 'RES-1-ab12')).toMatchObject({ checkFails: 0, codeCriticRuns: 1 });
  });

  it('stores the rules of the lessons file once, and refuses a file it cannot read', async () => {
    const { gate } = await startedItem();
    expect(await gate(lessons('- coder: Run the tests before you commit.\n- planner: Name the proof test.'))).toEqual({});
    expect(await gate(lessons('- coder: Run the tests before you commit.'))).toEqual({});
    expect(openItemRules(getDatabase(), 'RES-1-ab12').map((rule) => rule.agent)).toEqual(['coder', 'planner']);
    expect(denied(await gate(lessons('- tester: x')))).toContain('cannot read');
  });

  it('stops every call of an unknown item, and a call it cannot read', async () => {
    const { routes } = await startedItem();
    expect(denied(await (await routes.fetch(post('/api/v1/factory/items/nope/gate', coder, null))).json())).toBeTruthy();
    expect(denied(await (await routes.fetch(post('/api/v1/factory/items/RES-1-ab12/gate', { nothing: 1 }, null))).json())).toBeTruthy();
  });
});

describe('POST /api/v1/factory/items/:id/approve-plan', () => {
  it('needs a plan first', async () => {
    const { approve } = await startedItem();
    const res = await approve();
    expect(res.status).toBe(409);
    expect(getFactoryItem(getDatabase(), 'RES-1-ab12')?.planApprovedAt).toBeNull();
  });

  it('clones, makes new repositories, fetches, makes a worktree of each, and tells the loop agent', async () => {
    const { gate, approve, state, typed, deps } = await startedItem();
    await gate(plan('- app\n- web: clone https://github.com/org/web.git\n- team/tools: new'));
    expect(await (await approve()).json()).toEqual({ started: true });
    await vi.waitFor(() => expect(state()).toBe('ready'));
    expect(deps.cloneRepo).toHaveBeenCalledWith('https://github.com/org/web.git', '/w/web');
    expect(deps.initRepo).toHaveBeenCalledWith('/w/team/tools');
    expect(deps.fetchOrigin).toHaveBeenCalledTimes(3);
    for (const repo of ['app', 'web', 'team/tools']) {
      expect(deps.ensureWorktree).toHaveBeenCalledWith(`/w/${repo}`, `${ITEM}/${repo}`, 'factory/RES-1-ab12');
      expect(deps.copyInstructions).toHaveBeenCalledWith(`/w/${repo}`, `${ITEM}/${repo}`);
    }
    await vi.waitFor(() => expect(typed).toHaveLength(1));
    expect(typed[0]).toEqual({ paneId: '%7', text: expect.stringContaining(`app at ${ITEM}/app; web at ${ITEM}/web; team/tools at ${ITEM}/team/tools`) });
    expect(getFactoryItem(getDatabase(), 'RES-1-ab12')?.planApprovedAt).toBe('2026-12-30T10:00:00.000Z');
  });

  it('stops at a failed worktree, says why, and makes only the rest on a new try', async () => {
    let fail = true;
    const ensureWorktree = vi.fn(async (repo: string) => {
      if (repo === '/w/api' && fail) throw new Error('fatal: invalid reference\nmain');
      return { created: true };
    });
    const { gate, approve, state, typed } = await startedItem({ ensureWorktree });
    await gate(plan('- app\n- api'));
    await approve();
    await vi.waitFor(() => expect(state()).toBe('error'));
    expect(planReposOf(getDatabase(), 'RES-1-ab12')).toMatchObject([{ path: 'app', worktree: `${ITEM}/app` }, { path: 'api', error: 'fatal: invalid reference main' }]);
    await vi.waitFor(() => expect(typed.at(-1)?.text).toBe('AgentHive could not make the worktree of api: fatal: invalid reference main Tell the user, and stop.'));
    fail = false;
    await approve();
    await vi.waitFor(() => expect(state()).toBe('ready'));
    expect(ensureWorktree.mock.calls.filter(([repo]) => repo === '/w/app')).toHaveLength(1);
  });

  it('tries again to tell the loop agent while its prompt box is busy', async () => {
    let refusals = 2;
    const fake = await startedItem({
      sendPrompt: async () => (refusals-- > 0 ? { error: 'The prompt box of this session has text.' } : { sent: true }),
    });
    await fake.gate(plan('- app'));
    await fake.approve();
    await vi.waitFor(() => expect(fake.deps.sleep).toHaveBeenCalledTimes(2));
  });

  it('needs the token, and a known item', async () => {
    const { routes } = await startedItem();
    expect((await routes.fetch(post('/api/v1/factory/items/RES-1-ab12/approve-plan', {}, null))).status).toBe(401);
    expect((await routes.fetch(post('/api/v1/factory/items/nope/approve-plan', {}))).status).toBe(404);
    expect((await routes.fetch(post('/api/v1/factory/items/a.b/approve-plan', {}))).status).toBe(400);
  });
});

describe('POST /api/v1/factory/items/:id/rules/:ruleId', () => {
  const learned = (key: string) => String(readAutomationSettings(getDatabase(), 'personal').get(key) ?? '');

  it('adds an approved rule to the learned rules of its agent, with the item and the day', async () => {
    const { gate, decide } = await startedItem();
    await gate(lessons('- coder: Run the tests before you commit.\n- loop: Ask before a clone.'));
    const [first, second] = openItemRules(getDatabase(), 'RES-1-ab12');
    expect(await (await decide(first.id, 'approve')).json()).toEqual({ decided: 'approved' });
    expect(await (await decide(second.id, 'reject')).json()).toEqual({ decided: 'rejected' });
    expect(learned('code.learnedRules')).toBe('Run the tests before you commit. (from RES-1, 2026-12-30)');
    expect(learned('loop.learnedRules')).toBe('');
    expect(openItemRules(getDatabase(), 'RES-1-ab12')).toEqual([]);
    expect((await decide(first.id, 'approve')).status).toBe(404);
  });

  it('refuses a rule at the limit of learned rules, and a request with no token or no decision', async () => {
    writeAutomationSetting(getDatabase(), 'personal', 'limits.learnedRules', 1);
    writeAutomationSetting(getDatabase(), 'personal', 'code.learnedRules', 'Old rule.');
    const { gate, decide } = await startedItem();
    await gate(lessons('- coder: New rule.'));
    const [rule] = openItemRules(getDatabase(), 'RES-1-ab12');
    expect((await decide(rule.id, 'approve', null)).status).toBe(401);
    expect((await decide(rule.id, 'maybe')).status).toBe(400);
    const full = await decide(rule.id, 'approve');
    expect(full.status).toBe(409);
    expect((await full.json()).error).toContain('1 learned rules');
    expect(learned('code.learnedRules')).toBe('Old rule.');
  });
});

describe('factory items storage', () => {
  const item: FactoryItem = {
    id: 'a-1', profile: 'personal', key: 'A', title: 'T', link: '', workFolder: '/w', folder: '/f', branch: 'b', tmuxSession: 'claude-factory-a-1',
    createdAt: '2026-12-30T10:00:00.000Z', planApprovedAt: '2026-12-30T11:00:00.000Z', coderRuns: 1,
  };

  it('keeps the items, their repositories, checks, loops and rules when a new schema version rebuilds the index', () => {
    insertFactoryItem(getDatabase(), item);
    setPlanRepos(getDatabase(), 'a-1', [{ path: 'app', kind: 'existing', url: '' }], [{ path: 'app', command: 'make check' }]);
    updateItemLoops(getDatabase(), 'a-1', (loops) => ({ ...loops, codeCriticRuns: 2 }));
    addItemRules(getDatabase(), 'a-1', [{ agent: 'coder', rule: 'R.' }]);
    getDatabase().pragma('user_version = 1');
    initSchema();
    expect(getFactoryItem(getDatabase(), 'a-1')).toMatchObject({ workFolder: '/w', planApprovedAt: '2026-12-30T11:00:00.000Z', coderRuns: 1 });
    expect(planReposOf(getDatabase(), 'a-1')).toEqual([{ path: 'app', kind: 'existing', url: '', worktree: null, error: null }]);
    expect(planChecksOf(getDatabase(), 'a-1')).toEqual([{ path: 'app', command: 'make check' }]);
    expect(itemLoopsOf(getDatabase(), 'a-1').codeCriticRuns).toBe(2);
    expect(openItemRules(getDatabase(), 'a-1')).toMatchObject([{ agent: 'coder', rule: 'R.' }]);
  });

  it('shows where the plan is: none, open, preparing, ready or error', () => {
    const repo = (over: Partial<ItemRepo> = {}): ItemRepo => ({ path: 'app', kind: 'existing', url: '', worktree: null, error: null, ...over });
    const open = { ...item, planApprovedAt: null };
    expect(planState(open, [])).toBe('none');
    expect(planState(open, [repo()])).toBe('open');
    expect(planState(item, [repo()])).toBe('preparing');
    expect(planState(item, [repo({ worktree: '/f/app' })])).toBe('ready');
    expect(planState(item, [repo({ worktree: '/f/app' }), repo({ path: 'api', error: 'no access' })])).toBe('error');
    expect(factoryItemView(item, [repo({ kind: 'clone', url: 'https://x', error: 'no access' })])).toEqual({
      id: 'a-1', key: 'A', title: 'T', plan: 'error', repos: [{ path: 'app', kind: 'clone', ready: false, error: 'no access' }],
      rules: [], loops: { planCritic: 0, codeCritic: 0, checkFails: 0 },
    });
    const rules = [{ id: 1, agent: 'coder', rule: 'R.' }];
    expect(factoryItemView(item, [repo({ worktree: '/f/app' })], [{ path: 'app', command: 'make check' }], rules, {
      planCriticRuns: 1, codeCriticRuns: 2, checkFails: 1, coderUnchecked: false,
    })).toMatchObject({ repos: [{ path: 'app', check: 'make check' }], rules, loops: { planCritic: 1, codeCritic: 2, checkFails: 1 } });
  });
});
