/**
 * Live agents rule tests
 *
 * WHY: these rules decide what each bee in the Hive does. A wrong rule shows
 * "needs you" for a busy agent, or hides one that waits.
 */

import { describe, expect, it, vi } from 'vitest';
import type { LiveAgent } from '../../types/hive.js';
import {
  contextTokensOf,
  deriveLiveState,
  paneOnlyAgents,
  withPaneDialogs,
  type PaneDialogsSeen,
  withPanes,
  type RecentMessage,
  type RecentTool,
} from './live-agents-model';
import { mcpServerName, toolFamily, toolInputSummary } from '../providers/claude-code/tools';
import { parseCron, type CronFields } from '../providers/claude-code/cron';
import {
  claudeLiveSignals,
  contextWindowFor,
  exitedFromTail,
  showsApprovalDialog,
  showsQuestionDialog,
  cronDelayMs,
  cronExpiryMs,
  listRunningJobs,
  loopJob,
  oneShotFireMs,
  recurringNextRunMs,
  replyNextRunMs,
  pendingWakeAt,
  runningBackgroundJobs,
  CRON_EXPIRY_MS,
  type BackgroundCall,
} from '../providers/claude-code/live';

/** deriveLiveState with the Claude Code record markers. */
const derive = (messages: RecentMessage[], tools: RecentTool[], fallbackSince: string | null) =>
  deriveLiveState(messages, tools, fallbackSince, claudeLiveSignals.systemMarkers);

describe('toolFamily', () => {
  it('maps known tools and MCP tools to families', () => {
    expect(toolFamily('Bash')).toBe('Shell');
    expect(toolFamily('Write')).toBe('Edit');
    expect(toolFamily('Grep')).toBe('Read');
    expect(toolFamily('WebFetch')).toBe('Web');
    expect(toolFamily('Skill')).toBe('Skill');
    expect(toolFamily('Agent')).toBe('Agent');
    expect(toolFamily('AskUserQuestion')).toBe('Ask');
    expect(toolFamily('mcp__datadog__search_datadog_logs')).toBe('MCP');
    expect(toolFamily('ToolSearch')).toBe('Other');
  });
});

describe('mcpServerName', () => {
  it('shortens connector prefixes and suffixes to one server name', () => {
    expect(mcpServerName('mcp__datadog__search_datadog_logs')).toBe('datadog');
    expect(mcpServerName('mcp__claude_ai_Atlassian_MCP__getJiraIssue')).toBe('atlassian');
    expect(mcpServerName('mcp__claude_ai_Atlassian__search')).toBe('atlassian');
    expect(mcpServerName('mcp__plugin_aws-core_aws-mcp__describe')).toBe('aws');
    expect(mcpServerName('mcp__claude_ai_Exa__web_search_exa')).toBe('exa');
    expect(mcpServerName('mcp__lb-dev01-postgres__query')).toBe('lb-dev01-postgres');
  });

  it('returns undefined for a tool that is not MCP', () => {
    expect(mcpServerName('Bash')).toBeUndefined();
  });
});

describe('toolInputSummary', () => {
  it('keeps the first line of a command, cut to 60 characters', () => {
    expect(toolInputSummary('Bash', 'pnpm test\nsecond line')).toBe('pnpm test');
    expect(toolInputSummary('Bash', 'x'.repeat(80))).toBe(`${'x'.repeat(57)}...`);
  });

  it('shows file names, hosts and MCP actions', () => {
    expect(toolInputSummary('Edit', '/repo/ingest/api/overview.ts')).toBe('overview.ts');
    expect(toolInputSummary('WebFetch', 'https://docs.anthropic.com/en/docs')).toBe('docs.anthropic.com');
    expect(toolInputSummary('mcp__datadog__search_datadog_logs', null)).toBe('search datadog logs');
    expect(toolInputSummary('Skill', 'loop')).toBe('loop');
    expect(toolInputSummary('Read', null)).toBe('');
  });
});

const msg = (ordinal: number, role: string, content = '', timestamp = `t${ordinal}`): RecentMessage =>
  ({ ordinal, role, content, timestamp });
const tool = (id: string, name: string, status: RecentTool['status'], messageOrdinal: number): RecentTool => ({
  id, name, family: toolFamily(name), input: '', status, at: null, messageOrdinal,
});

describe('deriveLiveState', () => {
  it('is using the tool that the last assistant message started', () => {
    const state = derive([msg(4, 'assistant'), msg(3, 'user')], [tool('a', 'Bash', 'pending', 4)], null);
    expect(state).toMatchObject({ state: 'tool', currentTool: { id: 'a', family: 'Shell' }, stateSince: 't4' });
  });

  it('keeps a parallel tool running while results of its siblings arrive', () => {
    const state = derive(
      [msg(5, 'tool_result'), msg(4, 'assistant')],
      [tool('a', 'Read', 'success', 4), tool('b', 'Bash', 'pending', 4)],
      null
    );
    expect(state).toMatchObject({ state: 'tool', currentTool: { id: 'b' } });
  });

  it('waits for you when the agent asked a question', () => {
    const state = derive([msg(4, 'assistant')], [tool('q', 'AskUserQuestion', 'pending', 4)], null);
    expect(state).toEqual({ state: 'waiting', waitingReason: 'question', stateSince: 't4' });
  });

  it('ignores an old pending tool that was interrupted', () => {
    const state = derive(
      [msg(6, 'system', '[Request interrupted by user]'), msg(5, 'assistant')],
      [tool('old', 'Bash', 'pending', 5)],
      null
    );
    expect(state).toEqual({ state: 'waiting', waitingReason: 'interrupted', stateSince: 't6' });
  });

  it('thinks after your prompt or a tool result, and waits after a final reply', () => {
    expect(derive([msg(2, 'user')], [], null).state).toBe('thinking');
    expect(derive([msg(3, 'tool_result'), msg(2, 'assistant')], [tool('a', 'Bash', 'success', 2)], null).state)
      .toBe('thinking');
    expect(derive([msg(4, 'assistant')], [], null)).toMatchObject({ state: 'waiting', waitingReason: 'turn_done' });
    expect(derive([msg(5, 'system', 'Context compacted at line 9')], [], null).state).toBe('thinking');
  });

  it('keeps the state of the turn a compaction fell in', () => {
    const compacted = msg(9, 'system', 'Context compacted at line 40');
    // After a final reply (a /compact, or a compaction while idle): still waiting, since the reply.
    expect(derive([compacted, msg(8, 'assistant'), msg(7, 'user')], [], null))
      .toEqual({ state: 'waiting', waitingReason: 'turn_done', stateSince: 't8' });
    // Inside a turn: it goes on.
    expect(derive([compacted, msg(8, 'tool_result'), msg(7, 'assistant')], [tool('a', 'Bash', 'success', 7)], null).state)
      .toBe('thinking');
    expect(derive([compacted, msg(8, 'user')], [], null).state).toBe('thinking');
  });

  it('waits as a new session, since the session start, when there are no messages yet (such as after /clear)', () => {
    expect(derive([], [], 'start')).toEqual({ state: 'waiting', waitingReason: 'new_session', stateSince: 'start' });
  });
});

describe('contextWindowFor', () => {
  it('uses 1M for a [1m] model or a context that was ever above 200k, else 200k', () => {
    expect(contextWindowFor('claude-opus-5-5', 150_000)).toBe(200_000);
    expect(contextWindowFor('claude-opus-5-5', 250_000)).toBe(1_000_000);
    expect(contextWindowFor('claude-opus-5-5[1m]', 10)).toBe(1_000_000);
    expect(contextWindowFor(undefined, 0)).toBe(200_000);
  });
});

describe('contextTokensOf', () => {
  it('adds input and cache tokens of the last reply', () => {
    expect(contextTokensOf(JSON.stringify({ inputTokens: 10, cacheReadTokens: 1000, cacheWriteTokens: 5, outputTokens: 99 })))
      .toBe(1015);
    expect(contextTokensOf('')).toBeUndefined();
    expect(contextTokensOf('{bad')).toBeUndefined();
  });
});

describe('withPanes', () => {
  const agent = (sessionId: string) => ({ sessionId }) as Parameters<typeof withPanes>[0][number];
  it('adds the pane id and start time of agents that have a pane', () => {
    const panes = new Map([['a', { paneId: '%3', tmuxSession: 'claude-a', createdAtMs: Date.UTC(2026, 10, 15, 8), previousSessionIds: [] }]]);
    const [withPane, without] = withPanes([agent('a'), agent('b')], panes);
    expect(withPane.pane).toEqual({ id: '%3', createdAt: '2026-11-15T08:00:00.000Z' });
    expect(without.pane).toBeUndefined();
  });
  it('gives a null start time when tmux did not give one', () => {
    const panes = new Map([['a', { paneId: '%1', tmuxSession: 'claude-a', createdAtMs: 0, previousSessionIds: [] }]]);
    expect(withPanes([agent('a')], panes)[0].pane).toEqual({ id: '%1', createdAt: null });
  });
});

describe('paneOnlyAgents', () => {
  const pane = (paneId: string, over = {}) =>
    ({ paneId, tmuxSession: `claude-app-${paneId.slice(1)}`, createdAtMs: 0, previousSessionIds: [], ...over });

  it('makes a new-session agent for each pane whose session has no row, with its folder and tmux name', () => {
    const panes = new Map([
      ['known', pane('%1')],
      ['fresh', pane('%2', { cwd: '/work/app', createdAtMs: Date.UTC(2026, 10, 23, 14, 45) })],
    ]);
    const agents = paneOnlyAgents(panes, new Set(['known']));
    expect(agents).toHaveLength(1);
    expect(agents[0]).toMatchObject({
      sessionId: 'fresh', project: '/work/app', name: '', turns: 0, state: 'waiting', waitingReason: 'new_session',
      startedAt: '2026-11-23T14:45:00.000Z', stateSince: '2026-11-23T14:45:00.000Z', newAgentName: 'claude-app-2',
      recentTools: [], workers: 0, backgroundJobs: 0, jobs: [],
    });
  });

  it('gives an empty folder and no start time when tmux did not say', () => {
    const [agent] = paneOnlyAgents(new Map([['fresh', pane('%1')]]), new Set());
    expect(agent).toMatchObject({ project: '', startedAt: null, stateSince: null });
  });
});

describe('runningBackgroundJobs', () => {
  const AT = '2026-11-15T08:00:00.000Z';
  const AT_MS = Date.parse(AT);
  const call = (over: Partial<BackgroundCall>): BackgroundCall => ({
    toolId: 'toolu_1', name: 'Bash', input: { run_in_background: true }, at: AT, results: ['Command running in background with ID: t1.'], ...over,
  });
  const note = (status?: string) =>
    `<task-notification>\n<task-id>t1</task-id>\n${status ? `<status>${status}</status>\n` : ''}</task-notification>`;

  const START = 'Command running in background with ID: t1.';

  it('counts a job until a notification ends it', () => {
    expect(runningBackgroundJobs([call({})], new Set(), AT_MS)).toBe(1);
    expect(runningBackgroundJobs([call({ results: [START, note('completed')] })], new Set(), AT_MS)).toBe(0);
    expect(runningBackgroundJobs([call({ results: [START, note('failed')] })], new Set(), AT_MS)).toBe(0);
    // The old user-message form has no status.
    expect(runningBackgroundJobs([call({ results: [START, note()] })], new Set(), AT_MS)).toBe(0);
  });
  it('ends a job stopped with TaskStop', () => {
    expect(runningBackgroundJobs([call({})], new Set(['t1']), AT_MS)).toBe(0);
    expect(runningBackgroundJobs([call({ name: 'Monitor', input: {}, results: ['Monitor started (task t1, expires in 30m'] })], new Set(['t1']), AT_MS)).toBe(0);
  });
  it('keeps a Monitor through its event notices and ends it at its timeout', () => {
    const monitor = call({ name: 'Monitor', input: { timeout_ms: 60_000 }, results: ['Monitor started (task m1, expires in 1m', note(), note('running')] });
    expect(runningBackgroundJobs([monitor], new Set(), AT_MS + 59_000)).toBe(1);
    expect(runningBackgroundJobs([monitor], new Set(), AT_MS + 61_000)).toBe(0);
    expect(runningBackgroundJobs([{ ...monitor, input: { timeout_ms: 60_000, persistent: true } }], new Set(), AT_MS + 61_000)).toBe(1);
  });
  it('drops jobs called before the claude process started', () => {
    expect(runningBackgroundJobs([call({})], new Set(), AT_MS, AT_MS + 1)).toBe(0);
    expect(runningBackgroundJobs([call({ at: null })], new Set(), AT_MS, AT_MS - 1)).toBe(0);
    expect(runningBackgroundJobs([call({})], new Set(), AT_MS, AT_MS - 1)).toBe(1);
  });
});

describe('listRunningJobs', () => {
  const AT = '2026-11-15T08:00:00.000Z';
  const AT_MS = Date.parse(AT);
  const none = new Set<string>();
  /** A CronCreate call with the reply claude writes. */
  const cron = (input: Record<string, unknown>, id = '4ec6ea4e'): BackgroundCall => ({
    toolId: 'toolu_cron', name: 'CronCreate', input, at: AT,
    results: [`Scheduled recurring job ${id} (${String(input.cron)}). Session-only (not written to disk, dies when Claude exits).`],
  });

  it('lists Bash and Monitor jobs with their task id and label', () => {
    const jobs = listRunningJobs([
      { toolId: 'toolu_b', name: 'Bash', input: { command: 'make build', description: 'Build it' }, at: AT,
        results: ['Command running in background with ID: bvy3t7zf7. Output is being written to: /tmp/x'] },
      { toolId: 'toolu_m', name: 'Monitor', input: { command: 'tail -f log' }, at: AT,
        results: ['Monitor started (task b82pu35sd, expires in 30m unless the source ends first'] },
    ], none, none, AT_MS);
    expect(jobs).toEqual([
      { key: 'toolu_b', kind: 'bash', taskId: 'bvy3t7zf7', label: 'Build it', startedAt: AT },
      { key: 'toolu_m', kind: 'monitor', taskId: 'b82pu35sd', label: 'tail -f log', startedAt: AT },
    ]);
  });
  it('lists an Agent that runs in the background, with or without the flag, and skips one that ran in the turn', () => {
    const agent = (input: Record<string, unknown>, reply: string): BackgroundCall =>
      ({ toolId: 'toolu_a', name: 'Agent', input: { description: 'Read the docs', ...input }, at: AT, results: [reply] });
    const launched = 'Async agent launched successfully. (This tool result is internal metadata)\nagentId: ad2606551ee2b4a6e (internal ID)';
    expect(listRunningJobs([agent({}, launched)], none, none, AT_MS)).toEqual([
      { key: 'toolu_a', kind: 'agent', taskId: 'ad2606551ee2b4a6e', label: 'Read the docs', startedAt: AT },
    ]);
    expect(listRunningJobs([agent({ run_in_background: true }, launched)], none, none, AT_MS)).toHaveLength(1);
    expect(listRunningJobs([agent({}, 'Here is what I found')], none, none, AT_MS)).toEqual([]);
    // The agent's task notification ends it, as for the other jobs.
    const done = '<task-notification>\n<task-id>ad2606551ee2b4a6e</task-id>\n<status>completed</status>\n</task-notification>';
    expect(listRunningJobs([{ ...agent({}, launched), results: [launched, done] }], none, none, AT_MS)).toEqual([]);
  });
  // WHY: a refused call never starts, so no end notice comes and TaskStop
  // cannot name it. As a job it would stay until the claude process ends.
  it('skips a Bash, Monitor or Agent call that did not start: refused, or no reply yet', () => {
    const denied = 'Permission to use Bash with command sleep 60 has been denied.';
    const refused: BackgroundCall[] = [
      { toolId: 'toolu_b', name: 'Bash', input: { run_in_background: true, command: 'sleep 60' }, at: AT, results: [denied] },
      { toolId: 'toolu_m', name: 'Monitor', input: { command: 'tail -f log' }, at: AT, results: ['Monitor failed to start'] },
      { toolId: 'toolu_a', name: 'Agent', input: { run_in_background: true }, at: AT, results: ['The user doesn\'t want to proceed with this tool use.'] },
    ];
    expect(listRunningJobs(refused, none, none, AT_MS)).toEqual([]);
    expect(listRunningJobs(refused.map((call) => ({ ...call, results: [] })), none, none, AT_MS)).toEqual([]);
    expect(runningBackgroundJobs(refused, none, AT_MS)).toBe(0);
  });
  it('lists a cron with its schedule until CronDelete or the 7-day expiry', () => {
    const recurring = cron({ cron: '7 * * * *', prompt: 'check the deploy' });
    expect(listRunningJobs([recurring], none, none, AT_MS)).toEqual([{
      key: 'toolu_cron', kind: 'cron', taskId: '4ec6ea4e', label: 'check the deploy', startedAt: AT, schedule: '7 * * * *', recurring: true,
      nextRunAt: expect.any(String),
    }]);
    expect(listRunningJobs([recurring], none, new Set(['4ec6ea4e']), AT_MS)).toEqual([]);
    expect(listRunningJobs([recurring], none, none, AT_MS + CRON_EXPIRY_MS - 1)).toHaveLength(1);
    expect(listRunningJobs([recurring], none, none, AT_MS + CRON_EXPIRY_MS + 1)).toEqual([]);
    // TaskStop takes task ids, not cron ids.
    expect(listRunningJobs([recurring], new Set(['4ec6ea4e']), none, AT_MS)).toHaveLength(1);
  });
  it('ends a one-shot cron after it fires, and skips a CronCreate that failed', () => {
    const fire = new Date(2026, 10, 15, 14, 30).getTime();
    const once = cron({ cron: '30 14 15 11 *', prompt: 'remind me', recurring: false });
    expect(listRunningJobs([once], none, none, AT_MS)[0]).toMatchObject({ recurring: false, nextRunAt: new Date(fire).toISOString() });
    expect(listRunningJobs([once], none, none, fire + 59_000)).toHaveLength(1);
    expect(listRunningJobs([once], none, none, fire + 61_000)).toEqual([]);
    expect(listRunningJobs([{ ...once, results: ['Invalid cron expression'] }], none, none, AT_MS)).toEqual([]);
  });
  it('gives a recurring cron its next run with the delay of its reply, and keeps it for the days the reply says', () => {
    const calledMs = new Date(2026, 10, 29, 9, 4).getTime();
    const call: BackgroundCall = {
      toolId: 'toolu_cron', name: 'CronCreate', input: { cron: '27 */2 * * *', prompt: 'check' }, at: new Date(calledMs).toISOString(),
      results: ['Scheduled recurring job 778cef84 (Every 2 hours at :27). Next run: Nov 29 10:55am. Session-only (not written to disk, dies when Claude exits). Auto-expires after 30 days. Use CronDelete to cancel sooner.'],
    };
    const nowMs = new Date(2026, 10, 29, 14, 30).getTime();
    expect(listRunningJobs([call], none, none, nowMs)[0].nextRunAt).toBe(new Date(2026, 10, 29, 14, 55).toISOString());
    expect(listRunningJobs([call], none, none, calledMs + 8 * 24 * 3_600_000)).toHaveLength(1);
    expect(listRunningJobs([call], none, none, calledMs + 31 * 24 * 3_600_000)).toEqual([]);
  });
});

describe('cronExpiryMs', () => {
  it('reads the days of the reply, else 7 days', () => {
    expect(cronExpiryMs('Session-only. Auto-expires after 30 days. Use CronDelete to cancel sooner.')).toBe(30 * 24 * 3_600_000);
    expect(cronExpiryMs('Session-only. Auto-expires after 7 days.')).toBe(7 * 24 * 3_600_000);
    expect(cronExpiryMs('Scheduled recurring job 4ec6ea4e (7 * * * *).')).toBe(CRON_EXPIRY_MS);
  });
});

describe('replyNextRunMs', () => {
  const called = new Date(2026, 10, 29, 9, 4).getTime();
  it('reads the first run of the reply in local time', () => {
    expect(replyNextRunMs('Scheduled recurring job 778cef84 (Every 2 hours at :27). Next run: Nov 29 10:55am. Session-only', called))
      .toBe(new Date(2026, 10, 29, 10, 55).getTime());
    expect(replyNextRunMs('Next run: Nov 30 12:35pm.', called)).toBe(new Date(2026, 10, 30, 12, 35).getTime());
    expect(replyNextRunMs('Next run: Nov 30 12:05am.', called)).toBe(new Date(2026, 10, 30, 0, 5).getTime());
  });
  it('takes the next year for a run in January after a call in December', () => {
    expect(replyNextRunMs('Next run: Jan 1 12:17am.', new Date(2026, 11, 31, 23, 50).getTime()))
      .toBe(new Date(2027, 0, 1, 0, 17).getTime());
  });
  it('is null for a reply without a first run', () => {
    expect(replyNextRunMs('Scheduled recurring job 4ec6ea4e (7 * * * *).', called)).toBeNull();
  });
});

describe('cronDelayMs', () => {
  const fields = (expression: string) => parseCron(expression) as CronFields;
  const at = (hour: number, minute: number) => new Date(2026, 10, 29, hour, minute).getTime();
  const MINUTE = 60_000;
  it('is the first run minus the cron time before it, up to 30 min', () => {
    expect(cronDelayMs(fields('27 */2 * * *'), at(10, 55))).toBe(28 * MINUTE);
    expect(cronDelayMs(fields('4,19,34,49 * * * *'), at(13, 26))).toBe(7 * MINUTE);
    expect(cronDelayMs(fields('23 */2 * * *'), at(10, 53))).toBe(30 * MINUTE);
    expect(cronDelayMs(fields('7 * * * *'), at(10, 7))).toBe(0);
  });
  it('is 0 when no cron time is in the 30 min before the first run', () => {
    expect(cronDelayMs(fields('0 0 * * *'), at(10, 55))).toBe(0);
  });
});

describe('recurringNextRunMs', () => {
  const at = (hour: number, minute: number) => new Date(2026, 10, 29, hour, minute).getTime();
  it('adds the delay of the first run to the next cron time', () => {
    expect(recurringNextRunMs('27 */2 * * *', at(10, 55), at(14, 30))).toBe(at(14, 55));
    expect(recurringNextRunMs('27 */2 * * *', at(10, 55), at(14, 56))).toBe(at(16, 55));
  });
  it('gives the first run of the reply until it comes', () => {
    expect(recurringNextRunMs('27 */2 * * *', at(10, 55), at(9, 5))).toBe(at(10, 55));
    expect(recurringNextRunMs('not cron', at(10, 55), at(9, 5))).toBe(at(10, 55));
  });
  it('uses the cron time when the reply has no first run, and is null for an expression it cannot read', () => {
    expect(recurringNextRunMs('7 * * * *', null, at(14, 30))).toBe(at(15, 7));
    expect(recurringNextRunMs('not cron', null, at(14, 30))).toBeNull();
    expect(recurringNextRunMs('not cron', at(10, 55), at(14, 30))).toBeNull();
  });
});

describe('oneShotFireMs', () => {
  const called = new Date(2026, 10, 18, 10, 0).getTime();
  it('gives the next match of a pinned time, this year or the next', () => {
    expect(oneShotFireMs('30 14 18 11 *', called)).toBe(new Date(2026, 10, 18, 14, 30).getTime());
    expect(oneShotFireMs('17 3 1 1 *', called)).toBe(new Date(2027, 0, 1, 3, 17).getTime());
  });
  it('is null for a time that is not pinned or a bad expression', () => {
    expect(oneShotFireMs('*/5 * * * *', called)).toBeNull();
    expect(oneShotFireMs('30 14 18 11', called)).toBeNull();
  });
});

describe('loopJob', () => {
  it('labels the wake-up with its reason, else its prompt', () => {
    const at = '2026-11-15T08:00:00.000Z';
    const wakeAt = '2026-11-15T08:05:00.000Z';
    expect(loopJob({ reason: 'watching CI run', prompt: '/babysit' }, at, wakeAt))
      .toEqual({ key: 'loop', kind: 'loop', label: 'watching CI run', startedAt: at, nextRunAt: wakeAt });
    expect(loopJob({ prompt: '/babysit' }, at, wakeAt).label).toBe('/babysit');
    expect(loopJob({}, at, wakeAt).label).toBe('/loop');
  });
});

describe('pendingWakeAt', () => {
  const AT = '2026-11-15T08:00:00.000Z';
  const AT_MS = Date.parse(AT);
  it('gives the wake time while it is pending, with a short grace', () => {
    expect(pendingWakeAt({ delaySeconds: 300 }, AT, AT_MS)).toBe('2026-11-15T08:05:00.000Z');
    expect(pendingWakeAt({ delaySeconds: 300 }, AT, AT_MS + 300_000 + 59_000)).toBe('2026-11-15T08:05:00.000Z');
    expect(pendingWakeAt({ delaySeconds: 300 }, AT, AT_MS + 300_000 + 61_000)).toBeNull();
  });
  it('clamps the delay to 60..3600 seconds', () => {
    expect(pendingWakeAt({ delaySeconds: 5 }, AT, AT_MS)).toBe('2026-11-15T08:01:00.000Z');
    expect(pendingWakeAt({ delaySeconds: 99_999 }, AT, AT_MS)).toBe('2026-11-15T09:00:00.000Z');
  });
  it('is null for a stop, a bad input, or a call before the claude process started', () => {
    expect(pendingWakeAt({ stop: true }, AT, AT_MS)).toBeNull();
    expect(pendingWakeAt({}, AT, AT_MS)).toBeNull();
    expect(pendingWakeAt({ delaySeconds: 300 }, null, AT_MS)).toBeNull();
    expect(pendingWakeAt({ delaySeconds: 300 }, AT, AT_MS, AT_MS + 1)).toBeNull();
  });
});

describe('exitedFromTail', () => {
  const line = (type: string) => JSON.stringify({ type });
  it('is true when the last activity record is the exit record, metadata after it or not', () => {
    expect(exitedFromTail([line('assistant'), line('cost-state')])).toBe(true);
    expect(exitedFromTail([line('assistant'), line('cost-state'), line('file-history-snapshot'), line('queue-operation')])).toBe(true);
  });
  it('is false for a resumed session, a running one, or no records', () => {
    expect(exitedFromTail([line('cost-state'), line('user'), line('assistant')])).toBe(false);
    expect(exitedFromTail([line('user'), line('progress')])).toBe(false);
    expect(exitedFromTail([])).toBe(false);
  });
  it('skips a cut first line', () => {
    expect(exitedFromTail(['ype":"user"}', line('cost-state')])).toBe(true);
  });
});

describe('showsApprovalDialog', () => {
  const permission = [
    '╭──────────────────────────────────────────────╮',
    '│ Bash command                                 │',
    '│   npm test                                   │',
    '│ Do you want to proceed?                      │',
    '│ ❯ 1. Yes                                     │',
    "│   2. Yes, and don't ask again for npm test   │",
    '│   3. No, and tell Claude what to do differently (esc) │',
    '╰──────────────────────────────────────────────╯',
    '',
  ].join('\n');
  // The bottom of a real pane while an Edit waits for approval (claude 2.1.330).
  const bareNo = [
    ' Do you want to make this edit to notes.md?',
    ' ❯ 1. Yes',
    '   2. Yes, and allow Claude to edit files in its ~/.claude folder for this session',
    '   3. No',
    '',
    ' Esc to cancel · Tab to amend',
    '──────────────────────────────────────────── ongoing ─',
    '',
  ].join('\n');
  it('finds the permission dialog and the plan approval dialog at the bottom', () => {
    expect(showsApprovalDialog(permission)).toBe(true);
    expect(showsApprovalDialog(bareNo)).toBe(true);
    expect(showsApprovalDialog('Would you like to proceed?\n❯ 1. Yes, and auto-accept edits\n  2. No, keep planning\n')).toBe(true);
    expect(showsApprovalDialog('  1. Allow once\n  2. Deny, and tell Claude what to do differently (esc)')).toBe(true);
  });
  it('ignores the words in plain text, and a dialog that scrolled up', () => {
    expect(showsApprovalDialog('The dialog says: 3. No, and tell Claude what to do differently\n> ')).toBe(false);
    expect(showsApprovalDialog('  3. Not now\n  4. No more tests\n> ')).toBe(false);
    expect(showsApprovalDialog(permission + '\n'.repeat(1) + Array(20).fill('output line').join('\n'))).toBe(false);
  });
});

describe('showsQuestionDialog', () => {
  // The bottom of a real pane while an AskUserQuestion waits (claude 2026-11).
  const question = [
    '● I am asking you one question.',
    '──────────────────────────────────────────────',
    ' ☐ First ask',
    '',
    '│ How should that first ask happen?',
    '',
    '  1. On my first click (Recommended)',
    '     Your first click shows the prompt, once.',
    '  2. A banner with Allow',
    '     A small bar at the top of the dashboard.',
    '❯ 3. Type something.',
    '──────────────────────────────────────────────',
    '  4. Chat about this',
    '',
    'Enter to select · ↑/↓ to navigate · Esc to cancel',
    '──────────────────────────────────── agenthive ─',
    '',
  ].join('\n');
  it('finds the options claude adds under a question', () => {
    expect(showsQuestionDialog(question)).toBe(true);
    expect(showsQuestionDialog('  1. Yes\n  2. Chat about this\n')).toBe(true);
  });
  it('finds a question with a "No" choice, which the approval check finds too: so the route checks for a question first', () => {
    const yesNo = '  1. Yes\n  2. No\n❯ 3. Type something.\n  4. Chat about this\n';
    expect(showsQuestionDialog(yesNo)).toBe(true);
    expect(showsApprovalDialog(yesNo)).toBe(true);
  });
  it('ignores the words in plain text, a dialog that scrolled up, and a permission dialog', () => {
    expect(showsQuestionDialog('The dialog has a 4. Chat about this option, see?\n> ')).toBe(false);
    expect(showsQuestionDialog(question + Array(25).fill('output line').join('\n'))).toBe(false);
    expect(showsQuestionDialog('  1. Yes\n  2. No, and tell Claude what to do differently (esc)\n')).toBe(false);
  });
});

describe('withPaneDialogs', () => {
  const agent = (sessionId: string, state: 'tool' | 'thinking' | 'waiting', paneId?: string) => ({
    sessionId, state, stateSince: '2026-11-21T10:00:00.000Z', ...(paneId ? { pane: { id: paneId, createdAt: null } } : {}),
  }) as unknown as LiveAgent;
  // The order of the route: a question first.
  const dialogOf = (_agent: LiveAgent, screen: string) =>
    showsQuestionDialog(screen) ? 'question' as const : showsApprovalDialog(screen) ? 'permission' as const : null;
  const PERMISSION = '  3. No, and tell Claude what to do differently (esc)';
  const QUESTION = '  4. Chat about this';

  it('marks a working agent whose pane shows a dialog, and reads no other pane', async () => {
    const screens: Record<string, string> = { '%1': PERMISSION, '%2': 'running', '%3': QUESTION };
    const screenOf = vi.fn(async (paneId: string) => screens[paneId] ?? null);
    const agents = await withPaneDialogs(
      [agent('a', 'tool', '%1'), agent('b', 'tool', '%2'), agent('c', 'thinking', '%3'), agent('d', 'tool'), agent('e', 'waiting', '%4')],
      screenOf, dialogOf, new Map(), '2026-11-21T10:05:00.000Z',
    );
    expect(agents.map((a) => [a.sessionId, a.state, a.waitingReason, a.stateSince])).toEqual([
      ['a', 'waiting', 'permission', '2026-11-21T10:05:00.000Z'],
      ['b', 'tool', undefined, '2026-11-21T10:00:00.000Z'],
      ['c', 'waiting', 'question', '2026-11-21T10:05:00.000Z'],
      ['d', 'tool', undefined, '2026-11-21T10:00:00.000Z'],
      ['e', 'waiting', undefined, '2026-11-21T10:00:00.000Z'],
    ]);
    expect(screenOf.mock.calls.map(([paneId]) => paneId)).toEqual(['%1', '%2', '%3']);
  });

  it('adds the dialog the pane shows, also to an agent the transcript shows as asking', async () => {
    const view = { kind: 'question' as const, text: 'Which color?', options: [], answerable: true, signature: '0123456789abcdef' };
    const asking = { ...agent('q', 'waiting', '%5'), waitingReason: 'question' as const };
    const agents = await withPaneDialogs(
      [agent('c', 'thinking', '%3'), asking, agent('b', 'tool', '%2')],
      async (paneId) => (paneId === '%2' ? 'running' : QUESTION), dialogOf, new Map(), '2026-11-21T10:05:00.000Z',
      () => view,
    );
    expect(agents.map((a) => [a.sessionId, a.state, a.waitingReason, a.stateSince, a.dialog])).toEqual([
      ['c', 'waiting', 'question', '2026-11-21T10:05:00.000Z', view],
      ['q', 'waiting', 'question', '2026-11-21T10:00:00.000Z', view],
      ['b', 'tool', undefined, '2026-11-21T10:00:00.000Z', undefined],
    ]);
  });

  it('keeps the time a dialog was first seen, and starts again for a new dialog', async () => {
    const seen: PaneDialogsSeen = new Map();
    let screen = QUESTION;
    const read = (now: string) => withPaneDialogs([agent('c', 'thinking', '%3')], async () => screen, dialogOf, seen, now);
    expect((await read('2026-11-21T10:05:00.000Z'))[0].stateSince).toBe('2026-11-21T10:05:00.000Z');
    expect((await read('2026-11-21T10:05:30.000Z'))[0].stateSince).toBe('2026-11-21T10:05:00.000Z');
    screen = 'thinking';
    expect((await read('2026-11-21T10:06:00.000Z'))[0].state).toBe('thinking');
    expect(seen.size).toBe(0);
    screen = QUESTION;
    expect((await read('2026-11-21T10:07:00.000Z'))[0].stateSince).toBe('2026-11-21T10:07:00.000Z');
  });
});

