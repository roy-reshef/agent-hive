'use client'

import { storedSetting } from '@/lib/stored-setting'
import type { TimeWindow } from '@/types/overview'

/** The periods ingest supports, in control order. */
export const TIME_WINDOWS: { id: TimeWindow; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7D' },
  { id: '30d', label: '30D' },
]

/**
 * A saved period, or null when the text is not a period id.
 *
 * WHY: localStorage holds any text, such as a period from an older version.
 *
 * @param raw - The saved text
 */
export function parseTimeWindow(raw: string): TimeWindow | null {
  return TIME_WINDOWS.some((w) => w.id === raw) ? (raw as TimeWindow) : null
}

/**
 * A hook for the period of one view, remembered in this browser. Today on the first visit.
 *
 * WHY one per view: the sessions list, Token usage and Models & projects each
 * have their own period, so a change in one does not change the others.
 * WHY remembered: the sessions list unmounts when you open a session; without
 * storage the period goes back to Today when you return.
 *
 * @param key - localStorage key of the view
 * @returns The hook: the period and a setter that also saves it
 */
export function storedPeriod(key: string): () => [TimeWindow, (next: TimeWindow) => void] {
  return storedSetting<TimeWindow>(key, 'today', parseTimeWindow)
}

/**
 * Period control (Today / 7D / 30D), a segmented pill.
 *
 * WHAT: shows the period it gets and reports a click; the view that owns
 * the period stores it (see storedPeriod).
 *
 * @param value    - The selected period
 * @param onChange - Called with the clicked period
 * @param small    - The small pill, for the Hive panel tabs
 */
export function TimeWindowSelector({
  value,
  onChange,
  small = false,
}: {
  value: TimeWindow
  onChange: (next: TimeWindow) => void
  small?: boolean
}) {
  return (
    <div role="group" aria-label="Period" className={small ? 'seg is-small' : 'seg'}>
      {TIME_WINDOWS.map((w) => (
        <button
          key={w.id}
          type="button"
          aria-pressed={value === w.id}
          onClick={() => onChange(w.id)}
          className={value === w.id ? 'seg-option is-active' : 'seg-option'}
        >
          {w.label}
        </button>
      ))}
    </div>
  )
}
