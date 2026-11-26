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
import { displayPath, listMissions, MISSION_TIMELINE_MS, MISSION_WINDOW_MS } from './missions.js';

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
      file_path, ended_at, relationship_type, git_branch, cwd)
      VALUES (?, 'claude-code', '/work/app', ?, ?, ?, ?, 'idle', ?, ?, ?, 'main', '/work/app')`);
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
    call.run(6, 't3', 'Edit', 'Edit', JSON.stringify({ file_path: '/work/app/src/b.ts' }), 'success');
    call.run(6, 't4', 'Edit', 'Edit', JSON.stringify({ file_path: '/work/app/failed.ts' }), 'error');
    call.run(6, 't5', 'Bash', 'Bash', JSON.stringify({ command: 'npm test' }), 'success');
  });

  afterAll(() => {
    closeDatabase();
    rmSync(dbPath, { force: true });
  });

  it('lists the named root sessions by profile and name, and a live unnamed one alone, newest activity first', () => {
    const { missions, generatedAt } = listMissions(getDatabase(), NOW);
    expect(missions.map((m) => [m.profile, m.name, m.sessionId, m.sessions, m.unnamed ?? false])).toEqual([
      ['personal', 'Fix the flaky test', 'titled', 1, true],
      ['personal', 'app', 'app-new', 2, false],
      ['org', 'app', 'org-app', 1, false],
    ]);
    expect(generatedAt).toBe(new Date(NOW).toISOString());
  });

  it('takes the facts from the newest session', () => {
    const app = listMissions(getDatabase(), NOW).missions.find((m) => m.sessionId === 'app-new');
    expect(app).toMatchObject({
      project: '/work/app',
      branch: 'main',
      updatedAt: minutesAgo(5),
      recap: { text: 'You want the fix. Your next step: run the tests.', at: minutesAgo(30) },
      lastAsk: { text: 'run the tests', at: minutesAgo(20) },
      lastAnswer: { text: 'All 12 tests pass.', at: minutesAgo(10) },
      turnTimes: [minutesAgo(20), minutesAgo(60)],
    });
    // One row per file, with its last change, relative to the session folder; a failed edit and a command are no change.
    expect(app?.edits).toEqual([
      { path: 'src/b.ts', at: minutesAgo(5) },
      { path: 'a.ts', at: minutesAgo(10) },
    ]);
  });

  it('gives empty facts for a session with no messages', () => {
    const org = listMissions(getDatabase(), NOW).missions.find((m) => m.sessionId === 'org-app');
    expect(org).toMatchObject({ recap: null, lastAsk: null, lastAnswer: null, turnTimes: [], edits: [] });
  });

  it('lists a pinned mission however old: pinnedOnly when only the pin lists it', () => {
    const db = getDatabase();
    const pin = db.prepare('INSERT INTO mission_pins (pin_key, profile, name, session_id, file_path, pinned_at) VALUES (?, ?, ?, ?, ?, ?)');
    pin.run('personal\nleft', 'personal', 'left', 'left', personal('left'), daysAgo(1));
    pin.run('personal\napp', 'personal', 'app', 'app-new', personal('app-new'), daysAgo(1));
    try {
      const missions = listMissions(getDatabase(), NOW).missions;
      expect(missions.find((m) => m.name === 'left')).toMatchObject({ pinnedAt: daysAgo(1), pinnedOnly: true });
      const app = missions.find((m) => m.sessionId === 'app-new');
      expect(app?.pinnedAt).toBe(daysAgo(1));
      expect(app?.pinnedOnly).toBeUndefined();
      expect(missions.find((m) => m.sessionId === 'org-app')?.pinnedAt).toBeUndefined();
    } finally {
      db.prepare('DELETE FROM mission_pins').run();
    }
  });

  it('keeps a mission older than the window when its session runs in a pane', () => {
    const names = (paneIds: string[]) => listMissions(getDatabase(), NOW, paneIds).missions.map((m) => m.name);
    expect(names([])).not.toContain('paned');
    expect(names(['paned'])).toContain('paned');
    expect(names(['paned'])).not.toContain('left');
    expect(MISSION_WINDOW_MS).toBe(7 * 24 * 60 * 60_000);
  });

  it('lists an unnamed session only while it is live: in the live window, or in a pane', () => {
    const db = getDatabase();
    db.prepare(`INSERT INTO sessions (id, source, project, name, user_named, status, file_path, ended_at, relationship_type)
      VALUES ('quiet', 'claude-code', '/work/app', 'Old question', 0, 'idle', ?, ?, 'root')`).run(personal('quiet'), minutesAgo(30));
    try {
      const ids = (paneIds: string[]) => listMissions(db, NOW, paneIds).missions.map((m) => m.sessionId);
      expect(ids([])).not.toContain('quiet');
      expect(ids(['quiet'])).toContain('quiet');
    } finally {
      db.prepare("DELETE FROM sessions WHERE id = 'quiet'").run();
    }
  });

  it('scopes to a source', () => {
    expect(listMissions(getDatabase(), NOW, [], 'claude-code').missions).toHaveLength(3);
  });
});

describe('displayPath', () => {
  it('cuts the session folder, writes ~ for the home folder, and keeps other paths', () => {
    expect(displayPath('/home/u/app/src/a.ts', '/home/u/app', '/home/u')).toBe('src/a.ts');
    expect(displayPath('/home/u/notes/b.md', '/home/u/app', '/home/u')).toBe('~/notes/b.md');
    expect(displayPath('/tmp/c.sql', '/home/u/app', '/home/u')).toBe('/tmp/c.sql');
    // A folder with the same start is not the session folder.
    expect(displayPath('/home/u/app2/d.ts', '/home/u/app', '/home/u')).toBe('~/app2/d.ts');
    expect(displayPath('/home/u/app/e.ts', null, '/home/u')).toBe('~/app/e.ts');
  });
});

describe('listMissions timeline', () => {
  const dbPath = join(tmpdir(), `missions-timeline-${randomUUID()}.db`);

  beforeAll(() => {
    openDatabase({ path: dbPath });
    initSchema();
    const db = getDatabase();
    const session = db.prepare(`INSERT INTO sessions (id, source, project, name, user_named, status, file_path, ended_at, relationship_type)
      VALUES (?, 'claude-code', '/work/app', 'ship', 1, 'idle', ?, ?, 'root')`);
    session.run('ship-new', personal('ship-new'), minutesAgo(5));
    session.run('ship-old', personal('ship-old'), minutesAgo(200));

    const message = db.prepare(`INSERT INTO messages (id, session_id, ordinal, role, content, timestamp, is_real_user_input, turn_index, has_tool_use)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    // The old session: one turn three hours ago, and one before the timeline span.
    message.run('o0', 'ship-old', 0, 'user', 'old work', new Date(NOW - MISSION_TIMELINE_MS - 60 * 60_000).toISOString(), 1, 0, 0);
    message.run('o1', 'ship-old', 1, 'assistant', 'done', new Date(NOW - MISSION_TIMELINE_MS - 50 * 60_000).toISOString(), 0, 0, 0);
    message.run('o2', 'ship-old', 2, 'user', 'plan it', minutesAgo(200), 1, 1, 0);
    message.run('o3', 'ship-old', 3, 'assistant', 'Planned.', minutesAgo(195), 0, 1, 0);
    // The new session: your prompt starts a CI watch; the agent stops; the notice wakes it.
    message.run('n0', 'ship-new', 0, 'user', 'push and watch CI', minutesAgo(60), 1, 0, 0);
    message.run('n1', 'ship-new', 1, 'assistant', '', minutesAgo(59), 0, 0, 1);
    message.run('n2', 'ship-new', 2, 'tool_result', 'started', minutesAgo(59), 0, 0, 0);
    message.run('n3', 'ship-new', 3, 'assistant', 'Watching CI.', minutesAgo(58), 0, 0, 0);
    message.run('n4', 'ship-new', 4, 'assistant', 'CI passed.', minutesAgo(40), 0, 0, 0);
    // A cron fires its prompt: a user message that is not yours.
    message.run('n5', 'ship-new', 5, 'user', 'check the deploy', minutesAgo(10), 1, 1, 0);
    message.run('n6', 'ship-new', 6, 'assistant', 'The deploy is fine.', minutesAgo(9), 0, 1, 0);

    const call = db.prepare(`INSERT INTO tool_calls (session_id, message_ordinal, tool_id, name, category, input_json, status)
      VALUES ('ship-new', ?, ?, ?, ?, ?, 'success')`);
    const bash = call.run(1, 'toolu_ci', 'Bash', 'Bash', JSON.stringify({ command: 'gh run watch', description: 'Watch CI', run_in_background: true })).lastInsertRowid;
    call.run(1, 'toolu_cron', 'CronCreate', 'Other', JSON.stringify({ cron: '*/30 * * * *', prompt: 'check the deploy' }));
    const result = db.prepare('INSERT INTO tool_result_events (tool_call_id, timestamp, content) VALUES (?, ?, ?)');
    result.run(bash, minutesAgo(59), 'Command running in background with ID: bci1. Output is being written to: /tmp/x');
    result.run(bash, minutesAgo(41), '<task-notification> <task-id>bci1</task-id> <status>completed</status> </task-notification>');
  });

  afterAll(() => {
    closeDatabase();
    rmSync(dbPath, { force: true });
  });

  it('gives the turns of all the sessions in the span, and the background jobs with their end', () => {
    const [ship] = listMissions(getDatabase(), NOW).missions;
    expect(ship.timeline).toEqual({
      turns: [
        { start: minutesAgo(200), end: minutesAgo(195), byYou: true, text: 'plan it' },
        { start: minutesAgo(60), end: minutesAgo(58), byYou: true, text: 'push and watch CI' },
        { start: minutesAgo(41), end: minutesAgo(40), byYou: false, text: '' },
        { start: minutesAgo(10), end: minutesAgo(9), byYou: false, text: 'check the deploy' },
      ],
      jobs: [{ key: 'toolu_ci', kind: 'bash', label: 'Watch CI', start: minutesAgo(59), end: minutesAgo(41) }],
    });
  });
});
