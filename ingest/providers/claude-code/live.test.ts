import { describe, expect, it } from 'vitest';
import type { BackgroundJob } from '@/types/hive';
import { claudeLiveSignals, jobSpans, withLastRuns, type ScheduledRun, type TimedBackgroundCall } from './live';

describe('claudeLiveSignals.describeTool', () => {
  it('gives family, server and input summary of an MCP tool', () => {
    expect(claudeLiveSignals.describeTool('mcp__claude_ai_Atlassian_MCP__get_issue', null)).toEqual({
      family: 'MCP',
      server: 'atlassian',
      input: 'get issue',
    });
  });

  it('summarizes a file tool by its file name and has no server', () => {
    expect(claudeLiveSignals.describeTool('Edit', '/repo/src/app.ts')).toEqual({
      family: 'Edit',
      server: undefined,
      input: 'app.ts',
    });
  });
});

describe('claudeLiveSignals.systemMarkers', () => {
  it('matches the system records the Claude parser writes', () => {
    expect(claudeLiveSignals.systemMarkers).toEqual({
      compaction: 'Context compacted',
      interrupted: '[Request interrupted',
    });
  });
});

describe('jobSpans', () => {
  const at = (minute: number) => `2026-11-22T12:${String(minute).padStart(2, '0')}:00.000Z`;
  const NOW = Date.parse(at(59));
  const SINCE = Date.parse(at(10));
  const none = new Map<string, string>();
  const bash = (minute: number, results: Array<[string, string]>, id = 'b1'): TimedBackgroundCall => ({
    toolId: `toolu_${id}`, name: 'Bash', input: { command: 'gh run watch', description: 'Watch CI' }, at: at(minute),
    results: [`Command running in background with ID: ${id}. Output is being written to: /tmp/x`, ...results.map(([text]) => text)],
    resultTimes: [at(minute), ...results.map(([, time]) => time)],
  });
  const done = '<task-notification> <task-id>b1</task-id> <status>completed</status> </task-notification>';

  it('ends a job at the notice that ends it, and leaves out one that ended before the span', () => {
    expect(jobSpans([bash(20, [[done, at(31)]])], none, SINCE, NOW)).toEqual([
      { key: 'toolu_b1', kind: 'bash', label: 'Watch CI', start: at(20), end: at(31) },
    ]);
    expect(jobSpans([bash(1, [[done, at(5)]])], none, SINCE, NOW)).toEqual([]);
  });

  it('ends a job at its TaskStop, and gives no end to one that has none', () => {
    expect(jobSpans([bash(20, [])], new Map([['b1', at(40)]]), SINCE, NOW)[0].end).toBe(at(40));
    expect(jobSpans([bash(20, [])], none, SINCE, NOW)[0].end).toBeNull();
  });

  it('ends a Monitor that is not persistent at its timeout, once that time passed', () => {
    const monitor = (timeoutMin: number): TimedBackgroundCall => ({
      toolId: 'toolu_m', name: 'Monitor', input: { command: 'tail -f log', timeout_ms: timeoutMin * 60_000 }, at: at(20),
      results: ['Monitor started (task m1, expires in 30m unless the source ends first'], resultTimes: [at(20)],
    });
    expect(jobSpans([monitor(30)], none, SINCE, NOW)[0].end).toBe(at(50));
    expect(jobSpans([monitor(60)], none, SINCE, NOW)[0].end).toBeNull();
  });

  it('skips a call that started no job and a call with no time', () => {
    const refused = { ...bash(20, []), results: ['Permission denied'] };
    expect(jobSpans([refused, { ...bash(20, []), at: null }], none, SINCE, NOW)).toEqual([]);
  });
});

describe('withLastRuns', () => {
  const at = (minute: number) => `2026-11-26T08:${String(minute).padStart(2, '0')}:00.000Z`;
  const cron = (taskId: string): BackgroundJob => ({
    key: `toolu_${taskId}`, kind: 'cron', taskId, label: 'check', startedAt: at(0), schedule: '7 * * * *', recurring: true,
  });
  const loop: BackgroundJob = { key: 'loop', kind: 'loop', label: '/loop', startedAt: at(0), nextRunAt: at(59) };
  const bash: BackgroundJob = { key: 'toolu_b', kind: 'bash', taskId: 'b1', label: 'build', startedAt: at(0) };
  const run = (taskId: string, minute: number, isLoop = false): ScheduledRun => ({ taskId, loop: isLoop, at: at(minute) });

  it('gives a cron its newest run and the /loop its newest /loop run; a job that runs once gets none', () => {
    const runs = [run('c1', 10), run('w1', 20, true), run('c1', 30), run('b1', 35), run('w2', 40, true)];
    expect(withLastRuns([cron('c1'), cron('c2'), loop, bash], runs).map((job) => job.lastRunAt))
      .toEqual([at(30), undefined, at(40), undefined]);
  });

  it('does not give the /loop the runs of a cron that is a /loop with an interval', () => {
    expect(withLastRuns([cron('c1'), loop], [run('c1', 10, true)]).map((job) => job.lastRunAt)).toEqual([at(10), undefined]);
  });
});
