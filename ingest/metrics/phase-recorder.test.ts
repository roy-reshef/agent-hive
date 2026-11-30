/**
 * Phase recorder tests
 *
 * WHY: the metrics count the time between these rows. A row too many counts
 * a turn twice, a row too few merges two waits, and a row out of time order
 * gives a negative wait.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LiveAgent } from '../../types/hive.js';
import type { PhaseRow } from '../db/metrics-log.js';
import { phaseChanges, phaseOf, phaseStart, startPhaseRecorder } from './phase-recorder.js';

const agent = (sessionId: string, state: LiveAgent['state'], waitingReason?: LiveAgent['waitingReason'], stateSince: string | null = null): LiveAgent => ({
  sessionId, project: '/work/app', name: sessionId, turns: 1, startedAt: null, updatedAt: null,
  state, waitingReason, stateSince, recentTools: [], skills: [], workers: 0, workerAgents: [],
  lastCompactionAt: null, outputTokensLastMinute: 0, backgroundJobs: 0, wakeAt: null, jobs: [],
});

const T = (minute: number) => new Date(Date.UTC(2026, 10, 29, 10, minute)).toISOString();
const row = (sessionId: string, phase: PhaseRow['phase'], at: string, since: string | null = at): PhaseRow => ({ sessionId, phase, at, since });

describe('phaseOf', () => {
  it('is working while the agent thinks or runs a tool, else the reason it waits', () => {
    expect(phaseOf({ state: 'thinking' })).toBe('working');
    expect(phaseOf({ state: 'tool' })).toBe('working');
    expect(phaseOf({ state: 'waiting', waitingReason: 'permission' })).toBe('permission');
    expect(phaseOf({ state: 'waiting', waitingReason: 'turn_done' })).toBe('turn_done');
  });
});

describe('phaseStart', () => {
  it('is the stateSince when it is after the last row and not after the read', () => {
    expect(phaseStart(T(3), row('a', 'working', T(1)), T(5))).toBe(T(3));
    expect(phaseStart(T(9), undefined, T(5))).toBe(T(5));
    expect(phaseStart(null, undefined, T(5))).toBe(T(5));
  });

  it('goes on from a gone row after a restart', () => {
    expect(phaseStart(T(1), row('a', 'gone', T(4), null), T(5))).toBe(T(4));
  });

  it('is the read when the agent works again after a prompt: its stateSince is from before the prompt', () => {
    expect(phaseStart(T(1), row('a', 'permission', T(2)), T(5))).toBe(T(5));
  });
});

describe('phaseChanges', () => {
  it('starts a phase at the stateSince of a new agent', () => {
    expect(phaseChanges(new Map(), [agent('a', 'waiting', 'turn_done', T(1))], T(5))).toEqual([row('a', 'turn_done', T(1))]);
  });

  it('adds no row while the phase goes on, also when the work moves from tool to tool', () => {
    const last = new Map([['a', row('a', 'working', T(1))], ['b', row('b', 'question', T(2))]]);
    const agents = [agent('a', 'tool', undefined, T(4)), agent('b', 'waiting', 'question', T(2))];
    expect(phaseChanges(last, agents, T(5))).toEqual([]);
  });

  it('adds a row for a new wait of the same kind: the next turn ended', () => {
    const last = new Map([['a', row('a', 'turn_done', T(1))]]);
    expect(phaseChanges(last, [agent('a', 'waiting', 'turn_done', T(3))], T(5))).toEqual([row('a', 'turn_done', T(3))]);
  });

  it('ends a permission wait when the read sees the agent work again, not at the wait start', () => {
    const last = new Map([['a', row('a', 'permission', T(2))]]);
    expect(phaseChanges(last, [agent('a', 'tool', undefined, T(1))], T(5))).toEqual([row('a', 'working', T(5), T(1))]);
  });

  it('closes the phase of an agent that left with a gone row at the read, once', () => {
    const last = new Map([['a', row('a', 'working', T(1))], ['b', row('b', 'gone', T(2), null)]]);
    expect(phaseChanges(last, [], T(5))).toEqual([row('a', 'gone', T(5), null)]);
  });

  it('never starts a phase before the last row of its session, nor after the read', () => {
    const last = new Map([['a', row('a', 'gone', T(4), null)]]);
    expect(phaseChanges(last, [agent('a', 'waiting', 'turn_done', T(1))], T(5))).toEqual([row('a', 'turn_done', T(4), T(1))]);
    expect(phaseChanges(new Map(), [agent('b', 'waiting', 'turn_done', T(9))], T(5))).toEqual([row('b', 'turn_done', T(5), T(9))]);
    expect(phaseChanges(new Map(), [agent('c', 'thinking', undefined, null)], T(5))).toEqual([row('c', 'working', T(5), null)]);
  });
});

describe('startPhaseRecorder', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads at the start, after each interval and after a poke, and closes the open phases on stop', async () => {
    vi.useFakeTimers();
    let agents = [agent('a', 'thinking', undefined, T(1))];
    const written: PhaseRow[] = [];
    const readAgents = vi.fn(async () => ({ agents, nowIso: T(2) }));
    const recorder = startPhaseRecorder({ readAgents, readLast: () => new Map(), write: (rows) => written.push(...rows) }, 1_000);

    await vi.advanceTimersByTimeAsync(0);
    expect(written).toEqual([row('a', 'working', T(1))]);

    agents = [agent('a', 'waiting', 'turn_done', T(2))];
    await vi.advanceTimersByTimeAsync(1_000);
    expect(written.at(-1)).toEqual(row('a', 'turn_done', T(2)));

    recorder.poke();
    await vi.advanceTimersByTimeAsync(0);
    expect(readAgents).toHaveBeenCalledTimes(3);
    expect(written).toHaveLength(2);

    await recorder.stop(T(9));
    expect(written.at(-1)).toEqual(row('a', 'gone', T(9), null));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(readAgents).toHaveBeenCalledTimes(3);
  });

  it('starts from the last phases in the DB, and goes on after a failed read', async () => {
    vi.useFakeTimers();
    const written: PhaseRow[] = [];
    const readAgents = vi.fn()
      .mockRejectedValueOnce(new Error('tmux is gone'))
      .mockResolvedValue({ agents: [agent('a', 'waiting', 'turn_done', T(1))], nowIso: T(3) });
    const recorder = startPhaseRecorder({
      readAgents,
      readLast: () => new Map([['a', row('a', 'turn_done', T(1))]]),
      write: (rows) => written.push(...rows),
    }, 1_000);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(readAgents).toHaveBeenCalledTimes(2);
    expect(written).toEqual([]);
    await recorder.stop(T(4));
  });
});
