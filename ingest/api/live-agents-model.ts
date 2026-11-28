/**
 * Live agents model: the pure rules behind GET /api/v1/live-agents.
 *
 * WHAT: maps the last stored records of a session to what it does now
 * (thinking, using a tool, waiting for you), and adds panes and approvals.
 *
 * WHY separate from the route: these rules decide what the Hive shows. They
 * have no DB access, so each rule has a unit test. Provider rules (tool
 * families, record markers, dialogs) come in through IngestProvider.live.
 *
 * @module ingest/api/live-agents-model
 */

import type { DialogView, LiveAgent, LiveState, LiveTool, WaitingReason } from '../../types/hive.js';
import type { LiveSignals } from '../providers/types.js';
import type { SessionPane } from '../terminal/tmux.js';

/** A stored message, newest first, as the route reads it. */
export interface RecentMessage {
  ordinal: number;
  role: string;
  /** The first characters of the content. */
  content: string;
  timestamp: string | null;
}

/** A recent tool call with the ordinal of the message that called it. */
export interface RecentTool extends LiveTool {
  messageOrdinal: number;
}

/** The tool without the ordinal, as the response carries it. */
export function toLiveTool(tool: RecentTool): LiveTool {
  const { id, name, family, server, input, status, at } = tool;
  return { id, name, family, ...(server ? { server } : {}), input, status, at };
}

export interface DerivedState {
  state: LiveState;
  waitingReason?: WaitingReason;
  stateSince: string | null;
  currentTool?: LiveTool;
}

/** Content prefixes of the provider's system records that the state rules read. */
export type SystemMarkers = LiveSignals['systemMarkers'];

/** True for the system record that a compaction writes. */
function isCompaction(message: RecentMessage, markers: SystemMarkers): boolean {
  return message.role === 'system' && message.content.startsWith(markers.compaction);
}

/**
 * What a live session does now, from its last records.
 *
 * Rules, in order:
 * 0. No messages yet: waiting (new session), since the session start. WHY:
 *    after /clear the new session file holds only local command records,
 *    which are not stored as messages. The agent waits for your first prompt.
 * 1. Pending tools count only when they belong to the last assistant message
 *    and only tool results came after it. Older pending tools were
 *    interrupted and stay pending forever.
 * 2. A pending AskUserQuestion: waiting (it asked you a question).
 * 3. Another pending tool: using that tool (the newest one).
 * 4. Else the last record decides: your prompt or a tool result means
 *    thinking; a final reply means waiting (turn done); "[Request
 *    interrupted" means waiting (interrupted).
 * 5. A compaction keeps the state of the turn it fell in, so the records
 *    before it decide: after a final reply the agent still waits (a
 *    /compact, or a compaction while idle); inside a turn it goes on. Only
 *    compactions and no other record: thinking.
 *
 * @param messages - The last messages of the session, newest first
 * @param tools    - The last tool calls of the session, oldest first
 * @param fallbackSince - When there are no messages yet (session start)
 * @param markers  - The provider's compaction and interrupt record prefixes
 */
export function deriveLiveState(
  messages: RecentMessage[],
  tools: RecentTool[],
  fallbackSince: string | null,
  markers: SystemMarkers
): DerivedState {
  const last = messages[0];
  if (!last) return { state: 'waiting', waitingReason: 'new_session', stateSince: fallbackSince };
  if (isCompaction(last, markers)) {
    const before = messages.findIndex((message) => !isCompaction(message, markers));
    if (before > 0) return deriveLiveState(messages.slice(before), tools, fallbackSince, markers);
  }

  const lastAssistantIndex = messages.findIndex((message) => message.role === 'assistant');
  const lastAssistant = messages[lastAssistantIndex];
  const onlyResultsAfter = lastAssistantIndex >= 0 &&
    messages.slice(0, lastAssistantIndex).every((message) => message.role === 'tool_result');
  const pending = lastAssistant && onlyResultsAfter
    ? tools.filter((tool) => tool.status === 'pending' && tool.messageOrdinal === lastAssistant.ordinal)
    : [];

  if (pending.some((tool) => tool.family === 'Ask')) {
    return { state: 'waiting', waitingReason: 'question', stateSince: lastAssistant.timestamp };
  }
  if (pending.length > 0) {
    return { state: 'tool', currentTool: toLiveTool(pending[pending.length - 1]), stateSince: lastAssistant.timestamp };
  }

  switch (last.role) {
    case 'assistant':
      return { state: 'waiting', waitingReason: 'turn_done', stateSince: last.timestamp };
    case 'system':
      return last.content.startsWith(markers.interrupted)
        ? { state: 'waiting', waitingReason: 'interrupted', stateSince: last.timestamp }
        : { state: 'thinking', stateSince: last.timestamp };
    default:
      return { state: 'thinking', stateSince: last.timestamp };
  }
}

/** A dialog on a pane screen that waits for you. */
export type PaneDialog = Extract<WaitingReason, 'permission' | 'question'>;

/** Session id -> the dialog seen on its pane, and when it was first seen (ISO). */
export type PaneDialogsSeen = Map<string, { dialog: PaneDialog; since: string }>;

/**
 * The agents, with each one whose pane shows a dialog marked as waiting for
 * you: for permission (a tool or a plan) or for a question. Each such agent
 * also gets the dialog itself (viewOf), so the dashboard can show and answer it.
 *
 * WHAT: reads the screen of every pane agent that the transcript shows as
 * working (thinking or using a tool), or as asking you. The state starts when
 * this dialog was first seen; `seen` keeps that time from one read to the
 * next. An agent the transcript shows as asking keeps its own state and time.
 * WHY every working agent, not only one with a tool: claude writes a
 * question to the transcript only after you answer, so the transcript shows
 * that agent as thinking while it waits.
 * WHY the first-seen time: the transcript has no time for the dialog. The
 * notifier counts its wait from this time, not from the last record.
 *
 * @param agents   - The live agents
 * @param screenOf - Reads a pane's screen; null when it cannot
 * @param dialogOf - The provider's dialog check for one agent's screen
 * @param seen     - The dialogs seen so far; updated for the agents read
 * @param nowIso   - The time of this read
 * @param viewOf   - The provider's dialog reader for one agent's screen
 */
export async function withPaneDialogs(
  agents: LiveAgent[],
  screenOf: (paneId: string) => Promise<string | null>,
  dialogOf: (agent: LiveAgent, screen: string) => PaneDialog | null,
  seen: PaneDialogsSeen,
  nowIso: string,
  viewOf: (agent: LiveAgent, screen: string) => DialogView | null = () => null,
): Promise<LiveAgent[]> {
  return Promise.all(agents.map(async (agent) => {
    const asks = agent.state === 'waiting' && (agent.waitingReason === 'question' || agent.waitingReason === 'permission');
    if ((agent.state === 'waiting' && !asks) || !agent.pane) {
      seen.delete(agent.sessionId);
      return agent;
    }
    const screen = await screenOf(agent.pane.id);
    const dialog = screen ? dialogOf(agent, screen) : null;
    if (!screen || !dialog) {
      seen.delete(agent.sessionId);
      return agent;
    }
    const view = viewOf(agent, screen);
    const withView = view ? { ...agent, dialog: view } : agent;
    if (asks) return withView;
    const before = seen.get(agent.sessionId);
    const since = before?.dialog === dialog ? before.since : nowIso;
    seen.set(agent.sessionId, { dialog, since });
    return { ...withView, state: 'waiting' as const, waitingReason: dialog, stateSince: since };
  }));
}

/**
 * Context size from a message's stored token usage: input plus cache tokens.
 *
 * @param tokenUsageJson - messages.token_usage_json
 * @returns Tokens, or undefined when the message has no usage
 */
export function contextTokensOf(tokenUsageJson: string | null | undefined): number | undefined {
  if (!tokenUsageJson) return undefined;
  try {
    const usage = JSON.parse(tokenUsageJson) as Record<string, unknown>;
    const n = (key: string) => (typeof usage[key] === 'number' ? (usage[key] as number) : 0);
    const total = n('inputTokens') + n('cacheReadTokens') + n('cacheWriteTokens');
    return total > 0 ? total : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The live agents of the claude panes that have no transcript in the index.
 *
 * WHAT: one agent for each pane whose session id is not in `known`. It waits
 * as a new session since its pane started, with no turns and no tools. Its
 * project is the pane folder and its name is empty, so the sidebar labels it
 * with the folder. newAgentName holds the tmux session name for its page.
 * WHY: claude writes no transcript before the first prompt, and a pane tag can
 * hold an id that has no file. The agents come from the transcripts, so such a
 * claude was on no list, and you could forget it.
 *
 * @param panes - Session id -> pane, from listSessionPanes
 * @param known - The session ids that have a row in the DB
 * @returns The agents, without their pane (see withPanes)
 */
export function paneOnlyAgents(panes: ReadonlyMap<string, SessionPane>, known: ReadonlySet<string>): LiveAgent[] {
  return [...panes].filter(([sessionId]) => !known.has(sessionId)).map(([sessionId, pane]) => {
    const startedAt = pane.createdAtMs ? new Date(pane.createdAtMs).toISOString() : null;
    return {
      sessionId,
      project: pane.cwd ?? '',
      name: '',
      turns: 0,
      startedAt,
      updatedAt: null,
      state: 'waiting',
      waitingReason: 'new_session',
      stateSince: startedAt,
      recentTools: [],
      skills: [],
      workers: 0,
      workerAgents: [],
      lastCompactionAt: null,
      outputTokensLastMinute: 0,
      backgroundJobs: 0,
      wakeAt: null,
      jobs: [],
      newAgentName: pane.tmuxSession,
    };
  });
}

/**
 * Add each agent's agenthive tmux pane.
 *
 * WHY: the sidebar shows one icon per pane, in a fixed order, and links it to
 * the terminal. The pane id stays when /clear gives the claude a new session id.
 *
 * @param agents - The live agents
 * @param panes  - Session id -> pane, from listSessionPanes
 * @returns New agents; an agent without a pane is returned as it is
 */
export function withPanes(agents: LiveAgent[], panes: ReadonlyMap<string, SessionPane>): LiveAgent[] {
  return agents.map((agent) => {
    const pane = panes.get(agent.sessionId);
    if (!pane) return agent;
    const createdAt = pane.createdAtMs ? new Date(pane.createdAtMs).toISOString() : null;
    return { ...agent, pane: { id: pane.paneId, createdAt } };
  });
}
