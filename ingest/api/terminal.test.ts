/**
 * Terminal control API tests.
 *
 * WHY: these routes type into running agents. They must refuse every request
 * without the control token, say why a session has no terminal, stream the
 * tmux client's output, and kill only the tmux client when the browser leaves.
 */

import { describe, expect, it, vi } from 'vitest';
import { createTerminalRoutes, parseCells, parseTerminalMessage, type TerminalDeps } from './terminal.js';
import { CONTROL_TOKEN_HEADER } from '../terminal/control.js';
import { createTerminalHub, type PtyLike, type SpawnPty } from '../terminal/hub.js';
import type { ShellTarget } from '../terminal/shell.js';
import type { AgentTarget } from '../terminal/agent.js';
import type { ContinuePlan } from '../terminal/continue.js';
import type { BackgroundJob } from '../../types/hive.js';

const TOKEN = '0123456789abcdef0123456789abcdef';
const TERMINAL_ID = '11111111-2222-3333-4444-555555555555';
const auth = { [CONTROL_TOKEN_HEADER]: TOKEN };

/** A fake pty whose output and exit the test drives. */
function controllablePty() {
  let onData: (d: string) => void = () => {};
  let onExit: (e: { exitCode: number }) => void = () => {};
  const pty: PtyLike & { killed: boolean; emit(d: string): void; exit(code: number): void } = {
    killed: false,
    onData(listener) { onData = listener; return { dispose() { onData = () => {}; } }; },
    onExit(listener) { onExit = listener; return { dispose() { onExit = () => {}; } }; },
    write: vi.fn(),
    resize: vi.fn(),
    kill() { pty.killed = true; },
    emit(d) { onData(d); },
    exit(code) { onExit({ exitCode: code }); },
  };
  return pty;
}

/** The shell target of "sess-1"; other sessions have no directory. */
const SHELL_TARGET: ShellTarget = { name: 'shell-sess-1', cwd: '/work/app', configDir: '/h/.claude-personal' };

/** The new claude that the dialog asks for with profile "personal" and directory "/work/app". */
const AGENT_TARGET: AgentTarget = { name: 'claude-app-ab12', cwd: '/work/app', configDir: '/h/.claude-personal' };

/** The new shell that the dialog asks for with the same profile and directory. */
const NEW_SHELL_TARGET: ShellTarget = { name: 'term-app-ab12', cwd: '/work/app', configDir: '/h/.claude-personal' };

/**
 * Continue plans: "old-1" can resume in /work/app; "old-2" can start new only;
 * "gone-1" has no folder; other ids are unknown.
 */
const RESUMABLE: ContinuePlan = { name: 'claude-app-cd34', cwd: '/work/app', configDir: '/h/.claude-personal', resumeBlocked: null };
const NEW_ONLY: ContinuePlan = { ...RESUMABLE, resumeBlocked: 'The session looks live in another terminal.' };
function planOf(sessionId: string): ReturnType<TerminalDeps['planContinue']> {
  if (sessionId === 'old-1') return RESUMABLE;
  if (sessionId === 'old-2') return NEW_ONLY;
  if (sessionId === 'gone-1') return { error: 'The session folder no longer exists: /work/old', status: 409 };
  return { error: 'Unknown session', status: 404 };
}

/** The jobs of "sess-1": a cron, and a Bash job that has no task id yet. */
const RUNNING_JOBS: BackgroundJob[] = [
  { key: 'toolu_cron', kind: 'cron', taskId: '4ec6ea4e', label: 'check the deploy', startedAt: null, schedule: '7 * * * *', recurring: true },
  { key: 'toolu_new', kind: 'bash', label: 'build', startedAt: null },
];

/**
 * Routes with a tagged session "sess-1" in tmux session "claude-w-1". The
 * tmux sessions "claude-w-1", "claude-app-ab12" and "term-app-ab12" run; the
 * DB knows "sess-1".
 */
function setup(overrides: Partial<TerminalDeps> = {}) {
  const pty = controllablePty();
  const spawn = vi.fn<SpawnPty>(() => pty);
  const hub = createTerminalHub(() => TERMINAL_ID);
  const ensureShell = vi.fn<TerminalDeps['ensureShell']>(async () => {});
  const startAgent = vi.fn<TerminalDeps['startAgent']>(async () => {});
  const endSession = vi.fn<TerminalDeps['endSession']>(async () => ({ forced: false }));
  const deleteRefusal = vi.fn<TerminalDeps['deleteRefusal']>((id) => (['sess-1', 'sess-2', 'old-1'].includes(id)
    ? null
    : { error: 'Unknown session', status: 404 }));
  const deleteSession = vi.fn<TerminalDeps['deleteSession']>(() => ({ sessions: 2 }));
  const runningJobs = vi.fn<TerminalDeps['runningJobs']>((id) => (id === 'sess-1' ? RUNNING_JOBS : []));
  const sendStopRequest = vi.fn<TerminalDeps['sendStopRequest']>(async () => ({ sent: true as const }));
  const answerDialog = vi.fn<TerminalDeps['answerDialog']>(async () => ({ sent: true as const }));
  const closeShell = vi.fn<TerminalDeps['closeShell']>(async (name) => name === 'term-app-ab12');
  const createDir = vi.fn<TerminalDeps['createDir']>((_folder, name) => (name === 'web'
    ? { error: '"web" already exists', status: 409 }
    : { name: String(name) }));
  const deps: TerminalDeps = {
    token: TOKEN,
    socket: 'agenthive',
    listPanes: async () => new Map([['sess-1', { paneId: '%1', tmuxSession: 'claude-w-1', createdAtMs: 0, previousSessionIds: [] }]]),
    loadSpawn: async () => spawn,
    hub,
    resolveShell: (id) => (id === 'sess-1' ? SHELL_TARGET : { error: 'The session has no directory' }),
    ensureShell,
    resolveAgent: (profile, cwd) => (profile !== 'personal'
      ? { error: 'Unknown profile' }
      : cwd === '/work/app' ? AGENT_TARGET : { error: `No such directory: ${String(cwd)}` }),
    startAgent,
    resolveNewShell: (profile, cwd) => (profile !== 'personal'
      ? { error: 'Unknown profile' }
      : cwd === '/work/app' ? NEW_SHELL_TARGET : { error: `No such directory: ${String(cwd)}` }),
    listShells: async () => [{ name: 'term-app-ab12', startDir: '/work/app', currentDir: '/work/app/src' }],
    closeShell,
    planContinue: planOf,
    agentRunning: async (name) => ['claude-w-1', 'claude-app-ab12', 'term-app-ab12'].includes(name),
    sessionKnown: (sessionId) => sessionId === 'sess-1',
    endSession,
    deleteRefusal,
    deleteSession,
    listDirs: (folder) => (folder === '~/dev'
      ? { dir: '/h/dev', parent: '/h', home: '/h', dirs: ['app', 'web'], truncated: false }
      : { error: `No such directory: ${String(folder)}`, status: 404 }),
    createDir,
    runningJobs,
    sendStopRequest,
    answerDialog,
    ...overrides,
  };
  return {
    app: createTerminalRoutes(deps),
    pty, spawn, hub, ensureShell, startAgent, endSession, deleteRefusal, deleteSession, runningJobs, sendStopRequest, answerDialog, closeShell, createDir,
  };
}

/**
 * The panes after /clear in the claude of "old-1": its pane now runs "sess-1".
 * WHY old-1: planContinue says it can resume, so only the moved check stops a
 * second claude for it.
 */
const movedPanes: TerminalDeps['listPanes'] = async () =>
  new Map([['sess-1', { paneId: '%1', tmuxSession: 'claude-w-1', createdAtMs: 0, previousSessionIds: ['old-1'] }]]);

describe('parseCells', () => {
  it('uses the fallback when missing and rejects out-of-range values', () => {
    expect(parseCells(undefined, 80)).toBe(80);
    expect(parseCells('120', 80)).toBe(120);
    expect(parseCells('1', 80)).toBeNull();
    expect(parseCells('501', 80)).toBeNull();
    expect(parseCells('12.5', 80)).toBeNull();
  });
});

describe('parseTerminalMessage', () => {
  it('accepts input and resize', () => {
    expect(parseTerminalMessage({ type: 'input', data: 'hi\r' })).toEqual({ type: 'input', data: 'hi\r' });
    expect(parseTerminalMessage({ type: 'resize', cols: 100, rows: 30 })).toEqual({ type: 'resize', cols: 100, rows: 30 });
  });
  it('rejects anything else', () => {
    expect(parseTerminalMessage(null)).toBeNull();
    expect(parseTerminalMessage({ type: 'input', data: '' })).toBeNull();
    expect(parseTerminalMessage({ type: 'input', data: 'x'.repeat(64 * 1024 + 1) })).toBeNull();
    expect(parseTerminalMessage({ type: 'resize', cols: 100 })).toBeNull();
    expect(parseTerminalMessage({ type: 'exec', cmd: 'rm' })).toBeNull();
  });
});

describe('GET /api/v1/sessions/:id/terminal', () => {
  it('says disabled without a token, even with no header', async () => {
    const { app } = setup({ token: null });
    const res = await app.request('/api/v1/sessions/sess-1/terminal');
    expect(await res.json()).toEqual({ available: false, reason: 'disabled' });
  });
  it('refuses a missing or wrong token', async () => {
    const { app } = setup();
    expect((await app.request('/api/v1/sessions/sess-1/terminal')).status).toBe(401);
    const wrong = await app.request('/api/v1/sessions/sess-1/terminal', { headers: { [CONTROL_TOKEN_HEADER]: 'x'.repeat(32) } });
    expect(wrong.status).toBe(401);
  });
  it('is available for a tagged session, not_in_tmux for others', async () => {
    const { app } = setup();
    const yes = await app.request('/api/v1/sessions/sess-1/terminal', { headers: auth });
    expect(await yes.json()).toEqual({ available: true });
    const no = await app.request('/api/v1/sessions/sess-2/terminal', { headers: auth });
    expect(await no.json()).toEqual({ available: false, reason: 'not_in_tmux' });
  });
  // WHY: after /clear the same claude runs a new session id; its old session must lead to it.
  it('says moved, with the session the claude runs now, for a session its pane ran earlier', async () => {
    const { app } = setup({ listPanes: movedPanes });
    const res = await app.request('/api/v1/sessions/old-1/terminal', { headers: auth });
    expect(await res.json()).toEqual({ available: false, reason: 'moved', movedTo: 'sess-1' });
  });
  it('rejects a bad session id', async () => {
    const { app } = setup();
    expect((await app.request('/api/v1/sessions/a%20b/terminal', { headers: auth })).status).toBe(400);
  });
});

describe('GET /api/v1/sessions/:id/terminal/stream', () => {
  it('is 403 when control is off and 404 for a session not in tmux', async () => {
    expect((await setup({ token: null }).app.request('/api/v1/sessions/sess-1/terminal/stream')).status).toBe(403);
    expect((await setup().app.request('/api/v1/sessions/sess-2/terminal/stream', { headers: auth })).status).toBe(404);
  });
  it('is 400 for a bad size and 503 without node-pty', async () => {
    expect((await setup().app.request('/api/v1/sessions/sess-1/terminal/stream?cols=1', { headers: auth })).status).toBe(400);
    const noPty = setup({ loadSpawn: async () => { throw new Error('no module'); } });
    expect((await noPty.app.request('/api/v1/sessions/sess-1/terminal/stream', { headers: auth })).status).toBe(503);
  });
  it('attaches a tmux client and streams ready, output and exit', async () => {
    const { app, pty, spawn, hub } = setup();
    const res = await app.request('/api/v1/sessions/sess-1/terminal/stream?cols=100&rows=30', { headers: auth });
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
    expect(spawn.mock.calls[0][0]).toBe('tmux');
    expect(spawn.mock.calls[0][1]).toEqual(['-L', 'agenthive', 'attach-session', '-t', '=claude-w-1']);
    expect(spawn.mock.calls[0][2]).toMatchObject({ cols: 100, rows: 30 });
    expect(spawn.mock.calls[0][2].env.TMUX).toBeUndefined();
    pty.emit('hello\r\n');
    pty.exit(0);
    const text = await res.text();
    expect(text).toContain(`event: ready\ndata: {"terminalId":"${TERMINAL_ID}"}`);
    expect(text).toContain('event: output\ndata: "hello\\r\\n"');
    expect(text).toContain('event: exit\ndata: {"exitCode":0}');
    expect(hub.size()).toBe(0);
    expect(pty.killed).toBe(false);
  });
  it('kills only the tmux client when the browser leaves', async () => {
    const { app, pty, spawn, hub } = setup();
    const controller = new AbortController();
    const res = await app.request('/api/v1/sessions/sess-1/terminal/stream', { headers: auth, signal: controller.signal });
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
    expect(hub.size()).toBe(1);
    await res.body?.cancel();
    await vi.waitFor(() => expect(pty.killed).toBe(true));
    expect(hub.size()).toBe(0);
  });
});

describe('GET /api/v1/sessions/:id/shell/stream', () => {
  it('refuses without control, with a bad id or size, and for a session without a directory', async () => {
    expect((await setup({ token: null }).app.request('/api/v1/sessions/sess-1/shell/stream')).status).toBe(403);
    expect((await setup().app.request('/api/v1/sessions/sess-1/shell/stream')).status).toBe(401);
    expect((await setup().app.request('/api/v1/sessions/a%20b/shell/stream', { headers: auth })).status).toBe(400);
    expect((await setup().app.request('/api/v1/sessions/sess-1/shell/stream?rows=999', { headers: auth })).status).toBe(400);
    const noDir = await setup().app.request('/api/v1/sessions/sess-2/shell/stream', { headers: auth });
    expect(noDir.status).toBe(404);
    expect(await noDir.json()).toEqual({ error: 'The session has no directory' });
  });
  it('starts no shell when node-pty is missing, and is 502 when tmux fails', async () => {
    const noPty = setup({ loadSpawn: async () => { throw new Error('no module'); } });
    expect((await noPty.app.request('/api/v1/sessions/sess-1/shell/stream', { headers: auth })).status).toBe(503);
    expect(noPty.ensureShell).not.toHaveBeenCalled();
    const tmuxDown = setup({ ensureShell: async () => { throw new Error('tmux'); } });
    expect((await tmuxDown.app.request('/api/v1/sessions/sess-1/shell/stream', { headers: auth })).status).toBe(502);
  });
  it('starts the shell at the view size, then attaches to it', async () => {
    const { app, pty, spawn, ensureShell } = setup();
    const res = await app.request('/api/v1/sessions/sess-1/shell/stream?cols=100&rows=30', { headers: auth });
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
    expect(ensureShell).toHaveBeenCalledWith(SHELL_TARGET, { cols: 100, rows: 30 });
    expect(spawn.mock.calls[0][1]).toEqual(['-L', 'agenthive', 'attach-session', '-t', '=shell-sess-1']);
    pty.exit(0);
    expect(await res.text()).toContain(`event: ready\ndata: {"terminalId":"${TERMINAL_ID}"}`);
  });
});

describe('POST /api/v1/terminal/:terminalId', () => {
  it('types keys and resizes an open terminal', async () => {
    const { app, pty, hub } = setup();
    hub.add(pty);
    const post = (body: unknown) => app.request(`/api/v1/terminal/${TERMINAL_ID}`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    expect((await post({ type: 'input', data: 'y\r' })).status).toBe(200);
    expect((await post({ type: 'resize', cols: 90, rows: 20 })).status).toBe(200);
    expect(pty.write).toHaveBeenCalledWith('y\r');
    expect(pty.resize).toHaveBeenCalledWith(90, 20);
  });
  it('refuses no token, a bad message and an unknown terminal', async () => {
    const { app } = setup();
    const url = `/api/v1/terminal/${TERMINAL_ID}`;
    const body = JSON.stringify({ type: 'input', data: 'x' });
    expect((await app.request(url, { method: 'POST', body })).status).toBe(401);
    expect((await app.request(url, { method: 'POST', headers: auth, body: '{"type":"nope"}' })).status).toBe(400);
    expect((await app.request(url, { method: 'POST', headers: auth, body })).status).toBe(404);
    expect((await app.request('/api/v1/terminal/not-a-uuid', { method: 'POST', headers: auth, body })).status).toBe(400);
  });
});

describe('GET /api/v1/dirs', () => {
  it('refuses without control', async () => {
    expect((await setup({ token: null }).app.request('/api/v1/dirs?path=~/dev', { headers: auth })).status).toBe(403);
    expect((await setup().app.request('/api/v1/dirs?path=~/dev')).status).toBe(401);
  });
  it('lists the subfolders of a folder, and says why it cannot', async () => {
    const { app } = setup();
    const res = await app.request(`/api/v1/dirs?path=${encodeURIComponent('~/dev')}`, { headers: auth });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ dir: '/h/dev', parent: '/h', home: '/h', dirs: ['app', 'web'], truncated: false });
    const gone = await app.request('/api/v1/dirs?path=/nope', { headers: auth });
    expect(gone.status).toBe(404);
    expect(await gone.json()).toEqual({ error: 'No such directory: /nope' });
  });
});

describe('POST /api/v1/dirs', () => {
  const post = (app: ReturnType<typeof setup>['app'], body: unknown, headers: Record<string, string> = auth) =>
    app.request('/api/v1/dirs', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  it('creates nothing without control or without a body', async () => {
    const off = setup({ token: null });
    expect((await post(off.app, { path: '~/dev', name: 'new' })).status).toBe(403);
    const on = setup();
    expect((await post(on.app, { path: '~/dev', name: 'new' }, {})).status).toBe(401);
    expect((await post(on.app, null)).status).toBe(400);
    expect(on.createDir).not.toHaveBeenCalled();
  });
  it('creates the folder, and says why it cannot', async () => {
    const { app, createDir } = setup();
    const res = await post(app, { path: '~/dev', name: 'new' });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ name: 'new' });
    expect(createDir).toHaveBeenCalledWith('~/dev', 'new');
    const taken = await post(app, { path: '~/dev', name: 'web' });
    expect(taken.status).toBe(409);
    expect(await taken.json()).toEqual({ error: '"web" already exists' });
  });
});

describe('POST /api/v1/agents', () => {
  const post = (app: ReturnType<typeof setup>['app'], body: unknown, headers: Record<string, string> = auth) =>
    app.request('/api/v1/agents', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  it('refuses without control, and says why a profile or directory is wrong', async () => {
    expect((await post(setup({ token: null }).app, { profile: 'personal', cwd: '/work/app' })).status).toBe(403);
    expect((await post(setup().app, { profile: 'personal', cwd: '/work/app' }, {})).status).toBe(401);
    const badDir = await post(setup().app, { profile: 'personal', cwd: '/nope' });
    expect(badDir.status).toBe(400);
    expect(await badDir.json()).toEqual({ error: 'No such directory: /nope' });
    expect((await post(setup().app, { profile: 'other', cwd: '/work/app' })).status).toBe(400);
    expect((await post(setup().app, { profile: 'personal', cwd: '/work/app', cols: 1 })).status).toBe(400);
  });
  it('starts claude at the given size and gives its tmux session name', async () => {
    const { app, startAgent } = setup();
    const res = await post(app, { profile: 'personal', cwd: '/work/app', cols: 100, rows: 30 });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ name: 'claude-app-ab12' });
    expect(startAgent).toHaveBeenCalledWith(AGENT_TARGET, { cols: 100, rows: 30 });
  });
  it('starts claude with the task and the model, and starts nothing for an unknown model', async () => {
    const { app, startAgent } = setup();
    expect((await post(app, { profile: 'personal', cwd: '/work/app', model: 'gpt' })).status).toBe(400);
    expect(startAgent).not.toHaveBeenCalled();
    await post(app, { profile: 'personal', cwd: '/work/app', model: 'sonnet', prompt: 'fix the bug;' });
    expect(startAgent).toHaveBeenCalledWith({ ...AGENT_TARGET, model: 'sonnet', prompt: 'fix the bug;' }, { cols: 120, rows: 32 });
  });
  it('starts nothing without node-pty, and is 502 when tmux fails', async () => {
    const noPty = setup({ loadSpawn: async () => { throw new Error('no module'); } });
    expect((await post(noPty.app, { profile: 'personal', cwd: '/work/app' })).status).toBe(503);
    expect(noPty.startAgent).not.toHaveBeenCalled();
    const tmuxDown = setup({ startAgent: async () => { throw new Error('tmux'); } });
    expect((await post(tmuxDown.app, { profile: 'personal', cwd: '/work/app' })).status).toBe(502);
  });
});

describe('GET /api/v1/agents/:name', () => {
  const status = async (name: string, deps: Partial<TerminalDeps> = {}) =>
    setup(deps).app.request(`/api/v1/agents/${name}`, { headers: auth });

  it('gives the session id once the hook tagged the pane, and ready once the DB has it', async () => {
    expect(await (await status('claude-w-1')).json()).toEqual({ running: true, sessionId: 'sess-1', ready: true });
    expect(await (await status('claude-app-ab12')).json()).toEqual({ running: true, sessionId: null, ready: false });
    expect(await (await status('claude-gone-0000')).json()).toEqual({ running: false, sessionId: null, ready: false });
    const noRow = await status('claude-w-1', { sessionKnown: () => false });
    expect(await noRow.json()).toEqual({ running: true, sessionId: 'sess-1', ready: false });
  });
  it('gives the folder of the tagged pane, for the top bar of the New agent page', async () => {
    const withCwd = { listPanes: async () => new Map([['sess-1', { paneId: '%1', tmuxSession: 'claude-w-1', createdAtMs: 0, previousSessionIds: [], cwd: '/work/app' }]]) };
    expect(await (await status('claude-w-1', withCwd)).json()).toEqual({ running: true, sessionId: 'sess-1', ready: true, cwd: '/work/app' });
  });
  it('refuses a name that is not a claude tmux session, and no token', async () => {
    expect((await status('shell-sess-1')).status).toBe(400);
    expect((await setup().app.request('/api/v1/agents/claude-w-1')).status).toBe(401);
  });
});

describe('GET /api/v1/agents/:name/stream', () => {
  it('attaches to the tmux session by name', async () => {
    const { app, pty, spawn } = setup();
    const res = await app.request('/api/v1/agents/claude-app-ab12/stream?cols=100&rows=30', { headers: auth });
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
    expect(spawn.mock.calls[0][1]).toEqual(['-L', 'agenthive', 'attach-session', '-t', '=claude-app-ab12']);
    pty.exit(0);
    expect(await res.text()).toContain('event: ready');
  });
  it('is 404 for a claude that ended, 400 for a shell name, 401 without a token', async () => {
    expect((await setup().app.request('/api/v1/agents/claude-gone-0000/stream', { headers: auth })).status).toBe(404);
    expect((await setup().app.request('/api/v1/agents/shell-sess-1/stream', { headers: auth })).status).toBe(400);
    expect((await setup().app.request('/api/v1/agents/claude-w-1/stream')).status).toBe(401);
  });
});

describe('POST /api/v1/shells', () => {
  const post = (app: ReturnType<typeof setup>['app'], body: unknown, headers: Record<string, string> = auth) =>
    app.request('/api/v1/shells', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  it('refuses without control, and says why a profile, directory or size is wrong', async () => {
    expect((await post(setup({ token: null }).app, { profile: 'personal', cwd: '/work/app' })).status).toBe(403);
    expect((await post(setup().app, { profile: 'personal', cwd: '/work/app' }, {})).status).toBe(401);
    const badDir = await post(setup().app, { profile: 'personal', cwd: '/nope' });
    expect(badDir.status).toBe(400);
    expect(await badDir.json()).toEqual({ error: 'No such directory: /nope' });
    expect((await post(setup().app, { profile: 'other', cwd: '/work/app' })).status).toBe(400);
    expect((await post(setup().app, { profile: 'personal', cwd: '/work/app', rows: 501 })).status).toBe(400);
  });
  it('starts the shell at the given size and gives its tmux session name', async () => {
    const { app, ensureShell, startAgent } = setup();
    const res = await post(app, { profile: 'personal', cwd: '/work/app', cols: 100, rows: 30 });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ name: 'term-app-ab12' });
    expect(ensureShell).toHaveBeenCalledWith(NEW_SHELL_TARGET, { cols: 100, rows: 30 });
    expect(startAgent).not.toHaveBeenCalled();
  });
  it('starts nothing without node-pty, and is 502 when tmux fails', async () => {
    const noPty = setup({ loadSpawn: async () => { throw new Error('no module'); } });
    expect((await post(noPty.app, { profile: 'personal', cwd: '/work/app' })).status).toBe(503);
    expect(noPty.ensureShell).not.toHaveBeenCalled();
    const tmuxDown = setup({ ensureShell: async () => { throw new Error('tmux'); } });
    expect((await post(tmuxDown.app, { profile: 'personal', cwd: '/work/app' })).status).toBe(502);
  });
});

describe('GET /api/v1/shells', () => {
  it('lists the running shells, and only with the token', async () => {
    const res = await setup().app.request('/api/v1/shells', { headers: auth });
    expect(await res.json()).toEqual({ shells: [{ name: 'term-app-ab12', startDir: '/work/app', currentDir: '/work/app/src' }] });
    expect((await setup().app.request('/api/v1/shells')).status).toBe(401);
    expect((await setup({ token: null }).app.request('/api/v1/shells', { headers: auth })).status).toBe(403);
  });
});

describe('GET /api/v1/shells/:name/stream', () => {
  it('attaches to the shell by name', async () => {
    const { app, pty, spawn } = setup();
    const res = await app.request('/api/v1/shells/term-app-ab12/stream?cols=100&rows=30', { headers: auth });
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
    expect(spawn.mock.calls[0][1]).toEqual(['-L', 'agenthive', 'attach-session', '-t', '=term-app-ab12']);
    pty.exit(0);
    expect(await res.text()).toContain('event: ready');
  });
  it('is 404 for a shell that ended, 400 for a claude or session shell name, 401 without a token', async () => {
    expect((await setup().app.request('/api/v1/shells/term-gone-0000/stream', { headers: auth })).status).toBe(404);
    expect((await setup().app.request('/api/v1/shells/claude-w-1/stream', { headers: auth })).status).toBe(400);
    expect((await setup().app.request('/api/v1/shells/shell-sess-1/stream', { headers: auth })).status).toBe(400);
    expect((await setup().app.request('/api/v1/shells/term-app-ab12/stream')).status).toBe(401);
  });
});

describe('POST /api/v1/shells/:name/close', () => {
  const close = (name: string, headers: Record<string, string> = auth, deps: Partial<TerminalDeps> = {}) => {
    const routes = setup(deps);
    return { routes, res: routes.app.request(`/api/v1/shells/${name}/close`, { method: 'POST', headers }) };
  };

  it('kills the shell by name', async () => {
    const { routes, res } = close('term-app-ab12');
    expect(await (await res).json()).toEqual({ closed: true });
    expect(routes.closeShell).toHaveBeenCalledWith('term-app-ab12');
  });
  it('is 404 for a shell that ended', async () => {
    const { res } = close('term-gone-0000');
    expect((await res).status).toBe(404);
  });
  it('never kills a claude or a session shell, and refuses no token or control off', async () => {
    for (const name of ['claude-w-1', 'shell-sess-1']) {
      const { routes, res } = close(name);
      expect((await res).status).toBe(400);
      expect(routes.closeShell).not.toHaveBeenCalled();
    }
    expect((await close('term-app-ab12', {}).res).status).toBe(401);
    expect((await close('term-app-ab12', auth, { token: null }).res).status).toBe(403);
  });
});

describe('POST /api/v1/sessions/:id/end', () => {
  const end = (id: string, headers: Record<string, string> = auth, deps: Partial<TerminalDeps> = {}) => {
    const routes = setup(deps);
    return { routes, res: routes.app.request(`/api/v1/sessions/${id}/end`, { method: 'POST', headers }) };
  };

  it('ends the claude pane of the session and its shell', async () => {
    const { routes, res } = end('sess-1');
    expect(await (await res).json()).toEqual({ ended: true, forced: false });
    expect(routes.endSession).toHaveBeenCalledWith({ paneId: '%1', tmuxSession: 'claude-w-1', shellSession: 'shell-sess-1' });
  });
  it('says when claude had to be killed', async () => {
    const { res } = end('sess-1', auth, { endSession: async () => ({ forced: true }) });
    expect(await (await res).json()).toEqual({ ended: true, forced: true });
  });
  it('refuses no token, control off, a bad id, and a session not in tmux', async () => {
    expect((await end('sess-1', {}).res).status).toBe(401);
    expect((await end('sess-1', auth, { token: null }).res).status).toBe(403);
    expect((await end('a%20b').res).status).toBe(400);
    const notInTmux = end('sess-2');
    expect((await notInTmux.res).status).toBe(404);
    expect(notInTmux.routes.endSession).not.toHaveBeenCalled();
  });
});


describe('POST /api/v1/sessions/:id/delete', () => {
  const del = (id: string, headers: Record<string, string> = auth, deps: Partial<TerminalDeps> = {}) => {
    const routes = setup(deps);
    return { routes, res: routes.app.request(`/api/v1/sessions/${id}/delete`, { method: 'POST', headers }) };
  };

  it('ends the claude of a session in tmux first, then deletes the session', async () => {
    const { routes, res } = del('sess-1');
    expect(await (await res).json()).toEqual({ deleted: true, sessions: 2 });
    expect(routes.deleteRefusal).toHaveBeenCalledWith('sess-1', false);
    expect(routes.endSession).toHaveBeenCalledWith({ paneId: '%1', tmuxSession: 'claude-w-1', shellSession: 'shell-sess-1' });
    expect(routes.endSession.mock.invocationCallOrder[0]).toBeLessThan(routes.deleteSession.mock.invocationCallOrder[0]);
  });

  it('checks for a claude outside tmux only when no claude of agenthive tmux runs it or ran it, and closes its shell', async () => {
    const notInTmux = del('sess-2');
    expect((await notInTmux.res).status).toBe(200);
    expect(notInTmux.routes.deleteRefusal).toHaveBeenCalledWith('sess-2', true);
    expect(notInTmux.routes.endSession).not.toHaveBeenCalled();
    expect(notInTmux.routes.closeShell).toHaveBeenCalledWith('shell-sess-2');
    const moved = del('old-1', auth, { listPanes: movedPanes });
    expect((await moved.res).status).toBe(200);
    expect(moved.routes.deleteRefusal).toHaveBeenCalledWith('old-1', false);
  });

  it('passes on a refusal and ends or deletes nothing', async () => {
    const refusal = { error: 'A claude outside agenthive tmux may still write this session.', status: 409 as const };
    const { routes, res } = del('sess-1', auth, { deleteRefusal: () => refusal });
    const answer = await res;
    expect(answer.status).toBe(409);
    expect(await answer.json()).toEqual({ error: refusal.error });
    expect(routes.endSession).not.toHaveBeenCalled();
    expect(routes.deleteSession).not.toHaveBeenCalled();
    expect((await del('sess-9').res).status).toBe(404);
  });

  it('says why the files could not be deleted', async () => {
    const { res } = del('sess-2', auth, { deleteSession: () => { throw new Error('EACCES: permission denied'); } });
    const answer = await res;
    expect(answer.status).toBe(500);
    expect((await answer.json()).error).toBe('Could not delete the session: EACCES: permission denied');
  });

  it('refuses no token, control off and a bad id', async () => {
    expect((await del('sess-1', {}).res).status).toBe(401);
    expect((await del('sess-1', auth, { token: null }).res).status).toBe(403);
    const bad = del('a%20b');
    expect((await bad.res).status).toBe(400);
    expect(bad.routes.deleteSession).not.toHaveBeenCalled();
  });
});

describe('POST /api/v1/sessions/:id/jobs/cancel', () => {
  const cancel = (id: string, body: unknown, headers: Record<string, string> = auth, deps: Partial<TerminalDeps> = {}) => {
    const routes = setup(deps);
    const init = { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    return { routes, res: routes.app.request(`/api/v1/sessions/${id}/jobs/cancel`, init) };
  };

  it('types the stop request of the job from the DB into the session pane', async () => {
    const { routes, res } = cancel('sess-1', { key: 'toolu_cron' });
    expect(await (await res).json()).toEqual({ sent: true });
    expect(routes.runningJobs).toHaveBeenCalledWith('sess-1', undefined);
    expect(routes.sendStopRequest).toHaveBeenCalledWith('%1', 'From the AgentHive Jobs tab: delete cron job 4ec6ea4e with CronDelete.');
  });
  it('passes on why nothing was typed', async () => {
    const { res } = cancel('sess-1', { key: 'toolu_cron' }, auth, { sendStopRequest: async () => ({ error: 'The prompt box has text' }) });
    const answer = await res;
    expect(answer.status).toBe(409);
    expect(await answer.json()).toEqual({ error: 'The prompt box has text' });
  });
  it('refuses a job that ended, a job with no id yet, and a bad key', async () => {
    for (const [key, status] of [['toolu_gone', 409], ['toolu_new', 409], ['a b', 400], [42, 400]] as const) {
      const { routes, res } = cancel('sess-1', { key });
      expect((await res).status).toBe(status);
      expect(routes.sendStopRequest).not.toHaveBeenCalled();
    }
  });
  it('refuses no token, control off, a bad id, and a session not in tmux', async () => {
    expect((await cancel('sess-1', { key: 'toolu_cron' }, {}).res).status).toBe(401);
    expect((await cancel('sess-1', { key: 'toolu_cron' }, auth, { token: null }).res).status).toBe(403);
    expect((await cancel('a%20b', { key: 'toolu_cron' }).res).status).toBe(400);
    const notInTmux = cancel('sess-2', { key: 'toolu_cron' });
    expect((await notInTmux.res).status).toBe(404);
    expect(notInTmux.routes.sendStopRequest).not.toHaveBeenCalled();
  });
});

describe('POST /api/v1/sessions/:id/answer', () => {
  const SIGNATURE = '0123456789abcdef';
  const answer = (id: string, body: unknown, headers: Record<string, string> = auth, deps: Partial<TerminalDeps> = {}) => {
    const routes = setup(deps);
    const init = { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    return { routes, res: routes.app.request(`/api/v1/sessions/${id}/answer`, init) };
  };

  it('answers the dialog in the session pane, with the text when there is one', async () => {
    const { routes, res } = answer('sess-1', { signature: SIGNATURE, key: '3', text: 'Run the unit tests only' });
    expect(await (await res).json()).toEqual({ sent: true });
    expect(routes.answerDialog).toHaveBeenCalledWith('sess-1', '%1', { signature: SIGNATURE, key: '3', text: 'Run the unit tests only' });
    const keyOnly = answer('sess-1', { signature: SIGNATURE, key: '1' });
    await keyOnly.res;
    expect(keyOnly.routes.answerDialog).toHaveBeenCalledWith('sess-1', '%1', { signature: SIGNATURE, key: '1' });
  });
  it('passes on why nothing was typed', async () => {
    const { res } = answer('sess-1', { signature: SIGNATURE, key: '1' }, auth, { answerDialog: async () => ({ error: 'The dialog changed.' }) });
    const reply = await res;
    expect(reply.status).toBe(409);
    expect(await reply.json()).toEqual({ error: 'The dialog changed.' });
  });
  it('refuses a bad signature, key or text', async () => {
    for (const body of [
      { signature: 'abc', key: '1' },
      { signature: SIGNATURE, key: 'Enter' },
      { signature: SIGNATURE, key: '3', text: 'two\nlines' },
      { signature: SIGNATURE, key: '3', text: '' },
      { signature: SIGNATURE, key: '3', text: 'x'.repeat(2001) },
    ]) {
      const { routes, res } = answer('sess-1', body);
      expect((await res).status).toBe(400);
      expect(routes.answerDialog).not.toHaveBeenCalled();
    }
  });
  it('refuses no token, control off, a bad id, and a session not in tmux', async () => {
    const body = { signature: SIGNATURE, key: '1' };
    expect((await answer('sess-1', body, {}).res).status).toBe(401);
    expect((await answer('sess-1', body, auth, { token: null }).res).status).toBe(403);
    expect((await answer('a%20b', body).res).status).toBe(400);
    const notInTmux = answer('sess-2', body);
    expect((await notInTmux.res).status).toBe(404);
    expect(notInTmux.routes.answerDialog).not.toHaveBeenCalled();
  });
});

describe('GET /api/v1/sessions/:id/continue', () => {
  const get = (id: string, headers: Record<string, string> = auth, overrides: Partial<TerminalDeps> = {}) =>
    setup(overrides).app.request(`/api/v1/sessions/${id}/continue`, { headers });

  it('gives the folder, and whether the session can resume or why not', async () => {
    expect(await (await get('old-1')).json()).toEqual({ cwd: '/work/app', resumable: true });
    expect(await (await get('old-2')).json()).toEqual({
      cwd: '/work/app',
      resumable: false,
      reason: 'The session looks live in another terminal.',
    });
  });
  it('passes on why nothing can start, and refuses a session that runs in tmux', async () => {
    const gone = await get('gone-1');
    expect(gone.status).toBe(409);
    expect(await gone.json()).toEqual({ error: 'The session folder no longer exists: /work/old' });
    expect((await get('nope')).status).toBe(404);
    expect((await get('sess-1')).status).toBe(409);
  });
  it('refuses a session whose claude runs another session now, and names that session', async () => {
    const moved = await get('old-1', auth, { listPanes: movedPanes });
    expect(moved.status).toBe(409);
    expect(await moved.json()).toEqual({
      error: 'The claude of this session runs another session now: open its terminal',
      movedTo: 'sess-1',
    });
  });
  it('refuses no token, control off, and a bad id', async () => {
    expect((await get('old-1', {})).status).toBe(401);
    expect((await get('old-1', auth, { token: null })).status).toBe(403);
    expect((await get('a%20b')).status).toBe(400);
  });
});

describe('POST /api/v1/sessions/:id/continue', () => {
  const post = (id: string, body: unknown, headers: Record<string, string> = auth, overrides: Partial<TerminalDeps> = {}) => {
    const routes = setup(overrides);
    const res = routes.app.request(`/api/v1/sessions/${id}/continue`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { routes, res };
  };

  it('resumes the session in its folder with its profile', async () => {
    const { routes, res } = post('old-1', { mode: 'resume', cols: 100, rows: 30 });
    const answer = await res;
    expect(answer.status).toBe(201);
    expect(await answer.json()).toEqual({ name: 'claude-app-cd34' });
    expect(routes.startAgent).toHaveBeenCalledWith(
      { name: 'claude-app-cd34', cwd: '/work/app', configDir: '/h/.claude-personal', resume: 'old-1' },
      { cols: 100, rows: 30 },
    );
  });
  // WHY: the bug was a second claude with --resume for a session whose claude
  // still ran in tmux under a new id (after /clear).
  it('starts no second claude for a session whose claude runs another session now', async () => {
    for (const mode of ['resume', 'new']) {
      const { routes, res } = post('old-1', { mode }, auth, { listPanes: movedPanes });
      expect((await res).status).toBe(409);
      expect(routes.startAgent).not.toHaveBeenCalled();
    }
  });
  it('starts a new claude without --resume', async () => {
    const { routes, res } = post('old-2', { mode: 'new' });
    expect((await res).status).toBe(201);
    expect(routes.startAgent).toHaveBeenCalledWith(
      { name: 'claude-app-cd34', cwd: '/work/app', configDir: '/h/.claude-personal' },
      { cols: 120, rows: 32 },
    );
  });
  it('refuses a resume that is blocked, and says why', async () => {
    const { routes, res } = post('old-2', { mode: 'resume' });
    const answer = await res;
    expect(answer.status).toBe(409);
    expect(await answer.json()).toEqual({ error: 'The session looks live in another terminal.' });
    expect(routes.startAgent).not.toHaveBeenCalled();
  });
  it('refuses a bad mode or size, no token, a session in tmux, and a session without a folder', async () => {
    for (const [id, body, status] of [
      ['old-1', { mode: 'fork' }, 400],
      ['old-1', { mode: 'new', cols: 1 }, 400],
      ['sess-1', { mode: 'new' }, 409],
      ['gone-1', { mode: 'new' }, 409],
    ] as const) {
      const { routes, res } = post(id, body);
      expect((await res).status).toBe(status);
      expect(routes.startAgent).not.toHaveBeenCalled();
    }
    expect((await post('old-1', { mode: 'new' }, {}).res).status).toBe(401);
  });
  it('starts nothing without node-pty, and is 502 when tmux fails', async () => {
    const noPty = post('old-1', { mode: 'resume' }, auth, { loadSpawn: async () => { throw new Error('no module'); } });
    expect((await noPty.res).status).toBe(503);
    expect(noPty.routes.startAgent).not.toHaveBeenCalled();
    const tmuxDown = post('old-1', { mode: 'resume' }, auth, { startAgent: async () => { throw new Error('tmux'); } });
    expect((await tmuxDown.res).status).toBe(502);
  });
});
