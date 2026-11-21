'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAgentTool, usePlanUsage, useProfiles } from '@/lib/agent-tools/client-hooks'
import { cn } from '@/lib/utils'
import { formatTokens } from '@/lib/format'
import type { LiveAgent } from '@/types/hive'
import { unavailableHint, unavailableLabel, useTerminalAvailability } from '@/components/terminal/terminal-toggle'
import { terminalHref } from '@/lib/terminal/terminal-link'
import { useSeenSessions } from '@/lib/hive/seen-sessions'
import { HiveCanvas } from './hive-canvas'
import { useHiveFeed } from './hive-feed'
import {
  agentLabel,
  beeView,
  hiveCounts,
  projectLabel,
  sinceText,
  toolText,
  weatherFor,
  type BeeView,
  type HiveCounts,
  type HiveEvent,
} from './hive-model'
import { profileToken, serverToken, STATE_LEGEND } from './hive-palette'

/**
 * The highest 5-hour plan usage of the shown profiles, or null.
 *
 * @param profiles - From usePlanUsage (already filtered by the profile selector)
 */
export function fiveHourPercent(profiles: Array<{ usage: { fiveHour: { percent: number } | null } | null }>): number | null {
  const values = profiles.map((p) => p.usage?.fiveHour?.percent).filter((v): v is number => typeof v === 'number')
  return values.length ? Math.max(...values) : null
}

/**
 * A compact count: 950, 12.4k, 3.1M.
 *
 * @param n - The number
 */
export function formatCount(n: number): string {
  return formatTokens(n, { bigDecimals: 1, thousand: 'k', maxUnit: 'M', round: true })
}

const STATE_TEXT: Record<string, string> = {
  thinking: 'thinking',
  question: 'asked you a question',
  permission: 'waits for your approval',
  turn_done: 'needs you: turn done',
  interrupted: 'needs you: stopped',
  new_session: 'new session, no prompt yet',
}

function stateText(view: BeeView): string {
  if (view.activity === 'tool' && view.tool) return toolText(view.tool)
  if (view.activity === 'waiting') return STATE_TEXT[view.waitingReason ?? 'turn_done']
  return STATE_TEXT.thinking
}

/**
 * The Hive, the home page: live sessions as bees on a honeycomb, with a HUD,
 * a legend and a bee card. The bottom panel (token usage, top models
 * and projects, and the hive log) is in the shell, below every page.
 *
 * WHAT happens per update: the shell's hive feed (hive-feed.ts) puts each
 * /live-agents snapshot into the hive model and advances it every 250 ms;
 * this page reads the HUD and the card from it; the 3D scene reads the bee
 * views every frame.
 */
export function HivePage() {
  const { toolId, href } = useAgentTool()
  // hudNow, not now: the page renders when the model changes or once a second,
  // not on each 250 ms feed tick. The scene keeps its own per-frame clock.
  const { model, now, servers, loading, error, selected, select } = useHiveFeed(useShallow((s) => ({
    model: s.model, now: s.hudNow, servers: s.servers, loading: s.loading, error: s.error, selected: s.selected, select: s.select,
  })))
  const planUsage = usePlanUsage(toolId)
  const fiveHour = fiveHourPercent(planUsage.profiles)
  const weatherRef = useRef(weatherFor(fiveHour))
  useEffect(() => { weatherRef.current = weatherFor(fiveHour) }, [fiveHour])
  const getWeather = useCallback(() => weatherRef.current, [])
  // The configured order, not the selector's: a profile keeps its bee color on every filter.
  const { profiles: profileList } = useProfiles(toolId)
  const profiles = useMemo(() => profileList.map((p) => p.name), [profileList])
  const profilesRef = useRef(profiles)
  useEffect(() => { profilesRef.current = profiles }, [profiles])
  const getProfiles = useCallback(() => profilesRef.current, [])
  const [paused, setPaused] = useState(false)
  const [reducedMotion, setReducedMotion] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )
  const [toolboxOpen, setToolboxOpen] = useState(true)
  const { seen } = useSeenSessions()

  const hud = useMemo(() => ({
    counts: hiveCounts(model, now, seen),
    events: model.events,
    servers,
    /** Each bee's agent and view, for the card. */
    bees: [...model.bees.values()].map((bee) => ({ agent: bee.agent, view: beeView(bee, now) })),
    now,
  }), [model, now, seen, servers])

  // The card closes when you leave the Hive, as it did when the page held the selection.
  useEffect(() => () => select(null), [select])

  const getViews = useCallback(() => {
    const frameNow = Date.now()
    return [...useHiveFeed.getState().model.bees.values()].map((bee) => beeView(bee, frameNow))
  }, [])

  const selectedBee = selected ? hud.bees.find((bee) => bee.agent.sessionId === selected) : undefined
  const lastHome = useMemo(() => [...hud.events].reverse().find((e) => e.kind === 'home'), [hud.events])
  const empty = !loading && !error && hud.counts.beesOut === 0

  return (
    <div className="hive-root">
      <div className="hive-stage">
        <HiveCanvas getViews={getViews} getWeather={getWeather} getProfiles={getProfiles} onPick={select} reducedMotion={reducedMotion} paused={paused} />

        <div className="hive-hud" aria-label="Hive counters">
          <span className="hive-hud-title">Hive</span>
          <HudStat value={hud.counts.beesOut} label="bees out" />
          <HudStat value={hud.counts.needYou} label="need you" alert={hud.counts.needYou > 0} />
          <HudStat value={hud.counts.workers} label="workers" />
          <HudStat value={hud.counts.toolsPerMinute} label="tools / min" />
          <HudStat value={formatCount(hud.counts.outputTokensPerMinute)} label="out tokens / min" />
          <div className="hive-hud-controls">
            <button type="button" className="hive-toggle" aria-pressed={paused} onClick={() => setPaused((p) => !p)}>Pause</button>
            <button type="button" className="hive-toggle" aria-pressed={reducedMotion} onClick={() => setReducedMotion((r) => !r)}>Reduced motion</button>
            <button type="button" className="hive-toggle" aria-expanded={toolboxOpen} onClick={() => setToolboxOpen((o) => !o)}>Legend</button>
          </div>
        </div>

        {toolboxOpen && (
          <HiveToolbox counts={hud.counts} servers={hud.servers} profiles={profiles} />
        )}

        {selectedBee && (
          <BeeCard
            // A new card per bee: Terminal must not show the last bee's terminal state.
            key={selectedBee.agent.sessionId}
            agent={selectedBee.agent}
            view={selectedBee.view}
            now={hud.now}
            toolId={toolId}
            replayHref={href(`/sessions/${encodeURIComponent(selectedBee.agent.sessionId)}`)}
            onClose={() => select(null)}
          />
        )}

        {(loading || error || empty) && (
          <div className="hive-note" role="status">
            {loading ? 'Opening the hive' : error ? `The hive is not available: ${error}` : (
              <>
                All bees are home.
                {lastHome && <span> The last one left at {new Date(lastHome.at).toLocaleTimeString()}.</span>}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

function HudStat({ value, label, alert = false }: { value: number | string; label: string; alert?: boolean }) {
  return (
    <div className={cn('hive-stat', alert && 'is-alert')}>
      <b>{value}</b>
      <span>{label}</span>
    </div>
  )
}

/**
 * Legend: MCP flowers with live counts, profile bee colors, bee states.
 *
 * @param profiles - The configured profile names, in order; listed when there are two or more
 */
export function HiveToolbox({ counts, servers, profiles = [] }: { counts: HiveCounts; servers: string[]; profiles?: readonly string[] }) {
  return (
    <aside className="hive-toolbox" aria-label="Hive legend">
      <h3>Flowers (MCP servers)</h3>
      {servers.length === 0 ? <p className="hive-toolbox-hint">A flower grows when an agent first uses an MCP server.</p> : (
        <ul>
          {servers.map((server) => {
            const n = counts.byServer[server] ?? 0
            return (
              <li key={server}>
                <span className="hive-vox" style={{ '--c': `var(${serverToken(server)})` } as CSSProperties} />
                {server}
                <span className={cn('hive-toolbox-count', n === 0 && 'is-zero')}>{n}</span>
              </li>
            )
          })}
        </ul>
      )}
      {profiles.length > 1 && (
        <>
          <h3>Profiles (bee colors)</h3>
          <ul>
            {profiles.map((profile) => (
              <li key={profile}>
                <span className="hive-vox" style={{ '--c': `var(${profileToken(profile, profiles)})` } as CSSProperties} />
                {profile}
              </li>
            ))}
          </ul>
        </>
      )}
      <h3>Bee states</h3>
      <ul>
        {STATE_LEGEND.map((state) => (
          <li key={state.key}>
            <span className="hive-vox" style={{ '--c': `var(${state.token})` } as CSSProperties} />
            {state.label}
          </li>
        ))}
      </ul>
      <p className="hive-toolbox-hint">Click a bee or a log line. Drag to pan, wheel to zoom.</p>
    </aside>
  )
}

/**
 * The hive log: one line per event, newest at the bottom, like a game chat.
 * It shows every kept event (LOG_LIMIT) and scrolls; it stays at the newest
 * line unless you scroll up (see .hive-log in hive.css).
 */
export function HiveLog({ events, onSelect }: { events: HiveEvent[]; onSelect: (sessionId: string) => void }) {
  return (
    <div className="hive-log" aria-label="Hive log" aria-live="polite">
      <div className="hive-log-lines">
        {events.map((event) => (
          <button key={event.id} type="button" className="hive-log-line" onClick={() => onSelect(event.sessionId)}>
            <span className="hive-log-time">{new Date(event.at).toLocaleTimeString()}</span>
            <span className="hive-log-who" title={event.who}>{event.who}</span>
            <span className={cn('hive-log-text', `is-${event.kind}`)}>{event.text}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

interface BeeCardProps {
  agent: LiveAgent
  view: BeeView
  now: number
  toolId: string
  replayHref: string
  onClose: () => void
}

/**
 * Details of the selected bee, with Open replay and Terminal. Terminal opens the
 * session page with the live terminal, when the session runs in agenthive tmux.
 * Else it is disabled, with a short reason under it.
 */
export function BeeCard({ agent, view, now, toolId, replayHref, onClose }: BeeCardProps) {
  const { definition } = useAgentTool()
  const terminal = useTerminalAvailability(toolId, agent.sessionId)
  return (
    <div className="hive-card" role="dialog" aria-label={`Bee ${agentLabel(agent)}`}>
      <div className="hive-card-head">
        <b>{agentLabel(agent)}</b>
        <button type="button" className="hive-card-close" aria-label="Close" onClick={onClose}>×</button>
      </div>
      <dl>
        <dt>Project</dt><dd>{projectLabel(agent.project)}</dd>
        {agent.profile && (<><dt>Profile</dt><dd>{agent.profile}</dd></>)}
        {agent.model && (<><dt>Model</dt><dd>{agent.model}</dd></>)}
        {agent.branch && (<><dt>Branch</dt><dd>{agent.branch}</dd></>)}
        <dt>State</dt><dd>{view.phase === 'leaving' ? 'went home' : `${stateText(view)} (${sinceText(agent.stateSince, now)})`}</dd>
        <dt>Turns</dt><dd>{agent.turns}</dd>
        {agent.contextTokens !== undefined && (
          <>
            <dt>Context</dt>
            <dd>
              {formatCount(agent.contextTokens)} tokens
              {agent.contextWindow ? ` of ${formatCount(agent.contextWindow)} (${Math.round((agent.contextTokens / agent.contextWindow) * 100)}%)` : ''}
              {agent.contextWindow && (
                <span className="hive-card-bar">
                  <i style={{ '--fill': `${Math.min(100, (agent.contextTokens / agent.contextWindow) * 100)}%` } as CSSProperties} />
                </span>
              )}
            </dd>
          </>
        )}
        <dt>Skills</dt><dd>{agent.skills.length ? agent.skills.join(', ') : 'none'}</dd>
        <dt>Workers</dt><dd>{agent.workerAgents.length ? agent.workerAgents.map((w) => w.name || 'subagent').join(', ') : 'none'}</dd>
      </dl>
      <div className="hive-card-actions">
        <Link className="hive-card-button is-primary" href={replayHref}>Open replay</Link>
        {terminal?.available ? (
          <Link className="hive-card-button" href={terminalHref(replayHref)} title="Open the live terminal of this session">Terminal</Link>
        ) : (
          <button
            type="button"
            className="hive-card-button"
            disabled
            title={terminal ? unavailableHint(terminal.reason, agent.sessionId, definition.ui) : 'Checking the terminal'}
          >
            Terminal
          </button>
        )}
      </div>
      {terminal && !terminal.available && (
        <p className="hive-card-note">{unavailableLabel(terminal.reason)}</p>
      )}
    </div>
  )
}
