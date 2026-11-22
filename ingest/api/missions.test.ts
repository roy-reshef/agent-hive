/**
 * Missions API tests
 *
 * WHY: the Missions page shows only what listMissions returns. It must group
 * the sessions you named by profile and name, skip the rest, keep a mission
 * that runs in a pane however old, and take the facts from the newest session.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { rmSync } from 'fs';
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
import { listMissions, MISSION_WINDOW_MS } from './missions.js';

const NOW = Date.parse('2026-11-22T12:00:00.000Z');
const minutesAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();
const daysAgo = (d: number) => new Date(NOW - d * 24 * 60 * 60_000).toISOString();
const personal = (file: string) => `/home/u/.claude-personal/projects/-work-app/${file}.jsonl`;

describe('listMissions', () => {
  const dbPath = join(tmpdir(), `missions-${randomUUID()}.db`);

  beforeAll(() => {
    openDatabase({ path: dbPath });
    initSchema();
    const db = getDatabase();
    const session = db.prepare(`INSERT INTO sessions (id, source, project, name, user_named, recap, recap_at, status,
      file_path, ended_at, relationship_type, git_branch)
      VALUES (?, 'claude-code', '/work/app', ?, ?, ?, ?, 'idle', ?, ?, ?, 'main')`);
    // Two sessions named "app": the newer one gives the facts.
    session.run('app-new', 'app', 1, 'You want the fix. Your next step: run the tests.', minutesAgo(30), personal('app-new'), minutesAgo(5), 'root');
    session.run('app-old', 'app', 1, 'An old recap.', daysAgo(2), personal('app-old'), daysAgo(2), 'root');
    // The same name in another profile is another mission.
    session.run('org-app', 'app', 1, null, null, '/home/u/.claude/projects/-work-app/org-app.jsonl', minutesAgo(10), 'root');
    // Not yours: claude's own title, and a subagent.
    session.run('titled', 'Fix the flaky test', 0, null, null, personal('titled'), minutesAgo(1), 'root');
    session.run('worker', 'app', 1, null, null, personal('app-new/subagents/agent-1'), minutesAgo(1), 'subagent');
    // Left for more than the window, and the same but still in a pane.
    session.run('left', 'left', 1, null, null, personal('left'), daysAgo(8), 'root');
    session.run('paned', 'paned', 1, null, null, personal('paned'), daysAgo(9), 'root');

    const message = db.prepare(`INSERT INTO messages (id, session_id, ordinal, role, content, timestamp, is_real_user_input)
      VALUES (?, 'app-new', ?, ?, ?, ?, ?)`);
    message.run('m0', 0, 'user', 'fix the build', minutesAgo(60), 1);
    message.run('m1', 1, 'assistant', 'I will look.', minutesAgo(59), 0);
    message.run('m2', 2, 'assistant', '', minutesAgo(50), 0);
    message.run('m3', 3, 'tool_result', 'ok', minutesAgo(49), 0);
    message.run('m4', 4, 'user', '  run the tests  ', minutesAgo(20), 1);
    message.run('m5', 5, 'assistant', 'All 12 tests pass.', minutesAgo(10), 0);
    // A tool-only reply after the text reply: not the answer.
    message.run('m6', 6, 'assistant', ' ', minutesAgo(5), 0);

    const call = db.prepare(`INSERT INTO tool_calls (session_id, message_ordinal, tool_id, name, category, input_json, status)
      VALUES ('app-new', ?, ?, ?, ?, ?, ?)`);
    call.run(2, 't1', 'Edit', 'Edit', JSON.stringify({ file_path: '/work/app/a.ts' }), 'success');
    call.run(5, 't2', 'Write', 'Edit', JSON.stringify({ file_path: '/work/app/a.ts' }), 'success');
    call.run(6, 't3', 'Edit', 'Edit', JSON.stringify({ file_path: '/work/app/b.ts' }), 'success');
    call.run(6, 't4', 'Edit', 'Edit', JSON.stringify({ file_path: '/work/app/failed.ts' }), 'error');
    call.run(6, 't5', 'Bash', 'Bash', JSON.stringify({ command: 'npm test' }), 'success');
  });

  afterAll(() => {
    closeDatabase();
    rmSync(dbPath, { force: true });
  });

  it('lists the named root sessions by profile and name, newest activity first', () => {
    const { missions, generatedAt } = listMissions(getDatabase(), NOW);
    expect(missions.map((m) => [m.profile, m.name, m.sessionId, m.sessions])).toEqual([
      ['personal', 'app', 'app-new', 2],
      ['org', 'app', 'org-app', 1],
    ]);
    expect(generatedAt).toBe(new Date(NOW).toISOString());
  });

  it('takes the facts from the newest session', () => {
    const app = listMissions(getDatabase(), NOW).missions[0];
    expect(app).toMatchObject({
      project: '/work/app',
      branch: 'main',
      updatedAt: minutesAgo(5),
      recap: { text: 'You want the fix. Your next step: run the tests.', at: minutesAgo(30) },
      lastAsk: { text: 'run the tests', at: minutesAgo(20) },
      lastAnswer: { text: 'All 12 tests pass.', at: minutesAgo(10) },
      turnTimes: [minutesAgo(20), minutesAgo(60)],
    });
    // One row per file, with its last change; a failed edit and a command are no change.
    expect(app.edits).toEqual([
      { path: '/work/app/b.ts', at: minutesAgo(5) },
      { path: '/work/app/a.ts', at: minutesAgo(10) },
    ]);
  });

  it('gives empty facts for a session with no messages', () => {
    const org = listMissions(getDatabase(), NOW).missions[1];
    expect(org).toMatchObject({ recap: null, lastAsk: null, lastAnswer: null, turnTimes: [], edits: [] });
  });

  it('keeps a mission older than the window when its session runs in a pane', () => {
    const names = (paneIds: string[]) => listMissions(getDatabase(), NOW, paneIds).missions.map((m) => m.name);
    expect(names([])).not.toContain('paned');
    expect(names(['paned'])).toContain('paned');
    expect(names(['paned'])).not.toContain('left');
    expect(MISSION_WINDOW_MS).toBe(7 * 24 * 60 * 60_000);
  });

  it('scopes to a source', () => {
    expect(listMissions(getDatabase(), NOW, [], 'claude-code').missions).toHaveLength(2);
  });
});
