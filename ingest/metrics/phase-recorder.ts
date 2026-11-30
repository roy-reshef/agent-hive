/**
 * Phase recorder: logs when each live agent starts to work, starts to wait
 * for you, or leaves the live agents, for the metrics.
 *
 * WHAT: every PHASE_RECORD_MS, and soon after the pane watch sees a change,
 * ingest reads the live agents (as GET /api/v1/live-agents does) and writes a
 * row to agent_phases for each agent whose phase changed (db/metrics-log.ts).
 * When ingest stops, it closes each open phase with a 'gone' row.
 * WHY in ingest, not in the page: the metrics must count the waits while no
 * dashboard page is open too.
 * WHY a phase starts at the agent's stateSince, not at the read: the
 * transcript tells when a turn ended, so a read 10 s later still logs the
 * right time. A permission prompt has no transcript record; the pane watch
 * sees it in 2 s and pokes the recorder. The same is true when the prompt
 * closes, so the work after it starts at the read (see phaseStart).
 * WHY 'gone' at a stop: the claude processes stop with the computer too, and
 * a phase left open would run until the next start.
 *
 * @module ingest/metrics/phase-recorder
 */

import type { LiveAgent } from '../../types/hive.js';
import type { AgentPhase, PhaseRow } from '../db/metrics-log.js';
import { logger } from '../logger.js';

/** How often the recorder reads the live agents when nothing pokes it. */
export const PHASE_RECORD_MS = 10_000;

/**
 * How long a 'gone' row still counts as the last phase of its session at a
 * start (see readLastPhases): longer than a night with the computer off.
 */
export const GONE_KEPT_MS = 24 * 60 * 60 * 1000;

/**
 * The phase of a live agent: working while it thinks or runs a tool, else
 * the reason it waits.
 *
 * WHY 'turn_done' for a wait with no reason: [likely] never happens, every
 * waiting state has one (deriveLiveState).
 *
 * @param agent - The live agent
 */
export function phaseOf(agent: Pick<LiveAgent, 'state' | 'waitingReason'>): AgentPhase {
  return agent.state === 'waiting' ? agent.waitingReason ?? 'turn_done' : 'working';
}

/** The earlier of two ISO times. */
function earlier(a: string, b: string): string {
  return Date.parse(a) <= Date.parse(b) ? a : b;
}

/** The later of two ISO times. */
function later(a: string, b: string): string {
  return Date.parse(a) >= Date.parse(b) ? a : b;
}

/**
 * When a phase starts: the agent's stateSince, but not after the read, and
 * not before the last row of its session.
 *
 * WHAT: a stateSince before the last row gives the time of that row when it
 * is 'gone', and the time of the read when it is not.
 * WHY 'gone' keeps its time: after a restart of ingest, the stateSince of an
 * agent can be older than the 'gone' row of the stop. Its phase then goes on
 * from the stop.
 * WHY the read for other rows: when you allow a tool, the agent works again
 * but the transcript gets no record, so its stateSince is the tool call, from
 * before the prompt. The time of the prompt's own row made each such wait
 * 0 s long. The read comes about 2 s after the dialog closes, because the
 * pane watch pokes the recorder.
 *
 * @param since  - The agent's stateSince, if it has one
 * @param before - The last phase row of the session, if any
 * @param nowIso - The time of the read
 */
export function phaseStart(since: string | null, before: PhaseRow | undefined, nowIso: string): string {
  const start = since && !Number.isNaN(Date.parse(since)) ? earlier(since, nowIso) : nowIso;
  if (!before || Date.parse(start) >= Date.parse(before.at)) return start;
  return before.phase === 'gone' ? before.at : later(nowIso, before.at);
}

/**
 * The phase rows to add after one read of the live agents.
 *
 * WHAT: a row for each agent with no last phase, another phase, or a new wait
 * of the same kind (another stateSince: the next turn ended); a 'gone' row for
 * each last phase that is not 'gone' and whose agent is not live now.
 * WHY one phase for all work: the state goes from thinking to a tool and back
 * many times a turn, and the metrics need only work against waits.
 * WHY a row is never before the last row of its session, nor after now: the
 * rows of a session must follow in time (see phaseStart).
 *
 * @param last   - The last phase row of each session (readLastPhases, then the rows added since)
 * @param agents - The live agents now
 * @param nowIso - The time of the read
 * @returns The rows, in time order for each session
 */
export function phaseChanges(last: ReadonlyMap<string, PhaseRow>, agents: readonly LiveAgent[], nowIso: string): PhaseRow[] {
  const rows: PhaseRow[] = [];
  const live = new Set<string>();
  for (const agent of agents) {
    live.add(agent.sessionId);
    const phase = phaseOf(agent);
    const since = agent.stateSince;
    const before = last.get(agent.sessionId);
    if (before && before.phase === phase && (phase === 'working' || before.since === since)) continue;
    rows.push({ sessionId: agent.sessionId, phase, at: phaseStart(since, before, nowIso), since });
  }
  for (const [sessionId, before] of last) {
    if (before.phase !== 'gone' && !live.has(sessionId)) {
      rows.push({ sessionId, phase: 'gone', at: later(nowIso, before.at), since: null });
    }
  }
  return rows;
}

/** What the recorder reads and writes; fakes in tests. */
export interface PhaseRecorderDeps {
  /** Reads the live agents, with the time of the read */
  readAgents: () => Promise<{ agents: readonly LiveAgent[]; nowIso: string }>;
  /** The last phase row of each session (readLastPhases) */
  readLast: () => Map<string, PhaseRow>;
  /** Adds phase rows (insertPhases) */
  write: (rows: readonly PhaseRow[]) => void;
}

/** A running recorder. */
export interface PhaseRecorder {
  /** Read the live agents soon: something changed */
  poke: () => void;
  /** Stop, and close each open phase with a 'gone' row at nowIso */
  stop: (nowIso: string) => Promise<void>;
}

/**
 * Start the recorder: a read now, then one each intervalMs, and one soon
 * after each poke. Reads never overlap: a poke during a read gives one more
 * read after it.
 *
 * @param deps       - The live agents and the phase log
 * @param intervalMs - Time from one read to the next
 */
export function startPhaseRecorder(deps: PhaseRecorderDeps, intervalMs: number = PHASE_RECORD_MS): PhaseRecorder {
  let last: Map<string, PhaseRow> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | null = null;
  let again = false;
  let stopped = false;

  const add = (rows: readonly PhaseRow[]) => {
    deps.write(rows);
    for (const row of rows) last!.set(row.sessionId, row);
  };

  const record = async () => {
    const { agents, nowIso } = await deps.readAgents();
    if (stopped) return;
    last ??= deps.readLast();
    add(phaseChanges(last, agents, nowIso));
  };

  const run = () => {
    clearTimeout(timer);
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    running = record()
      .catch((err) => logger.warn('[phases] Could not log the agent phases:', err))
      .finally(() => {
        running = null;
        if (stopped) return;
        if (again) {
          again = false;
          run();
          return;
        }
        timer = setTimeout(run, intervalMs);
        // The recorder alone does not keep ingest running.
        timer.unref?.();
      });
  };
  run();

  return {
    poke: run,
    stop: async (nowIso) => {
      stopped = true;
      clearTimeout(timer);
      await running;
      try {
        last ??= deps.readLast();
        add(phaseChanges(last, [], nowIso));
      } catch (err) {
        logger.warn('[phases] Could not close the agent phases:', err);
      }
    },
  };
}
