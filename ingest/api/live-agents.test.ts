/**
 * Live agents API tests
 *
 * WHY: the Hive draws only what this endpoint returns. It must list live
 * root sessions only, honor the profile filter, and carry the current tool,
 * the skills since the last compaction and the live workers.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdirSync, rmSync, writeFileSync } from 'fs';
import { randomUUID } from 'crypto';
import { tmpdir } from 'os';
import { join } from 'path';

const PROFILES = [
  { name: 'personal', root: '/home/u/.claude-personal/projects' },
  { name: 'org', root: '/home/u/.claude/projects' },
];

vi.mock('../config', () => ({
  getConfig: () => ({ profiles: new Map([['claude-code', PROFILES]]) }),
}));

import { closeDatabase, getDatabase, initSchema, openDatabase } from '../db/index.js';
import { listLiveAgents } from './live-agents.js';
import { insertFactoryItem, setPlanRepos } from '../db/factory-items.js';
import { nextCronMs, parseCron, type CronFields } from '../providers/claude-code/cron.js';

const NOW = Date.parse('2026-11-11T12:00:00.000Z');
const minutesAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();
/** Panes for session ids; createdAtMs is the claude process start. */
const paneMap = (ids: string[], createdAtMs = 0) =>
  new Map(ids.map((id, i) => [id, { paneId: `%${i}`, tmuxSession: `claude-${id}`, createdAtMs, previousSessionIds: [] }]));

describe('listLiveAgents', () => {
  // A file in the temp dir: openDatabase creates its directory without waiting.
  const dbPath = join(tmpdir(), `live-agents-${randomUUID()}.db`);
  // A transcript whose claude exited a minute ago: cost-state, then a metadata record.
  const closedDir = join(tmpdir(), `live-agents-${randomUUID()}`);
  const closedFile = join(closedDir, 'closed.jsonl');

  beforeAll(() => {
    openDatabase({ path: dbPath });
    initSchema();
    const db = getDatabase();
    const session = db.prepare(`INSERT INTO sessions (id, source, project, name, status, file_path, ended_at,
      relationship_type, root_session_id, git_branch, user_message_count)
      VALUES (?, 'claude-code', ?, ?, 'active', ?, ?, ?, ?, 'main', 3)`);
    session.run('busy', '/work/app', 'build it', '/home/u/.claude-personal/projects/-work-app/busy.jsonl', minutesAgo(1), 'root', null);
    session.run('old', '/work/old', 'old one', '/home/u/.claude-personal/projects/-work-old/old.jsonl', minutesAgo(30), 'root', null);
    session.run('org-1', '/work/org', 'org work', '/home/u/.claude/projects/-work-org/org-1.jsonl', minutesAgo(2), 'root', null);
    mkdirSync(closedDir, { recursive: true });
    writeFileSync(closedFile, ['{"type":"assistant"}', '{"type":"cost-state"}', '{"type":"file-history-snapshot"}', ''].join('\n'));
    session.run('closed', '/work/app', 'closed one', closedFile, minutesAgo(1), 'root', null);
    session.run('worker-1', '/work/app', 'find the flaky test', '/home/u/.claude-personal/projects/-work-app/busy/subagents/agent-1.jsonl', minutesAgo(1), 'subagent', 'busy');
    // A worker that gave its final reply: done, its bee flies home.
    session.run('worker-done', '/work/app', 'read the docs', '/home/u/.claude-personal/projects/-work-app/busy/subagents/agent-2.jsonl', minutesAgo(1), 'subagent', 'busy');
    // A worker that ended with a tool call and wrote nothing for 5 minutes: done.
    session.run('worker-idle', '/work/app', 'hand back', '/home/u/.claude-personal/projects/-work-app/busy/subagents/agent-3.jsonl', minutesAgo(5), 'subagent', 'busy');

    const message = db.prepare(`INSERT INTO messages (id, session_id, ordinal, role, content, timestamp, model, token_usage_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    message.run('busy-0', 'busy', 0, 'user', 'build it', minutesAgo(5), '', '');
    message.run('busy-1', 'busy', 1, 'assistant', '', minutesAgo(4), 'claude-opus-5-5', '');
    message.run('busy-2', 'busy', 2, 'system', 'Context compacted at line 40. Truncated UUIDs: ', minutesAgo(3), '', '');
    message.run('busy-3', 'busy', 3, 'assistant', '', minutesAgo(0.5), 'claude-opus-5-5',
      JSON.stringify({ inputTokens: 10, cacheReadTokens: 2000, outputTokens: 300 }));
    message.run('org-0', 'org-1', 0, 'assistant', 'done', minutesAgo(2), 'claude-sonnet-5-5', '');
    message.run('w1-0', 'worker-1', 0, 'user', 'find the flaky test', minutesAgo(1), '', '');
    message.run('w2-0', 'worker-done', 0, 'assistant', 'here is the summary', minutesAgo(1), 'claude-opus-5-5', '');

    const call = db.prepare(`INSERT INTO tool_calls (session_id, message_ordinal, tool_id, name, input_json, status)
      VALUES (?, ?, ?, ?, ?, ?)`);
    call.run('busy', 1, 'skill-old', 'Skill', JSON.stringify({ skill: 'before-compaction' }), 'success');
    call.run('busy', 3, 'skill-new', 'Skill', JSON.stringify({ skill: 'code-context' }), 'success');
    call.run('busy', 3, 'dd', 'mcp__datadog__search_datadog_logs', JSON.stringify({ query: 'error' }), 'pending');

    // org-1 finished its turn 2 minutes ago with work going on: one job ended,
    // one was stopped with TaskStop, one still runs, and a /loop wake-up in 5 minutes.
    const result = db.prepare('INSERT INTO tool_result_events (tool_call_id, timestamp, content) VALUES (?, ?, ?)');
    const job = (toolId: string, taskId: string, ...notes: string[]) => {
      const id = call.run('org-1', 0, toolId, 'Bash', JSON.stringify({ command: 'x', run_in_background: true }), 'success').lastInsertRowid;
      result.run(id, minutesAgo(2), `Command running in background with ID: ${taskId}.`);
      for (const note of notes) result.run(id, minutesAgo(1), note);
    };
    job('bg-done', 't-done', '<task-notification>\n<task-id>t-done</task-id>\n<status>completed</status>\n</task-notification>');
    job('bg-stopped', 't-stop');
    job('bg-running', 't-run');
    call.run('org-1', 0, 'stop', 'TaskStop', JSON.stringify({ task_id: 't-stop' }), 'success');
    call.run('org-1', 0, 'wake', 'ScheduleWakeup', JSON.stringify({ delaySeconds: 420, prompt: 'go on' }), 'success');
    // Two crons: one still runs, one was deleted with CronDelete.
    const cron = (toolId: string, cronId: string) => {
      const id = call.run('org-1', 0, toolId, 'CronCreate', JSON.stringify({ cron: '7 * * * *', prompt: `check ${cronId}` }), 'success').lastInsertRowid;
      result.run(id, minutesAgo(2), `Scheduled recurring job ${cronId} (7 * * * *). Session-only.`);
    };
    cron('cron-live', 'c-live');
    cron('cron-gone', 'c-gone');
    call.run('org-1', 0, 'del', 'CronDelete', JSON.stringify({ id: 'c-gone' }), 'success');
  });

  afterAll(() => {
    closeDatabase();
    for (const suffix of ['', '-shm', '-wal']) rmSync(`${dbPath}${suffix}`, { force: true });
    rmSync(closedDir, { recursive: true, force: true });
  });

  it('gives the loop agent of a work item its item, with where its plan is and its repositories', () => {
    const db = getDatabase();
    const item = {
      id: 'RES-1-ab12', profile: 'personal', key: 'RES-1', title: 'Add a button', link: '', workFolder: '/work',
      folder: '/work/.agenthive-worktrees/RES-1-ab12', branch: 'factory/RES-1-ab12', tmuxSession: 'claude-busy',
      createdAt: minutesAgo(5), planApprovedAt: null, coderRuns: 0,
    };
    insertFactoryItem(db, item);
    try {
      const agents = () => (listLiveAgents(db, NOW, undefined, paneMap(['busy', 'org-1'])) as { agents: Array<{ sessionId: string; factory?: unknown }> }).agents;
      expect(agents().find((agent) => agent.sessionId === 'busy')?.factory).toEqual({
        id: 'RES-1-ab12', key: 'RES-1', title: 'Add a button', plan: 'none', repos: [], rules: [], loops: { planCritic: 0, codeCritic: 0, checkFails: 0 },
      });
      expect(agents().find((agent) => agent.sessionId === 'org-1')).not.toHaveProperty('factory');
      setPlanRepos(db, 'RES-1-ab12', [{ path: 'app', kind: 'existing', url: '' }]);
      expect(agents().find((agent) => agent.sessionId === 'busy')?.factory)
        .toMatchObject({ plan: 'open', repos: [{ path: 'app', kind: 'existing', ready: false }] });
    } finally {
      db.prepare('DELETE FROM factory_item_repos').run();
      db.prepare('DELETE FROM factory_items').run();
    }
  });

  it('lists live root sessions only, with state, tool, skills, workers and tokens', () => {
    const result = listLiveAgents(getDatabase(), NOW);
    if (result === 'unknown') throw new Error('unexpected');
    expect(result.agents.map((a) => a.sessionId).sort()).toEqual(['busy', 'org-1']);

    const busy = result.agents.find((a) => a.sessionId === 'busy')!;
    expect(busy).toMatchObject({
      project: '/work/app',
      profile: 'personal',
      model: 'claude-opus-5-5',
      branch: 'main',
      turns: 3,
      state: 'tool',
      currentTool: { id: 'dd', family: 'MCP', server: 'datadog', input: 'search datadog logs', status: 'pending' },
      skills: ['code-context'],
      workers: 1,
      workerAgents: [{ sessionId: 'worker-1', name: 'find the flaky test', state: 'thinking' }],
      contextTokens: 2010,
      contextWindow: 200_000,
      lastCompactionAt: minutesAgo(3),
      outputTokensLastMinute: 300,
    });
    expect(busy.recentTools.map((t) => t.id)).toEqual(['skill-old', 'skill-new', 'dd']);

    const org = result.agents.find((a) => a.sessionId === 'org-1')!;
    expect(org).toMatchObject({ state: 'waiting', waitingReason: 'turn_done', profile: 'org' });
    expect(busy).toMatchObject({ backgroundJobs: 0, wakeAt: null });
  });

  it('counts the background jobs that still run and the pending /loop wake-up', () => {
    const result = listLiveAgents(getDatabase(), NOW, 'org');
    if (result === 'unknown') throw new Error('unexpected');
    expect(result.agents[0]).toMatchObject({ backgroundJobs: 1, wakeAt: new Date(NOW + 5 * 60_000).toISOString() });
  });

  it('lists the jobs, crons and the /loop wake-up that still run, for the Jobs tab', () => {
    const result = listLiveAgents(getDatabase(), NOW, 'org');
    if (result === 'unknown') throw new Error('unexpected');
    expect(result.agents[0].jobs).toEqual([
      { key: 'bg-running', kind: 'bash', taskId: 't-run', label: 'x', startedAt: minutesAgo(2) },
      { key: 'cron-live', kind: 'cron', taskId: 'c-live', label: 'check c-live', startedAt: minutesAgo(2), schedule: '7 * * * *', recurring: true,
        // Its reply gives no first run, so the next run is the cron time itself.
        nextRunAt: new Date(nextCronMs(parseCron('7 * * * *') as CronFields, NOW) as number).toISOString() },
      { key: 'loop', kind: 'loop', label: 'go on', startedAt: minutesAgo(2), nextRunAt: new Date(NOW + 5 * 60_000).toISOString() },
    ]);
  });

  it('gives each cron and the /loop the time it last ran, from the run messages of the parser', () => {
    const db = getDatabase();
    const message = db.prepare(`INSERT INTO messages (id, session_id, ordinal, role, content, timestamp) VALUES (?, 'org-1', ?, ?, ?, ?)`);
    message.run('org-run-1', 1, 'system', 'Scheduled task ran: c-live', minutesAgo(1.5));
    message.run('org-run-2', 2, 'system', 'Scheduled task ran: w-1 (/loop)', minutesAgo(1.2));
    message.run('org-reply', 3, 'assistant', 'checked', minutesAgo(1));
    try {
      const result = listLiveAgents(db, NOW, 'org');
      if (result === 'unknown') throw new Error('unexpected');
      expect(result.agents[0].jobs.map((job) => [job.key, job.lastRunAt])).toEqual([
        ['bg-running', undefined], ['cron-live', minutesAgo(1.5)], ['loop', minutesAgo(1.2)],
      ]);
    } finally {
      db.prepare(`DELETE FROM messages WHERE id IN ('org-run-1', 'org-run-2', 'org-reply')`).run();
    }
  });

  it('gives a waiting agent the last sentences of its reply in this turn, and a working one none', () => {
    const db = getDatabase();
    db.prepare(`INSERT INTO sessions (id, source, project, name, status, file_path, ended_at, relationship_type)
      VALUES (?, 'claude-code', '/work/reply', ?, 'active', ?, ?, 'root')`)
      .run('replied', 'replied', '/home/u/.claude-personal/projects/-work-reply/replied.jsonl', minutesAgo(1));
    db.prepare(`INSERT INTO sessions (id, source, project, name, status, file_path, ended_at, relationship_type)
      VALUES (?, 'claude-code', '/work/reply', ?, 'active', ?, ?, 'root')`)
      .run('silent', 'silent', '/home/u/.claude-personal/projects/-work-reply/silent.jsonl', minutesAgo(1));
    const message = db.prepare(`INSERT INTO messages (id, session_id, ordinal, role, content, timestamp, is_real_user_input)
      VALUES (?, ?, ?, ?, ?, ?, ?)`);
    message.run('r-0', 'replied', 0, 'user', 'check it', minutesAgo(3), 1);
    message.run('r-1', 'replied', 1, 'assistant', '', minutesAgo(2), 0);
    message.run('r-2', 'replied', 2, 'assistant', 'Line one. Line two.\n\n- Line three! Line four?', minutesAgo(1), 0);
    // An earlier turn has text, this turn has none: no reply to show.
    message.run('s-0', 'silent', 0, 'user', 'first', minutesAgo(5), 1);
    message.run('s-1', 'silent', 1, 'assistant', 'Old answer.', minutesAgo(4), 0);
    message.run('s-2', 'silent', 2, 'user', 'second', minutesAgo(3), 1);
    message.run('s-3', 'silent', 3, 'assistant', '  ', minutesAgo(1), 0);
    try {
      const result = listLiveAgents(db, NOW);
      if (result === 'unknown') throw new Error('unexpected');
      const byId = (id: string) => result.agents.find((a) => a.sessionId === id);
      expect(byId('replied')).toMatchObject({ state: 'waiting', lastReply: 'Line two.\nLine three! Line four?' });
      expect(byId('silent')?.state).toBe('waiting');
      expect(byId('silent')?.lastReply).toBeUndefined();
      expect(byId('busy')?.lastReply).toBeUndefined();
    } finally {
      db.prepare("DELETE FROM messages WHERE session_id IN ('replied', 'silent')").run();
      db.prepare("DELETE FROM sessions WHERE id IN ('replied', 'silent')").run();
    }
  });

  it('drops jobs and wake-ups from before the claude process started', () => {
    const result = listLiveAgents(getDatabase(), NOW, 'org', paneMap(['org-1'], NOW - 60_000));
    if (result === 'unknown') throw new Error('unexpected');
    expect(result.agents[0]).toMatchObject({ backgroundJobs: 0, wakeAt: null, pane: { id: '%0' } });
  });

  it('keeps a session with a live tmux pane, however old its last write', () => {
    // 'old' wrote 30 minutes ago; a subagent never becomes a bee.
    const result = listLiveAgents(getDatabase(), NOW, undefined, paneMap(['old', 'worker-1']));
    if (result === 'unknown') throw new Error('unexpected');
    expect(result.agents.map((a) => a.sessionId).sort()).toEqual(['busy', 'old', 'org-1']);
    expect(result.agents.find((a) => a.sessionId === 'old')?.profile).toBe('personal');
  });

  it('adds a pane whose session has no transcript yet, last, with its pane and tmux name', () => {
    const result = listLiveAgents(getDatabase(), NOW, undefined, paneMap(['old', 'missing']));
    if (result === 'unknown') throw new Error('unexpected');
    const last = result.agents[result.agents.length - 1];
    expect(last).toMatchObject({ sessionId: 'missing', waitingReason: 'new_session', newAgentName: 'claude-missing', pane: { id: '%1' } });
    expect(result.agents.filter((a) => a.newAgentName)).toHaveLength(1);
  });

  it('leaves out a pane with no transcript when a profile or another source is asked for', () => {
    const org = listLiveAgents(getDatabase(), NOW, 'org', paneMap(['missing']));
    const scoped = listLiveAgents(getDatabase(), NOW, undefined, paneMap(['missing']), 'claude-code');
    if (org === 'unknown' || scoped === 'unknown') throw new Error('unexpected');
    expect(org.agents.map((a) => a.sessionId)).toEqual(['org-1']);
    expect(scoped.agents.map((a) => a.sessionId)).toContain('missing');
  });

  it('drops a session whose claude exited, unless a live pane runs it', () => {
    const result = listLiveAgents(getDatabase(), NOW);
    if (result === 'unknown') throw new Error('unexpected');
    expect(result.agents.map((a) => a.sessionId)).not.toContain('closed');
    const withPane = listLiveAgents(getDatabase(), NOW, undefined, paneMap(['closed']));
    if (withPane === 'unknown') throw new Error('unexpected');
    expect(withPane.agents.map((a) => a.sessionId)).toContain('closed');
  });

  it('applies the profile filter to pane sessions too', () => {
    const org = listLiveAgents(getDatabase(), NOW, 'org', paneMap(['old']));
    if (org === 'unknown') throw new Error('unexpected');
    expect(org.agents.map((a) => a.sessionId)).toEqual(['org-1']);
  });

  it('filters by profile and rejects an unknown one', () => {
    const org = listLiveAgents(getDatabase(), NOW, 'org');
    if (org === 'unknown') throw new Error('unexpected');
    expect(org.agents.map((a) => a.sessionId)).toEqual(['org-1']);
    expect(listLiveAgents(getDatabase(), NOW, 'nope')).toBe('unknown');
  });

  it('keeps only the sessions of the given source', () => {
    const db = getDatabase();
    // A row of an unknown provider id: live by the time rule.
    db.prepare(`INSERT INTO sessions (id, source, project, name, status, file_path, ended_at, relationship_type)
      VALUES ('other-src', 'gone-tool', '/work/x', 'x', 'active', '/home/u/.claude-personal/projects/-work-x/x.jsonl', ?, 'root')`)
      .run(minutesAgo(1));
    try {
      const all = listLiveAgents(db, NOW);
      const scoped = listLiveAgents(db, NOW, undefined, new Map(), 'claude-code');
      if (all === 'unknown' || scoped === 'unknown') throw new Error('unexpected');
      expect(all.agents.map((a) => a.sessionId)).toContain('other-src');
      expect(scoped.agents.map((a) => a.sessionId)).not.toContain('other-src');
      expect(scoped.agents.length).toBe(all.agents.length - 1);
    } finally {
      db.prepare("DELETE FROM sessions WHERE id = 'other-src'").run();
    }
  });
});
