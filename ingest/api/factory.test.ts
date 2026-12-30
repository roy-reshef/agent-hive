/**
 * Software factory API tests (routes and the item store)
 *
 * WHY: a start runs a claude that changes code, so it needs the control token
 * and must keep to the limits. It may work only in a repository of the
 * picked folder, and make a plain folder a repository only when you ask. The plan approval must be stored and reach the
 * loop agent. The gate must stop the coder until the approval, count its
 * starts, and stop every call of an item AgentHive does not know. A rebuild
 * of the index must keep the items.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rmSync } from 'fs';
import { randomUUID } from 'crypto';
import { tmpdir } from 'os';
import { join } from 'path';
import { closeDatabase, getDatabase, initSchema, openDatabase } from '../db/index.js';
import { insertFactoryItem } from '../db/factory-items.js';
import { writeAutomationSetting } from '../db/automation-settings.js';
import { factoryItemView, getFactoryItem, type FactoryItem } from '../db/factory-items.js';
import { CONTROL_TOKEN_HEADER } from '../terminal/control.js';
import type { AgentTarget } from '../terminal/agent.js';
import type { SessionPane } from '../terminal/tmux.js';
import { PLAN_APPROVED_TEXT, createFactoryRoutes, fiveHourPercent, itemPlace, parseItemFields, type FactoryDeps } from './factory.js';
import type { FactoryFolder } from '../../types/automation.js';

const TOKEN = 'a'.repeat(32);
const PROFILE = { name: 'personal', root: '/h/.claude-personal/projects' };
let dbPath: string;

beforeEach(() => {
  dbPath = join(tmpdir(), `factory-${randomUUID()}.db`);
  openDatabase({ path: dbPath });
  initSchema();
});

afterEach(() => {
  closeDatabase();
  for (const suffix of ['', '-shm', '-wal']) rmSync(`${dbPath}${suffix}`, { force: true });
});

/** Fake deps: tmux panes by tmux session name, and what each call got. */
function fakeDeps(overrides: Partial<FactoryDeps> = {}) {
  const started: Array<{ target: AgentTarget; size: { cols: number; rows: number } }> = [];
  const typed: Array<{ paneId: string; text: string }> = [];
  const panes = new Map<string, SessionPane>();
  const deps: FactoryDeps = {
    token: TOKEN,
    profiles: () => [PROFILE],
    home: '/h',
    isDir: (dir) => ['/w/app', '/w/work', '/w/new'].includes(dir),
    folderKind: vi.fn(async (folder: string): Promise<FactoryFolder> => {
      if (folder === '/w/app') return { kind: 'repo', repo: '/w/app' };
      return folder === '/w/work' ? { kind: 'parent', repos: ['/w/work/app'] } : { kind: 'plain' };
    }),
    initRepo: vi.fn(async () => undefined),
    ensureWorktree: vi.fn(async () => ({ created: true })),
    copyInstructions: vi.fn(async () => []),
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

const START = { profile: 'personal', folder: '/w/app', title: 'Add a button', key: 'RES-1', details: 'On the home page.' };

describe('itemPlace', () => {
  it('takes the repository, a listed repository below the folder, or a plain folder only on request', () => {
    expect(itemPlace({ kind: 'repo', repo: '/w/app' }, '/w/app/src', {})).toEqual({ repo: '/w/app', readDir: null, initRepo: false });
    const parent: FactoryFolder = { kind: 'parent', repos: ['/w/work/app'] };
    expect(itemPlace(parent, '/w/work', { repo: '/w/work/app' })).toEqual({ repo: '/w/work/app', readDir: '/w/work', initRepo: false });
    expect(itemPlace(parent, '/w/work', { repo: '/etc' })).toEqual({ error: 'Pick the repository of the work item' });
    expect(itemPlace({ kind: 'plain' }, '/w/new', {})).toEqual({ error: 'This folder is not a git repository' });
    expect(itemPlace({ kind: 'plain' }, '/w/new', { initRepo: true })).toEqual({ repo: '/w/new', readDir: null, initRepo: true });
  });
});

describe('GET /api/v1/factory/folder', () => {
  const get = (path: string, token: string | null = TOKEN) => new Request(`http://ingest/api/v1/factory/folder?path=${encodeURIComponent(path)}`, {
    headers: token ? { [CONTROL_TOKEN_HEADER]: token } : {},
  });

  it('says what the folder is, with the token only', async () => {
    const { deps } = fakeDeps();
    const routes = createFactoryRoutes(deps);
    expect(await (await routes.fetch(get('/w/work'))).json()).toEqual({ kind: 'parent', repos: ['/w/work/app'] });
    expect((await routes.fetch(get('/w/none'))).status).toBe(400);
    expect((await routes.fetch(get('/w/work', null))).status).toBe(401);
  });
});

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

describe('POST /api/v1/factory/items', () => {
  it('makes the worktree, stores the item and starts its loop agent with its agents and gate', async () => {
    const { deps, started } = fakeDeps();
    const res = await createFactoryRoutes(deps).fetch(post('/api/v1/factory/items', START));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ name: 'claude-factory-RES-1-ab12', id: 'RES-1-ab12' });
    expect(deps.ensureWorktree).toHaveBeenCalledWith('/w/app', '/w/.agenthive-worktrees/RES-1-ab12', 'factory/RES-1-ab12');
    expect(deps.copyInstructions).toHaveBeenCalledWith('/w/app', '/w/.agenthive-worktrees/RES-1-ab12');
    expect(deps.initRepo).not.toHaveBeenCalled();
    const { target } = started[0];
    expect(target).toMatchObject({ name: 'claude-factory-RES-1-ab12', cwd: '/w/.agenthive-worktrees/RES-1-ab12', configDir: '/h/.claude-personal' });
    expect(target.prompt).toContain('Id: RES-1\nTitle: Add a button');
    expect(target.prompt).not.toContain('Work folder');
    expect(target.args).toContain('--agents');
    const settings = JSON.parse(target.settings!);
    expect(settings.hooks.PreToolUse[0].hooks[0].command).toContain('/api/v1/factory/items/RES-1-ab12/gate');
    expect(settings.permissions).toEqual({ blockWritesOutsideWorkingDirectories: true });
    expect(getFactoryItem(getDatabase(), 'RES-1-ab12')).toMatchObject({ key: 'RES-1', tmuxSession: 'claude-factory-RES-1-ab12', planApprovedAt: null });
  });

  it('needs the control token', async () => {
    const { deps, started } = fakeDeps();
    expect((await createFactoryRoutes(deps).fetch(post('/api/v1/factory/items', START, null))).status).toBe(401);
    expect((await createFactoryRoutes({ ...deps, token: null }).fetch(post('/api/v1/factory/items', START))).status).toBe(403);
    expect(started).toEqual([]);
  });

  it('refuses an unknown profile, a missing folder and no title', async () => {
    const { deps } = fakeDeps();
    for (const body of [{ ...START, profile: 'nope' }, { ...START, folder: '/w/none' }, { ...START, title: '' }]) {
      expect((await createFactoryRoutes(deps).fetch(post('/api/v1/factory/items', body))).status).toBe(400);
    }
  });

  it('works in the repository that you chose below the picked folder, and lets its agents read that folder', async () => {
    const { deps, started } = fakeDeps();
    const routes = createFactoryRoutes(deps);
    expect((await routes.fetch(post('/api/v1/factory/items', { ...START, folder: '/w/work' }))).status).toBe(400);
    expect((await routes.fetch(post('/api/v1/factory/items', { ...START, folder: '/w/work', repo: '/etc' }))).status).toBe(400);
    expect((await routes.fetch(post('/api/v1/factory/items', { ...START, folder: '/w/work', repo: '/w/work/app' }))).status).toBe(201);
    expect(deps.ensureWorktree).toHaveBeenCalledWith('/w/work/app', '/w/work/.agenthive-worktrees/RES-1-ab12', 'factory/RES-1-ab12');
    expect(started[0].target.prompt).toContain('Work folder (to read): /w/work');
    expect(started[0].target.args).toContain('Read(//w/work/**)');
    expect(getFactoryItem(getDatabase(), 'RES-1-ab12')).toMatchObject({ repo: '/w/work/app' });
  });

  it('makes a plain folder a git repository only when you ask', async () => {
    const { deps } = fakeDeps();
    const routes = createFactoryRoutes(deps);
    const refused = await routes.fetch(post('/api/v1/factory/items', { ...START, folder: '/w/new' }));
    expect(await refused.json()).toEqual({ error: 'This folder is not a git repository' });
    expect(deps.initRepo).not.toHaveBeenCalled();
    expect((await routes.fetch(post('/api/v1/factory/items', { ...START, folder: '/w/new', initRepo: true }))).status).toBe(201);
    expect(deps.initRepo).toHaveBeenCalledWith('/w/new');
    expect(deps.ensureWorktree).toHaveBeenCalledWith('/w/new', '/w/.agenthive-worktrees/RES-1-ab12', 'factory/RES-1-ab12');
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

  it('says why the repository or the worktree failed, and forgets an item whose loop agent did not start', async () => {
    const init = fakeDeps({ initRepo: async () => { throw new Error('Author identity unknown'); } });
    const made = await createFactoryRoutes(init.deps).fetch(post('/api/v1/factory/items', { ...START, folder: '/w/new', initRepo: true }));
    expect(await made.json()).toEqual({ error: 'Could not make the git repository: Author identity unknown' });

    const git = fakeDeps({ ensureWorktree: async () => { throw new Error('Not a git repository: /w/app'); } });
    const res = await createFactoryRoutes(git.deps).fetch(post('/api/v1/factory/items', START));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('Could not make the worktree: Not a git repository: /w/app');

    const tmux = fakeDeps({ startAgent: async () => { throw new Error('tmux failed'); } });
    expect((await createFactoryRoutes(tmux.deps).fetch(post('/api/v1/factory/items', START))).status).toBe(502);
    expect(getFactoryItem(getDatabase(), 'RES-1-ab12')).toBeUndefined();
  });
});

describe('POST /api/v1/factory/items/:id/approve-plan', () => {
  it('stores the approval and tells the loop agent to go on', async () => {
    const { deps, typed } = fakeDeps();
    const routes = createFactoryRoutes(deps);
    await routes.fetch(post('/api/v1/factory/items', START));
    const res = await routes.fetch(post('/api/v1/factory/items/RES-1-ab12/approve-plan', {}));
    expect(await res.json()).toEqual({ told: true });
    expect(typed).toEqual([{ paneId: '%7', text: PLAN_APPROVED_TEXT }]);
    expect(getFactoryItem(getDatabase(), 'RES-1-ab12')?.planApprovedAt).toBe('2026-12-30T10:00:00.000Z');
  });

  it('keeps the approval when the loop agent could not be told, and says why', async () => {
    const { deps, panes } = fakeDeps({ sendPrompt: async () => ({ error: 'The prompt box of this session has text.' }) });
    const routes = createFactoryRoutes(deps);
    await routes.fetch(post('/api/v1/factory/items', START));
    expect(await (await routes.fetch(post('/api/v1/factory/items/RES-1-ab12/approve-plan', {}))).json())
      .toEqual({ told: false, error: 'The prompt box of this session has text.' });
    panes.clear();
    expect(await (await routes.fetch(post('/api/v1/factory/items/RES-1-ab12/approve-plan', {}))).json())
      .toEqual({ told: false, error: 'The loop agent of this item does not run.' });
    expect(getFactoryItem(getDatabase(), 'RES-1-ab12')?.planApprovedAt).not.toBeNull();
  });

  it('needs the token, and a known item', async () => {
    const { deps } = fakeDeps();
    const routes = createFactoryRoutes(deps);
    expect((await routes.fetch(post('/api/v1/factory/items/RES-1-ab12/approve-plan', {}, null))).status).toBe(401);
    expect((await routes.fetch(post('/api/v1/factory/items/nope/approve-plan', {}))).status).toBe(404);
    expect((await routes.fetch(post('/api/v1/factory/items/a.b/approve-plan', {}))).status).toBe(400);
  });
});

describe('POST /api/v1/factory/items/:id/gate', () => {
  const coder = { tool_name: 'Agent', tool_input: { subagent_type: 'coder', prompt: 'code it' } };
  const denied = (answer: { hookSpecificOutput?: { permissionDecision?: string } }) => answer.hookSpecificOutput?.permissionDecision === 'deny';

  it('stops the coder until the approval, then counts each start, with no token', async () => {
    const { deps } = fakeDeps();
    const routes = createFactoryRoutes(deps);
    await routes.fetch(post('/api/v1/factory/items', START));
    const gate = async () => (await routes.fetch(post('/api/v1/factory/items/RES-1-ab12/gate', coder, null))).json();
    expect(denied(await gate())).toBe(true);
    await routes.fetch(post('/api/v1/factory/items/RES-1-ab12/approve-plan', {}));
    expect(await gate()).toEqual({});
    expect(await gate()).toEqual({});
    expect(denied(await gate())).toBe(true);
    expect(getFactoryItem(getDatabase(), 'RES-1-ab12')?.coderRuns).toBe(2);
  });

  it('stops every call of an unknown item, and a call it cannot read', async () => {
    const { deps } = fakeDeps();
    const routes = createFactoryRoutes(deps);
    expect(denied(await (await routes.fetch(post('/api/v1/factory/items/nope/gate', coder, null))).json())).toBe(true);
    await routes.fetch(post('/api/v1/factory/items', START));
    expect(denied(await (await routes.fetch(post('/api/v1/factory/items/RES-1-ab12/gate', { nothing: 1 }, null))).json())).toBe(true);
  });
});

describe('factory items storage', () => {
  it('keeps the items when a new schema version rebuilds the index', () => {
    insertFactoryItem(getDatabase(), {
      id: 'a-1', profile: 'personal', key: 'A', title: 'T', link: '', repo: '/r', folder: '/f', branch: 'b', tmuxSession: 'claude-factory-a-1',
      createdAt: '2026-12-30T10:00:00.000Z', planApprovedAt: '2026-12-30T11:00:00.000Z', coderRuns: 1,
    });
    getDatabase().pragma('user_version = 1');
    initSchema();
    expect(getFactoryItem(getDatabase(), 'a-1')).toMatchObject({ planApprovedAt: '2026-12-30T11:00:00.000Z', coderRuns: 1 });
  });
});

describe('factoryItemView', () => {
  const item: FactoryItem = {
    id: 'a-1', profile: 'personal', key: 'A', title: 'T', link: '', repo: '/r', folder: '/f', branch: 'b', tmuxSession: 'claude-factory-a-1',
    createdAt: '2026-12-30T10:00:00.000Z', planApprovedAt: null, coderRuns: 0,
  };
  it('shows the plan approval as off, open or approved', () => {
    expect(factoryItemView(item, false).plan).toBe('off');
    expect(factoryItemView(item, true)).toEqual({ id: 'a-1', key: 'A', title: 'T', plan: 'open' });
    expect(factoryItemView({ ...item, planApprovedAt: '2026-12-30T11:00:00.000Z' }, true).plan).toBe('approved');
  });
});
