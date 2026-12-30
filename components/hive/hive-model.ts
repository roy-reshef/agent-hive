/**
 * Hive model: live agent snapshots in, bee views and log events out.
 *
 * WHAT: keeps one bee per live session and one small bee per working
 * subagent (worker). Each snapshot from /live-agents adds the tool calls the
 * page has not seen to the bee's queue (a burst of the same tool becomes one
 * combo, such as "Read x5") and writes log events (went live, a tool, needs
 * you, you replied, compacted, worker out, worker done, went home). Each bee
 * shows each queued tool for at least MIN_TOOL_MS.
 *
 * WHY separate from the 3D scene: these rules decide what you see, and they
 * have no WebGL, so they have unit tests. The scene only draws BeeView.
 * WHY a queue: most tools end in milliseconds, between two snapshots. Without
 * the queue they would never show.
 *
 * Functions return new objects; the page keeps the latest model in a ref.
 */

import type { LiveAgent, LiveState, LiveTool, LiveWorker, ToolFamily, WaitingReason } from '@/types/hive'
import { agentAttention, needsYou, type SeenSessions } from '@/lib/hive/attention'
import { isMuted, type MutedSessions } from '@/lib/hive/muted-sessions'

/** Shortest time a tool stays on screen. */
export const MIN_TOOL_MS = 1200
/** Length of the enter and leave animations. */
export const MOVE_MS = 1400
/** Longest backlog of tools per bee; older ones are only in the log. */
export const MAX_QUEUE = 4
/** Log lines kept. */
export const LOG_LIMIT = 60
/** Context fill from which the honey glows: compaction is near. */
export const HONEY_GLOW_FILL = 0.85

export interface ShownTool {
  id: string
  family: ToolFamily
  server?: string
  input: string
  status: LiveTool['status']
  /** Tools of a burst shown as one (combo), 1 when alone. */
  count: number
}

export interface Bee {
  agent: LiveAgent
  /** The main session of a worker; null for a main session. */
  parentId: string | null
  enteredAt: number
  /** When the session left the live list; null while live. */
  leftAt: number | null
  seenTools: ReadonlySet<string>
  queue: ShownTool[]
  showing: { tool: ShownTool; since: number } | null
  /** Show the error flash until this time. */
  errorUntil: number
}

export type HiveEventKind =
  | 'live' | 'home' | 'tool' | 'skill' | 'error' | 'needs' | 'replied' | 'compact' | 'worker'

export interface HiveEvent {
  id: number
  at: number
  sessionId: string
  /** Name of the main bee the event is about (a worker's events use its parent). */
  who: string
  kind: HiveEventKind
  text: string
}

export interface HiveModel {
  bees: ReadonlyMap<string, Bee>
  events: HiveEvent[]
  nextEventId: number
}

export interface BeeView {
  sessionId: string
  /** Project path: the key of the bee's hole. */
  project: string
  /** Session name (main bee) or the task (worker). */
  label: string
  /** Set for a worker: the bee it flies out of and back to. */
  parentSessionId?: string
  worker: boolean
  phase: 'entering' | 'present' | 'leaving'
  /** 0 to 1 within the enter or leave animation. */
  phaseProgress: number
  activity: LiveState
  tool?: ShownTool
  waitingReason?: WaitingReason
  skills: string[]
  error: boolean
  profile?: string
  /** Context size over the window, 0 to 1; undefined when unknown. */
  contextFill?: number
  /** Time of the last compaction, to drain the honey once. */
  lastCompactionAt: string | null
}

export function createHiveModel(): HiveModel {
  return { bees: new Map(), events: [], nextEventId: 1 }
}

/**
 * Last part of a project path, for display.
 *
 * @param project - The session cwd, such as /home/me/dev/agent-hive
 */
export function projectLabel(project: string): string {
  const parts = project.replace(/\/+$/, '').split('/').filter(Boolean)
  return parts[parts.length - 1] || project || 'default'
}

/**
 * Name of a main bee: the work item of a loop agent, else the session name,
 * or the project folder when the session has no name yet.
 *
 * WHY the name first: many sessions run in one folder, and the folder alone
 * does not tell them apart.
 * WHY the work item for a loop agent: its session name is the start of its
 * first prompt, which is the same for every item.
 *
 * @param agent - The live session
 */
export function agentLabel(agent: Pick<LiveAgent, 'name' | 'project'> & Partial<Pick<LiveAgent, 'factory'>>): string {
  if (agent.factory) return `${agent.factory.key}: ${agent.factory.title}`
  return agent.name.trim() || projectLabel(agent.project)
}

/**
 * How long ago, in words: 45 s, 3 min, 2 h.
 *
 * @param iso   - Start time
 * @param nowMs - Current time
 */
export function sinceText(iso: string | null, nowMs: number): string {
  if (!iso) return ''
  const seconds = Math.max(0, Math.round((nowMs - Date.parse(iso)) / 1000))
  if (seconds < 90) return `${seconds} s`
  if (seconds < 5400) return `${Math.round(seconds / 60)} min`
  return `${Math.round(seconds / 3600)} h`
}

/** Text for a tool in the log and on the name plate. */
export function toolText(tool: Pick<ShownTool, 'family' | 'server' | 'input'> & { count?: number }): string {
  const head = `${tool.family === 'MCP' ? `MCP ${tool.server ?? ''}`.trim() : tool.family}${tool.count && tool.count > 1 ? ` x${tool.count}` : ''}`
  return tool.input ? `${head}: ${tool.input}` : head
}

/**
 * Group a run of tools of the same family and server into combos.
 *
 * WHY: five reads in a row should show as one book with "x5", not five
 * flashes of 1.2 s each. A pending or failed tool stays alone, so its state
 * shows.
 *
 * @param tools - New tools, oldest first
 * @returns Combos, oldest first; each keeps the id and input of its last tool
 */
export function groupCombos(tools: LiveTool[]): ShownTool[] {
  const shown: ShownTool[] = []
  for (const tool of tools) {
    const last = shown[shown.length - 1]
    const groupable = tool.status === 'success'
    if (last && groupable && last.status === 'success' && last.family === tool.family && last.server === tool.server) {
      shown[shown.length - 1] = { ...last, id: tool.id, input: tool.input, count: last.count + 1 }
      continue
    }
    shown.push({
      id: tool.id, family: tool.family, ...(tool.server ? { server: tool.server } : {}),
      input: tool.input, status: tool.status, count: 1,
    })
  }
  return shown
}

/** The hive log line for each waiting reason; null writes no line. */
const WAITING_TEXT: Record<WaitingReason, string | null> = {
  question: 'needs you: asked a question',
  permission: 'needs you: waits for approval',
  turn_done: 'needs you: turn done',
  interrupted: 'needs you: stopped',
  // A new session (such as after /clear) did no work, so it needs nothing from you.
  new_session: null,
}

/**
 * The "needs you" log line of an agent, or null when it writes none.
 *
 * WHY: only a waiting agent with a reason that needs you gets a line.
 *
 * @param agent - The live agent
 */
function needsText(agent: LiveAgent): string | null {
  return agent.state === 'waiting' && agent.waitingReason ? WAITING_TEXT[agent.waitingReason] : null
}

/** A worker as an agent, so main bees and workers share one bee shape. */
function workerAgent(parent: LiveAgent, worker: LiveWorker): LiveAgent {
  return {
    sessionId: worker.sessionId,
    project: parent.project,
    name: worker.name,
    ...(parent.profile ? { profile: parent.profile } : {}),
    turns: 0,
    startedAt: null,
    updatedAt: null,
    state: worker.state,
    stateSince: worker.stateSince,
    ...(worker.currentTool ? { currentTool: worker.currentTool } : {}),
    recentTools: worker.recentTools,
    skills: [],
    workers: 0,
    workerAgents: [],
    lastCompactionAt: null,
    outputTokensLastMinute: 0,
    backgroundJobs: 0,
    wakeAt: null,
    jobs: [],
  }
}

/**
 * Apply one /live-agents snapshot.
 *
 * A new session gets a bee and marks its past tools as seen, so the page does
 * not replay history. A known session queues its new tools as combos
 * (AskUserQuestion is the waiting state, not an item). A session missing from
 * the snapshot goes home. Workers work the same way, with their own events.
 * A muted session logs no "needs you" lines: they are a signal too.
 *
 * @param model  - The current model
 * @param agents - The snapshot
 * @param now    - Current time in ms
 * @param muted  - The sessions whose notifications are off
 */
export function applySnapshot(model: HiveModel, agents: LiveAgent[], now: number, muted: MutedSessions = {}): HiveModel {
  const bees = new Map(model.bees)
  const events: HiveEvent[] = []
  let nextEventId = model.nextEventId
  const log = (sessionId: string, who: string, kind: HiveEventKind, text: string) => {
    events.push({ id: nextEventId++, at: now, sessionId, who, kind, text })
  }

  const visit = (agent: LiveAgent, parent: LiveAgent | null) => {
    const prev = bees.get(agent.sessionId)
    const parentId = parent?.sessionId ?? null
    const isWorker = parentId !== null
    const who = agentLabel(parent ?? agent)
    if (!prev || prev.leftAt !== null) {
      bees.set(agent.sessionId, {
        agent,
        parentId,
        enteredAt: now,
        leftAt: null,
        seenTools: new Set(agent.recentTools.map((tool) => tool.id)),
        queue: [],
        showing: null,
        errorUntil: 0,
      })
      if (isWorker) {
        log(parentId, who, 'worker', `worker out: ${agent.name || 'subagent'}`)
      } else {
        log(agent.sessionId, who, 'live', 'went live')
        const needs = needsText(agent)
        if (needs && !isMuted(muted, agent.sessionId)) log(agent.sessionId, who, 'needs', needs)
      }
      return
    }

    const fresh = agent.recentTools.filter((tool) => !prev.seenTools.has(tool.id) && tool.family !== 'Ask')
    const combos = groupCombos(fresh)
    let errorUntil = prev.errorUntil
    for (const combo of combos) {
      if (!isWorker) {
        if (combo.family === 'Skill') log(agent.sessionId, who, 'skill', `Skill loaded: ${combo.input}`)
        else log(agent.sessionId, who, 'tool', toolText(combo))
      }
      if (combo.status === 'error') {
        if (!isWorker) log(agent.sessionId, who, 'error', `${combo.family} failed`)
        errorUntil = now + MIN_TOOL_MS
      }
    }

    if (!isWorker) {
      if (agent.state === 'waiting' && prev.agent.state !== 'waiting') {
        const needs = needsText(agent)
        if (needs && !isMuted(muted, agent.sessionId)) log(agent.sessionId, who, 'needs', needs)
      } else if (prev.agent.state === 'waiting' && agent.state !== 'waiting') {
        log(agent.sessionId, who, 'replied', 'you replied')
      }
      if (agent.lastCompactionAt && agent.lastCompactionAt !== prev.agent.lastCompactionAt) {
        log(agent.sessionId, who, 'compact', 'context compacted')
      }
    }

    bees.set(agent.sessionId, {
      ...prev,
      agent,
      seenTools: new Set([...prev.seenTools, ...agent.recentTools.map((tool) => tool.id)]),
      queue: [...prev.queue, ...combos].slice(-MAX_QUEUE),
      errorUntil,
    })
  }

  const live = new Set<string>()
  for (const agent of agents) {
    visit(agent, null)
    live.add(agent.sessionId)
    for (const worker of agent.workerAgents) {
      visit(workerAgent(agent, worker), agent)
      live.add(worker.sessionId)
    }
  }

  for (const [id, bee] of bees) {
    if (!live.has(id) && bee.leftAt === null) {
      bees.set(id, { ...bee, leftAt: now })
      const parent = bee.parentId ? bees.get(bee.parentId)?.agent : undefined
      if (bee.parentId) log(bee.parentId, parent ? agentLabel(parent) : projectLabel(bee.agent.project), 'worker', `worker done: ${bee.agent.name || 'subagent'}`)
      else log(id, agentLabel(bee.agent), 'home', 'went home')
    }
  }

  return { bees, events: [...model.events, ...events].slice(-LOG_LIMIT), nextEventId }
}

/**
 * Advance the time: show the next queued tool when the current one has been
 * on screen for MIN_TOOL_MS (a tool that still runs stays), and drop bees
 * whose leave animation ended.
 *
 * @param model - The current model
 * @param now   - Current time in ms
 */
export function tickModel(model: HiveModel, now: number): HiveModel {
  let changed = false
  const bees = new Map<string, Bee>()
  for (const [id, bee] of model.bees) {
    if (bee.leftAt !== null && now - bee.leftAt >= MOVE_MS) {
      changed = true
      continue
    }
    let { showing, queue } = bee
    const running = bee.agent.state === 'tool' ? bee.agent.currentTool?.id : undefined
    if (showing && now - showing.since >= MIN_TOOL_MS && showing.tool.id !== running) showing = null
    if (!showing && queue.length > 0) {
      showing = { tool: queue[0], since: now }
      queue = queue.slice(1)
    }
    if (showing !== bee.showing) changed = true
    bees.set(id, showing === bee.showing ? bee : { ...bee, showing, queue })
  }
  return changed ? { ...model, bees } : model
}

/**
 * What the scene draws for one bee.
 *
 * Queued tools come first (they happened before the current state); then the
 * running tool; then the snapshot state.
 *
 * @param bee - The bee
 * @param now - Current time in ms
 */
export function beeView(bee: Bee, now: number): BeeView {
  const { agent } = bee
  const leaving = bee.leftAt !== null
  const sinceMove = leaving ? now - (bee.leftAt as number) : now - bee.enteredAt
  const phase = leaving ? 'leaving' : sinceMove < MOVE_MS ? 'entering' : 'present'
  const current: ShownTool | undefined = agent.state === 'tool' && agent.currentTool && agent.currentTool.family !== 'Ask'
    ? groupCombos([agent.currentTool])[0]
    : undefined
  const tool = bee.showing?.tool ?? current
  const activity: LiveState = tool ? 'tool' : agent.state === 'tool' ? 'thinking' : agent.state
  const contextFill = agent.contextTokens !== undefined && agent.contextWindow
    ? Math.min(1, agent.contextTokens / agent.contextWindow)
    : undefined
  return {
    sessionId: agent.sessionId,
    project: agent.project,
    label: bee.parentId ? agent.name || 'worker' : agentLabel(agent),
    ...(bee.parentId ? { parentSessionId: bee.parentId } : {}),
    worker: bee.parentId !== null,
    phase,
    phaseProgress: phase === 'present' ? 1 : Math.min(1, sinceMove / MOVE_MS),
    activity,
    ...(tool ? { tool } : {}),
    ...(activity === 'waiting' && agent.waitingReason ? { waitingReason: agent.waitingReason } : {}),
    skills: agent.skills,
    error: now < bee.errorUntil,
    ...(agent.profile ? { profile: agent.profile } : {}),
    ...(contextFill !== undefined ? { contextFill } : {}),
    lastCompactionAt: agent.lastCompactionAt,
  }
}

export interface HiveCounts {
  beesOut: number
  needYou: number
  workers: number
  toolsPerMinute: number
  outputTokensPerMinute: number
  /** Bees per MCP server that visit its flower now. */
  byServer: Record<string, number>
}

/**
 * Numbers for the HUD and the legend.
 *
 * WHY the seen map: "need you" uses the sidebar rule (a question, or a turn
 * not seen yet), so the HUD, the tab title and the nav dot agree.
 *
 * @param model - The current model
 * @param now   - Current time in ms
 * @param seen  - When each session page was last seen (see agentAttention)
 * @param muted - The sessions whose notifications are off: they never need you
 */
export function hiveCounts(model: HiveModel, now: number, seen: SeenSessions = {}, muted: MutedSessions = {}): HiveCounts {
  const counts: HiveCounts = {
    beesOut: 0, needYou: 0, workers: 0, toolsPerMinute: 0, outputTokensPerMinute: 0, byServer: {},
  }
  for (const bee of model.bees.values()) {
    if (bee.leftAt !== null) continue
    const view = beeView(bee, now)
    if (bee.parentId) {
      counts.workers += 1
    } else {
      counts.beesOut += 1
      counts.outputTokensPerMinute += bee.agent.outputTokensLastMinute
      const { sessionId } = bee.agent
      if (needsYou(agentAttention(bee.agent, seen[sessionId], isMuted(muted, sessionId)))) counts.needYou += 1
    }
    if (view.tool?.server) counts.byServer[view.tool.server] = (counts.byServer[view.tool.server] ?? 0) + 1
  }
  counts.toolsPerMinute = model.events.filter((e) => (e.kind === 'tool' || e.kind === 'skill') && now - e.at < 60_000).length
  return counts
}

export type Weather = 'clear' | 'few-clouds' | 'clouds' | 'rain'

/**
 * Weather over the hive from the 5-hour plan usage.
 *
 * WHY: limits matter while agents work, and the sky is a calm place to show
 * them: clear under 50%, a few clouds to 75%, clouds to 90%, rain from 90%.
 *
 * @param percent - Highest 5-hour usage of the shown profiles; null when unknown
 */
export function weatherFor(percent: number | null): Weather {
  if (percent === null || percent < 50) return 'clear'
  if (percent < 75) return 'few-clouds'
  if (percent < 90) return 'clouds'
  return 'rain'
}
