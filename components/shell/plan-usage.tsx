'use client'

import { useEffect, useState } from 'react'
import { useAgentTool, usePlanUsage } from '@/lib/agent-tools/client-hooks'
import { DASH } from '@/lib/format'
import type { ProfilePlanUsage } from '@/types/overview'

/** Colour level, the same thresholds Claude Code warns at (75%, 95%). */
export function usageTone(percent: number): 'ok' | 'warning' | 'critical' {
  if (percent >= 95) return 'critical'
  if (percent >= 75) return 'warning'
  return 'ok'
}

/** "resets in 3h 05m" for the 5-hour window. */
export function formatResetsIn(resetsAt: string | null, now: number): string {
  if (!resetsAt) return ''
  const ms = Date.parse(resetsAt) - now
  if (!Number.isFinite(ms)) return ''
  if (ms <= 0) return 'resets now'
  const minutes = Math.ceil(ms / 60_000)
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h > 0 ? `resets in ${h}h ${String(m).padStart(2, '0')}m` : `resets in ${m}m`
}

/** "resets Mon 17 Nov, 07:00" (local time) for weekly windows. */
export function formatResetsOn(resetsAt: string | null): string {
  if (!resetsAt) return ''
  const d = new Date(resetsAt)
  if (!Number.isFinite(d.getTime())) return ''
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  return `resets ${day}, ${time}`
}

/** How old a reading is: "just now", "4 min ago", "2 h ago". */
export function formatAge(fetchedAt: string | null, now: number): string {
  if (!fetchedAt) return ''
  const minutes = Math.floor((now - Date.parse(fetchedAt)) / 60_000)
  if (!Number.isFinite(minutes) || minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  return `${Math.floor(minutes / 60)} h ago`
}

const SOURCE_LABEL: Record<ProfilePlanUsage['source'], string> = {
  live: 'Live',
  saved: 'Saved by Claude Code',
  none: 'No data',
}

/** The current time, updated every 30s, so countdowns and ages move. */
function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}

export interface PlanPart {
  key: 'five-hour' | 'week'
  label: string
  value: string
  /** 'none' when no profile has a reading */
  tone: ReturnType<typeof usageTone> | 'none'
  /** Hover text: each limit of each profile, with its reset and the source */
  title: string
}

/** One limit of one profile, for the hover text. */
interface Reading {
  text: string
  percent: number
}

/**
 * The two parts of the header plan usage pill: the 5-hour session limit and
 * the weekly limit.
 *
 * WHY the highest value: with All profiles, or a model with its own weekly
 * limit, there are several readings. The one closest to its limit is the one
 * that can stop you, so the pill shows it; the hover text lists them all.
 *
 * @param profiles - From usePlanUsage (already filtered by the profile selector)
 * @param now - Current time, for the reset countdown and the reading age
 * @param error - Load error of the plan usage request, or null
 */
export function planUsageParts(profiles: ProfilePlanUsage[], now: number, error: string | null = null): PlanPart[] {
  const named = profiles.length > 1
  const who = (p: ProfilePlanUsage, what: string) => (named ? `${p.name}, ${what}` : what)
  const pct = (n: number) => `${Math.round(n)}%`

  const fiveHour: Reading[] = profiles.flatMap((p) => {
    const w = p.usage?.fiveHour
    return w ? [{ percent: w.percent, text: `${who(p, '5-hour session')}: ${pct(w.percent)}, ${formatResetsIn(w.resetsAt, now)}`.replace(/, $/, '') }] : []
  })
  const week: Reading[] = profiles.flatMap((p) => {
    const all = p.usage?.sevenDay
    return [
      ...(all ? [{ percent: all.percent, text: `${who(p, 'week, all models')}: ${pct(all.percent)}, ${formatResetsOn(all.resetsAt)}`.replace(/, $/, '') }] : []),
      ...(p.usage?.scoped ?? []).map((s) => ({ percent: s.percent, text: `${who(p, `week, ${s.label}`)}: ${pct(s.percent)}` })),
    ]
  })

  const sources = profiles.map((p) => {
    const age = p.fetchedAt ? `, ${formatAge(p.fetchedAt, now)}` : ''
    const failed = p.error ? `. ${p.error}` : ''
    return `${named ? `${p.name}: ` : ''}${SOURCE_LABEL[p.source]}${age}${failed}`
  })
  const footer = error ? `Plan usage did not load: ${error}` : `Source: ${sources.join('; ') || 'no profile'}`

  const part = (key: PlanPart['key'], label: string, heading: string, readings: Reading[]): PlanPart => {
    const top = readings.length ? Math.max(...readings.map((r) => r.percent)) : null
    return {
      key,
      label,
      value: top === null ? DASH : pct(top),
      tone: top === null ? 'none' : usageTone(top),
      title: [heading, ...readings.map((r) => r.text), footer].join('\n'),
    }
  }

  return [
    part('five-hour', '5h', 'Plan usage, 5-hour session: the part of the limit used in the current 5-hour window.', fiveHour),
    part('week', 'Week', 'Plan usage, week: the highest weekly limit used (all models, and models with their own limit).', week),
  ]
}

/**
 * Header plan usage: how much of the Claude plan limits the selected profile
 * used (the numbers of /usage in Claude Code), as a read-only pill next to
 * the totals. Amber from 75%, red from 95%, when Claude Code starts to warn.
 *
 * WHY in the header: the limits matter on every page, not only the overview.
 */
export function HeaderPlanUsage() {
  const { toolId } = useAgentTool()
  const { profiles, error } = usePlanUsage(toolId)
  const now = useNow()

  return (
    <div role="group" aria-label="Plan usage" className="seg header-plan">
      {planUsageParts(profiles, now, error).map((part) => (
        <span key={part.key} title={part.title} className={`seg-option header-plan-part is-${part.key} is-${part.tone}`}>
          <span className="header-totals-label">{part.label}</span>
          <span className="num">{part.value}</span>
        </span>
      ))}
    </div>
  )
}
