/**
 * Hive model tests
 *
 * WHY: the model decides what each bee shows and what the hive log says.
 * Fast tools must still show, old tools must not replay, and "needs you"
 * must appear and clear with the session state.
 */

import { describe, expect, it } from 'vitest'
import {
  agentLabel,
  applySnapshot,
  beeView,
  createHiveModel,
  groupCombos,
  hiveCounts,
  MAX_QUEUE,
  MIN_TOOL_MS,
  MOVE_MS,
  projectLabel,
  tickModel,
  toolText,
  weatherFor,
} from '@/components/hive/hive-model'
import type { LiveAgent, LiveTool } from '@/types/hive'

const tool = (id: string, overrides: Partial<LiveTool> = {}): LiveTool => ({
  id, name: 'Bash', family: 'Shell', input: `cmd ${id}`, status: 'success', at: null, ...overrides,
})

const agent = (overrides: Partial<LiveAgent> = {}): LiveAgent => ({
  sessionId: 's1', project: '/work/agent-hive', name: 'build', turns: 2, startedAt: null, updatedAt: null,
  state: 'thinking', stateSince: null, recentTools: [], skills: [], workers: 0, workerAgents: [],
  lastCompactionAt: null, outputTokensLastMinute: 0, backgroundJobs: 0, wakeAt: null, jobs: [],
  ...overrides,
})

describe('agentLabel', () => {
  it('names a bee by its session name, and by the folder only when the session has no name', () => {
    expect(agentLabel({ name: 'fix the parser', project: '/work/agent-hive' })).toBe('fix the parser')
    expect(agentLabel({ name: '  ', project: '/work/agent-hive' })).toBe('agent-hive')
    const factory = { id: 'RES-1-ab12', key: 'RES-1', title: 'Add a button', plan: 'open' as const, repos: [], rules: [], loops: { planCritic: 0, codeCritic: 0, checkFails: 0 } }
    expect(agentLabel({ name: '## Work item', project: '/wt/RES-1-ab12', factory })).toBe('RES-1: Add a button')
  })
})

describe('projectLabel and toolText', () => {
  it('shows the last part of the project path', () => {
    expect(projectLabel('/home/me/dev/agent-hive/')).toBe('agent-hive')
    expect(projectLabel('')).toBe('default')
  })

  it('names MCP tools by server', () => {
    expect(toolText({ family: 'MCP', server: 'datadog', input: 'search logs' })).toBe('MCP datadog: search logs')
    expect(toolText({ family: 'Shell', input: '' })).toBe('Shell')
    expect(toolText({ family: 'Read', input: 'a.ts', count: 5 })).toBe('Read x5: a.ts')
  })
})

describe('applySnapshot', () => {
  it('adds a bee for a new session without replaying its past tools', () => {
    const model = applySnapshot(createHiveModel(), [agent({ recentTools: [tool('old')] })], 0)

    const bee = model.bees.get('s1')!
    expect(bee.queue).toEqual([])
    expect(model.events.map((e) => [e.kind, e.who, e.text])).toEqual([['live', 'build', 'went live']])
    expect(beeView(bee, 0)).toMatchObject({ phase: 'entering', label: 'build', activity: 'thinking' })
    expect(beeView(bee, MOVE_MS).phase).toBe('present')
  })

  it('queues new tools, logs them, and flashes on an error', () => {
    let model = applySnapshot(createHiveModel(), [agent()], 0)
    model = applySnapshot(model, [agent({
      recentTools: [
        tool('a'),
        tool('b', { name: 'mcp__datadog__q', family: 'MCP', server: 'datadog', input: 'q', status: 'error' }),
        tool('c', { name: 'Skill', family: 'Skill', input: 'loop' }),
      ],
    })], 100)

    expect(model.bees.get('s1')!.queue.map((t) => t.id)).toEqual(['a', 'b', 'c'])
    expect(model.bees.get('s1')!.queue.every((t) => t.count === 1)).toBe(true)
    expect(model.events.slice(1).map((e) => e.text)).toEqual(['Shell: cmd a', 'MCP datadog: q', 'MCP failed', 'Skill loaded: loop'])
    expect(beeView(model.bees.get('s1')!, 200).error).toBe(true)
  })

  it('does not queue a question: it is the waiting state', () => {
    let model = applySnapshot(createHiveModel(), [agent()], 0)
    const ask = tool('q', { name: 'AskUserQuestion', family: 'Ask', status: 'pending' })
    model = applySnapshot(model, [agent({ state: 'waiting', waitingReason: 'question', recentTools: [ask] })], 100)

    expect(model.bees.get('s1')!.queue).toEqual([])
    expect(model.events.at(-1)?.text).toBe('needs you: asked a question')
    expect(beeView(model.bees.get('s1')!, 100)).toMatchObject({ activity: 'waiting', waitingReason: 'question' })
  })

  it('logs no "needs you" for a muted session, when it goes live or when it starts to wait', () => {
    const muted = { s1: 1 }
    let model = applySnapshot(createHiveModel(), [agent({ state: 'waiting', waitingReason: 'question' })], 0, muted)
    model = applySnapshot(model, [agent({ state: 'thinking' })], 100, muted)
    model = applySnapshot(model, [agent({ state: 'waiting', waitingReason: 'turn_done' })], 200, muted)
    expect(model.events.map((e) => e.kind)).toEqual(['live', 'replied'])
  })

  it('logs no "needs you" for a new session with no prompt yet, such as after /clear', () => {
    const model = applySnapshot(createHiveModel(), [agent({ state: 'waiting', waitingReason: 'new_session' })], 0)
    expect(model.events.map((e) => e.text)).toEqual(['went live'])
    expect(hiveCounts(model, 0).needYou).toBe(0)
  })

  it('logs "you replied" when a waiting session works again, and "went home" when it leaves', () => {
    let model = applySnapshot(createHiveModel(), [agent({ state: 'waiting', waitingReason: 'turn_done' })], 0)
    model = applySnapshot(model, [agent({ state: 'thinking' })], 100)
    expect(model.events.at(-1)?.text).toBe('you replied')

    model = applySnapshot(model, [], 200)
    expect(model.events.at(-1)?.text).toBe('went home')
    expect(beeView(model.bees.get('s1')!, 200).phase).toBe('leaving')
    expect(tickModel(model, 200 + MOVE_MS).bees.size).toBe(0)
  })

  it('keeps only the newest tools when many different tools arrive', () => {
    let model = applySnapshot(createHiveModel(), [agent()], 0)
    const families = ['Shell', 'Read', 'Edit', 'Web', 'Shell', 'Read', 'Edit'] as const
    const burst = families.map((family, i) => tool(`t${i}`, { family }))
    model = applySnapshot(model, [agent({ recentTools: burst })], 10)
    expect(model.bees.get('s1')!.queue).toHaveLength(MAX_QUEUE)
    expect(model.bees.get('s1')!.queue[0].id).toBe('t3')
  })

  it('shows a burst of the same tool as one combo, logged once', () => {
    let model = applySnapshot(createHiveModel(), [agent()], 0)
    const reads = Array.from({ length: 5 }, (_, i) => tool(`r${i}`, { family: 'Read', input: `f${i}.ts` }))
    model = applySnapshot(model, [agent({ recentTools: reads })], 10)
    expect(model.bees.get('s1')!.queue).toEqual([
      { id: 'r4', family: 'Read', input: 'f4.ts', status: 'success', count: 5 },
    ])
    expect(model.events.at(-1)?.text).toBe('Read x5: f4.ts')
  })

  it('flies workers out and home with their own log lines, and counts them apart', () => {
    const worker = { sessionId: 'w1', name: 'find the flaky test', state: 'tool' as const, stateSince: null,
      currentTool: tool('wt', { status: 'pending' }), recentTools: [] }
    let model = applySnapshot(createHiveModel(), [agent({ workers: 1, workerAgents: [worker] })], 0)
    expect(model.events.map((e) => [e.who, e.text])).toEqual([['build', 'went live'], ['build', 'worker out: find the flaky test']])
    const view = beeView(model.bees.get('w1')!, 0)
    expect(view).toMatchObject({ worker: true, parentSessionId: 's1', label: 'find the flaky test', activity: 'tool' })
    expect(hiveCounts(model, 0)).toMatchObject({ beesOut: 1, workers: 1 })

    model = applySnapshot(model, [agent()], 100)
    expect(model.events.at(-1)).toMatchObject({ who: 'build', text: 'worker done: find the flaky test' })
    expect(beeView(model.bees.get('w1')!, 100).phase).toBe('leaving')
  })

  it('logs a compaction once and gives the context fill', () => {
    let model = applySnapshot(createHiveModel(), [agent({ contextTokens: 170_000, contextWindow: 200_000 })], 0)
    expect(beeView(model.bees.get('s1')!, 0).contextFill).toBeCloseTo(0.85)
    model = applySnapshot(model, [agent({ lastCompactionAt: 't1', contextTokens: 40_000, contextWindow: 200_000 })], 10)
    model = applySnapshot(model, [agent({ lastCompactionAt: 't1', contextTokens: 41_000, contextWindow: 200_000 })], 20)
    expect(model.events.filter((e) => e.kind === 'compact')).toHaveLength(1)
    expect(beeView(model.bees.get('s1')!, 20)).toMatchObject({ lastCompactionAt: 't1', contextFill: 0.205 })
  })
})

describe('tickModel', () => {
  it('shows each queued tool for at least MIN_TOOL_MS, then the snapshot state', () => {
    let model = applySnapshot(createHiveModel(), [agent()], 0)
    // Two different families, so they do not group into one combo.
    model = applySnapshot(model, [agent({ state: 'waiting', waitingReason: 'turn_done', recentTools: [tool('a'), tool('b', { family: 'Read' })] })], 0)

    model = tickModel(model, 0)
    expect(beeView(model.bees.get('s1')!, 0).tool?.id).toBe('a')
    model = tickModel(model, MIN_TOOL_MS - 1)
    expect(beeView(model.bees.get('s1')!, MIN_TOOL_MS - 1).tool?.id).toBe('a')
    model = tickModel(model, MIN_TOOL_MS)
    expect(beeView(model.bees.get('s1')!, MIN_TOOL_MS).tool?.id).toBe('b')
    model = tickModel(model, 2 * MIN_TOOL_MS)
    expect(beeView(model.bees.get('s1')!, 2 * MIN_TOOL_MS)).toMatchObject({ activity: 'waiting' })
  })

  it('keeps showing a tool while it still runs', () => {
    let model = applySnapshot(createHiveModel(), [agent()], 0)
    const running = tool('long', { status: 'pending' })
    model = applySnapshot(model, [agent({ state: 'tool', currentTool: running, recentTools: [running] })], 0)
    model = tickModel(tickModel(model, 0), 10 * MIN_TOOL_MS)
    expect(beeView(model.bees.get('s1')!, 10 * MIN_TOOL_MS).tool?.id).toBe('long')
  })
})

describe('hiveCounts', () => {
  it('counts bees, needs, workers, tools per minute, tokens and tools in use', () => {
    const worker = { sessionId: 'w', name: 'help', state: 'thinking' as const, stateSince: null, recentTools: [] }
    let model = applySnapshot(createHiveModel(), [
      agent({ sessionId: 'a', workers: 1, workerAgents: [worker], outputTokensLastMinute: 100 }),
      agent({ sessionId: 'b', state: 'waiting', waitingReason: 'turn_done', outputTokensLastMinute: 50 }),
    ], 0)
    const mcp = tool('m', { family: 'MCP', server: 'datadog', status: 'pending' })
    model = applySnapshot(model, [
      agent({ sessionId: 'a', workers: 1, workerAgents: [worker], state: 'tool', currentTool: mcp, recentTools: [mcp], outputTokensLastMinute: 100 }),
      agent({ sessionId: 'b', state: 'waiting', waitingReason: 'turn_done', outputTokensLastMinute: 50 }),
    ], 1000)
    model = tickModel(model, 1000)

    expect(hiveCounts(model, 1000)).toEqual({
      beesOut: 2, needYou: 1, workers: 1, toolsPerMinute: 1, outputTokensPerMinute: 150,
      byServer: { datadog: 1 },
    })
  })
  it('counts a question, and a finished turn only until its page was seen', () => {
    const ended = '2026-11-15T08:00:00.000Z'
    const model = applySnapshot(createHiveModel(), [
      agent({ sessionId: 'q', state: 'waiting', waitingReason: 'question', stateSince: ended }),
      agent({ sessionId: 'd', state: 'waiting', waitingReason: 'turn_done', stateSince: ended }),
      agent({ sessionId: 'x', state: 'waiting', waitingReason: 'interrupted', stateSince: ended }),
    ], 0)
    expect(hiveCounts(model, 0).needYou).toBe(2)
    expect(hiveCounts(model, 0, { d: Date.parse(ended) + 1, q: Date.parse(ended) + 1 }).needYou).toBe(1)
  })
  it('does not count a muted session', () => {
    const model = applySnapshot(createHiveModel(), [
      agent({ sessionId: 'q', state: 'waiting', waitingReason: 'question' }),
      agent({ sessionId: 'd', state: 'waiting', waitingReason: 'turn_done' }),
    ], 0)
    expect(hiveCounts(model, 0, {}, { q: 1 }).needYou).toBe(1)
  })
})

describe('groupCombos', () => {
  it('groups runs of the same family and server, keeping failures and running tools alone', () => {
    const shown = groupCombos([
      tool('a', { family: 'Read' }), tool('b', { family: 'Read' }),
      tool('c', { family: 'Read', status: 'error' }),
      tool('d', { family: 'MCP', server: 'datadog' }), tool('e', { family: 'MCP', server: 'jira' }),
      tool('f', { family: 'Shell', status: 'pending' }),
    ])
    expect(shown.map((t) => [t.id, t.count])).toEqual([['b', 2], ['c', 1], ['d', 1], ['e', 1], ['f', 1]])
  })
})

describe('weatherFor', () => {
  it('turns the 5-hour usage into weather', () => {
    expect(weatherFor(null)).toBe('clear')
    expect(weatherFor(49)).toBe('clear')
    expect(weatherFor(50)).toBe('few-clouds')
    expect(weatherFor(75)).toBe('clouds')
    expect(weatherFor(90)).toBe('rain')
  })
})
