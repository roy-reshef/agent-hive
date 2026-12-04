'use client'

import {
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { cn } from '@/lib/utils'
import { storedSetting } from '@/lib/stored-setting'
import { ViewActiveContext } from '@/lib/agent-tools/client/view-active'
import type { HiveEvent } from './hive-model'

/** Lowest panel height, in px. */
export const PANEL_MIN_PX = 96
/** Highest panel height, as a share of the column it sits in. hive.css uses the same 60%. */
export const PANEL_MAX_SHARE = 0.6
/** Panel height on the first visit, in px. */
export const PANEL_DEFAULT_PX = 200
/** One arrow key press on the handle, in px. */
const PANEL_KEY_STEP_PX = 16
export const PANEL_HEIGHT_STORAGE_KEY = 'agenthive:hive-panel-height'

/**
 * The panel height kept inside its limits.
 *
 * WHAT: at least PANEL_MIN_PX, at most PANEL_MAX_SHARE of the column. On a
 * column too short for both, the minimum wins.
 *
 * @param height - Wanted height, in px
 * @param columnHeight - Height of the column (page plus panel), in px
 * @returns The height to use, a whole number of px
 */
export function clampPanelHeight(height: number, columnHeight: number): number {
  const max = Math.max(PANEL_MIN_PX, columnHeight * PANEL_MAX_SHARE)
  return Math.round(Math.min(Math.max(height, PANEL_MIN_PX), max))
}

/**
 * How many "needs you" lines the chat got after the last line you saw.
 *
 * WHY only "needs you": every tool call is a chat line, so a count of all
 * new lines is always high and says nothing.
 *
 * @param events - Hive log events, oldest first
 * @param seenId - Id of the last event shown while the chat was open
 */
export function unreadNeeds(events: HiveEvent[], seenId: number): number {
  return events.filter((event) => event.kind === 'needs' && event.id > seenId).length
}

export const PANEL_OPEN_STORAGE_KEY = 'agenthive:hive-panel-open'
export const PANEL_TAB_STORAGE_KEY = 'agenthive:hive-panel-tab'

export type PanelTab = 'usage' | 'rankings' | 'metrics' | 'chat' | 'jobs' | 'reminders'

const TABS: Array<{ id: PanelTab; label: string }> = [
  { id: 'usage', label: 'Token usage' },
  { id: 'rankings', label: 'Models & projects' },
  { id: 'metrics', label: 'Metrics' },
  { id: 'chat', label: 'Chat' },
  { id: 'jobs', label: 'Jobs' },
  { id: 'reminders', label: 'Reminders' },
]

/**
 * A saved panel tab, or null when the text is not a tab id.
 *
 * WHY: localStorage holds any text, such as a tab id from an older version.
 *
 * @param raw - The saved text
 */
export function parsePanelTab(raw: string): PanelTab | null {
  return TABS.some((tab) => tab.id === raw) ? (raw as PanelTab) : null
}

/**
 * The panel height in px, remembered in this browser.
 *
 * @returns The height and a setter that also saves it
 */
export const usePanelHeight = storedSetting<number>(PANEL_HEIGHT_STORAGE_KEY, PANEL_DEFAULT_PX, (raw) => Number(raw) || null)

/**
 * Whether the panel is open, remembered in this browser. Open on the first visit.
 *
 * @returns The open state and a setter that also saves it
 */
export const usePanelOpen = storedSetting<boolean>(
  PANEL_OPEN_STORAGE_KEY,
  true,
  (raw) => (raw === 'true' ? true : raw === 'false' ? false : null),
)

/**
 * The selected panel tab, remembered in this browser. Token usage on the first visit.
 *
 * @returns The tab and a setter that also saves it
 */
export const usePanelTab = storedSetting<PanelTab>(PANEL_TAB_STORAGE_KEY, 'usage', parsePanelTab)

interface HivePanelProps {
  /** False hides the panel; its tabs stay mounted and keep their state */
  open: boolean
  /** The column the panel sits in (page above, panel below); the drag reads its height for the limit */
  containerRef: RefObject<HTMLDivElement | null>
  /** Hive log events, for the unread count on the Chat tab */
  events: HiveEvent[]
  /** Content of the Token usage tab */
  usage: ReactNode
  /** Content of the Models & projects tab */
  rankings: ReactNode
  /** Content of the Metrics tab (none: the tab is not shown) */
  metrics?: ReactNode
  /** Content of the Chat tab */
  chat: ReactNode
  /** Content of the Jobs tab (none: the provider has no jobs, and the tab is not shown) */
  jobs?: ReactNode
  /** Jobs that run now, for the count on the Jobs tab */
  jobCount?: number
  /** Content of the Reminders tab (none: the tab is not shown) */
  reminders?: ReactNode
  /** Reminders that fired and are not done, for the count on the Reminders tab */
  reminderCount?: number
}

/**
 * The bottom panel of every page: a drag handle on its top edge and six
 * tabs, Token usage (left, open first), Models & projects, Metrics (how long
 * agents waited for you), Chat (the hive log), Jobs (background jobs, crons
 * and /loop wake-ups of the live sessions), and Reminders.
 *
 * WHAT the handle does: drag it, or focus it and press the up and down
 * arrows, to change the height. The Chat tab shows how many "needs you"
 * lines came while another tab was open. The Jobs tab shows how many jobs
 * run now, also while it is open: it is a live total, not an unread count,
 * so it does not need you and is gray, not amber. The Reminders tab shows
 * how many reminders are due, in amber: they need you. The height and the tab
 * are remembered in this browser.
 *
 * WHY every tab stays mounted (hidden when not selected, and also when the
 * panel is closed): a tab keeps its state, such as the Tokens / Cost choice
 * and the chat scroll position. A tab that is not on screen gets
 * ViewActiveContext false, so its data hooks stop fetching until it shows.
 */
export function HivePanel({ open, containerRef, events, usage, rankings, metrics, chat, jobs, jobCount = 0, reminders, reminderCount = 0 }: HivePanelProps) {
  const [height, onResize] = usePanelHeight()
  const [savedTab, setTab] = usePanelTab()
  const [seenId, setSeenId] = useState(0)
  const drag = useRef<{ startY: number; startHeight: number } | null>(null)
  const lastId = events[events.length - 1]?.id ?? 0
  const content: Record<PanelTab, ReactNode> = { usage, rankings, metrics, chat, jobs, reminders }
  // A tab with no content (Jobs, when the provider has none) is not shown.
  const tabs = TABS.filter(({ id }) => content[id] !== undefined)
  const tab = tabs.some(({ id }) => id === savedTab) ? savedTab : 'usage'
  const unread = tab === 'chat' ? 0 : unreadNeeds(events, seenId)

  const columnHeight = () => containerRef.current?.clientHeight ?? 0
  // The height on screen: CSS caps a saved height at 60% of a smaller column.
  const shownHeight = () => clampPanelHeight(height, columnHeight())

  const selectTab = (next: PanelTab) => {
    // Lines shown while the chat was open count as seen.
    if (tab === 'chat' && next !== 'chat') setSeenId(lastId)
    setTab(next)
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    // preventDefault stops text selection during the drag, but also the
    // focus a press gives; focus the handle so the arrow keys work after.
    e.preventDefault()
    e.currentTarget.focus()
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { startY: e.clientY, startHeight: shownHeight() }
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    // Up makes the panel taller: it grows from the bottom of the column.
    onResize(clampPanelHeight(drag.current.startHeight + drag.current.startY - e.clientY, columnHeight()))
  }

  const onPointerUp = () => {
    drag.current = null
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowUp' ? PANEL_KEY_STEP_PX : e.key === 'ArrowDown' ? -PANEL_KEY_STEP_PX : 0
    if (step === 0) return
    e.preventDefault()
    onResize(clampPanelHeight(shownHeight() + step, columnHeight()))
  }

  return (
    // --panel-h: the saved height; hive.css keeps it between 96px and 60% of the column.
    <section
      className="hive-panel"
      aria-label="Hive panel"
      hidden={!open}
      style={{ '--panel-h': `${height}px` } as CSSProperties}
    >
      <div
        className="hive-panel-handle"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Panel height"
        aria-valuenow={height}
        aria-valuemin={PANEL_MIN_PX}
        aria-valuetext={`${height} px`}
        tabIndex={0}
        title="Drag to resize"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
      >
        <span className="hive-panel-grip" />
      </div>
      <div className="hive-panel-tabs" role="tablist" aria-label="Hive panel tabs">
        {tabs.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`hive-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`hive-tabpanel-${id}`}
            className={cn('hive-panel-tab', tab === id && 'is-active')}
            onClick={() => selectTab(id)}
          >
            {label}
            {id === 'chat' && unread > 0 && (
              <span className="hive-panel-badge" title={`${unread} new "needs you" lines`}>{unread}</span>
            )}
            {id === 'jobs' && jobCount > 0 && (
              <span className="hive-panel-badge is-count" title={`${jobCount} ${jobCount === 1 ? 'job runs' : 'jobs run'} now`}>{jobCount}</span>
            )}
            {id === 'reminders' && reminderCount > 0 && (
              <span className="hive-panel-badge" title={`${reminderCount} ${reminderCount === 1 ? 'reminder is' : 'reminders are'} due`}>{reminderCount}</span>
            )}
          </button>
        ))}
      </div>
      {tabs.map(({ id }) => (
        <div
          key={id}
          role="tabpanel"
          id={`hive-tabpanel-${id}`}
          aria-labelledby={`hive-tab-${id}`}
          className="hive-panel-body"
          hidden={tab !== id}
        >
          {/* Hidden tabs and a closed panel stay mounted but stop fetching. */}
          <ViewActiveContext.Provider value={open && tab === id}>
            {content[id]}
          </ViewActiveContext.Provider>
        </div>
      ))}
    </section>
  )
}
