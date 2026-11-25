'use client'

/**
 * The hive feed: the live agents and the hive model, shared by every page.
 *
 * WHAT: HiveFeed (mounted once in the shell) reads /live-agents, puts each
 * snapshot into the hive model (applySnapshot) and advances the model every
 * HIVE_TICK_MS (tickModel). The Hive page, the bottom panel's Chat tab and the
 * left nav read the store.
 * WHY in the shell and not in the Hive page: the Chat tab shows on every page,
 * and the log keeps its lines while you move between pages. One poll of
 * /live-agents serves the nav and the Hive.
 *
 * @module components/hive/hive-feed
 */

import { useEffect } from 'react'
import { create } from 'zustand'
import { useAgentTool, useLiveAgents } from '@/lib/agent-tools/client-hooks'
import { readMuted } from '@/lib/hive/muted-sessions'
import type { LiveAgent } from '@/types/hive'
import { applySnapshot, createHiveModel, tickModel, type HiveModel } from './hive-model'

/** How often the feed advances the model (tool queues, bees that went home). The 3D scene runs per frame. */
export const HIVE_TICK_MS = 250

/** How often the HUD time moves when the model does not change. */
export const HUD_CLOCK_MS = 1_000

/**
 * The time the Hive HUD and bee card show, after one feed update.
 *
 * WHAT: the update's time when the model changed (so the HUD always matches
 * the model), or when HUD_CLOCK_MS passed; else the time the HUD has.
 * WHY: the feed ticks every 250 ms for the tool queues, and a page that read
 * that time rebuilt the HUD 4 times a second. The HUD shows seconds, so it
 * needs a new time at most once a second.
 *
 * @param hudNow       - The HUD time so far
 * @param now          - Time of this update
 * @param modelChanged - Whether this update changed the model
 */
export function nextHudNow(hudNow: number, now: number, modelChanged: boolean): number {
  return modelChanged || now - hudNow >= HUD_CLOCK_MS ? now : hudNow
}

interface HiveFeedState {
  /** The last /live-agents snapshot */
  agents: LiveAgent[]
  generatedAt: string | null
  loading: boolean
  error: string | null
  model: HiveModel
  /** MCP servers in the order agents first used them: the flowers */
  servers: string[]
  /** Time of the last model update, in ms */
  now: number
  /** Time for the HUD and the bee card: moves with the model, else once a second (nextHudNow) */
  hudNow: number
  /** Session id of the bee whose card the Hive shows */
  selected: string | null
  select: (sessionId: string | null) => void
}

export const useHiveFeed = create<HiveFeedState>((set) => ({
  agents: [],
  generatedAt: null,
  loading: true,
  error: null,
  model: createHiveModel(),
  servers: [],
  now: 0,
  hudNow: 0,
  selected: null,
  select: (selected) => set({ selected }),
}))

/**
 * The MCP servers list with the servers of these agents' tools added at the end.
 *
 * WHY the same array when nothing is new: the Hive page then does not render again.
 *
 * @param servers - Servers seen so far
 * @param agents  - The new snapshot
 * @returns The list, in first-use order
 */
export function addServers(servers: string[], agents: LiveAgent[]): string[] {
  const added: string[] = []
  for (const agent of agents) {
    for (const tool of agent.recentTools) {
      if (tool.server && !servers.includes(tool.server) && !added.includes(tool.server)) added.push(tool.server)
    }
  }
  return added.length > 0 ? [...servers, ...added] : servers
}

/**
 * Keeps the hive feed store up to date. Renders nothing.
 *
 * WHAT: each new snapshot goes into the model and is shown at once (one
 * tick); a timer advances the model every HIVE_TICK_MS.
 */
export function HiveFeed() {
  const { toolId } = useAgentTool()
  const { agents, generatedAt, loading, error } = useLiveAgents(toolId)

  // WHY not keyed on loading and error: a failed poll keeps the last agents,
  // and the same snapshot must not go into the model twice.
  useEffect(() => {
    const now = Date.now()
    useHiveFeed.setState((state) => ({
      agents,
      generatedAt,
      model: tickModel(applySnapshot(state.model, agents, now, readMuted()), now),
      servers: addServers(state.servers, agents),
      now,
      hudNow: now,
    }))
  }, [agents, generatedAt])

  useEffect(() => {
    useHiveFeed.setState({ loading, error })
  }, [loading, error])

  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now()
      useHiveFeed.setState((state) => {
        const model = tickModel(state.model, now)
        return { model, now, hudNow: nextHudNow(state.hudNow, now, model !== state.model) }
      })
    }, HIVE_TICK_MS)
    return () => clearInterval(timer)
  }, [])

  return null
}
