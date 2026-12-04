'use client'

import type { RefObject } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { PanelBottom } from 'lucide-react'
import { useAgentTool } from '@/lib/agent-tools/client-hooks'
import { useHiveFeed } from '@/components/hive/hive-feed'
import { ChatTab, waitingAgents } from '@/components/hive/chat-tab'
import { HivePanel, usePanelOpen } from '@/components/hive/hive-panel'
import { jobRows, JobsTab } from '@/components/hive/jobs-tab'
import { MetricsTab } from '@/components/hive/metrics-tab'
import { Rankings } from '@/components/hive/rankings'
import { TokenUsage } from '@/components/hive/token-usage'
import { useMutedSessions } from '@/lib/hive/muted-sessions'
import { RemindersTab } from '@/components/reminders/reminders-tab'
import { dueReminders } from '@/lib/reminders/alerts'
import { useReminders } from '@/lib/reminders/client'

/**
 * Where a click on a chat line goes.
 *
 * WHAT: null on the Hive, where the page opens the bee card; the session page
 * on every other page.
 * WHY: only the Hive has bees to select.
 *
 * @param pathname    - The current path
 * @param hivePath    - Path of the Hive page
 * @param sessionPath - Path of the line's session page
 * @returns The path to open, or null to select the bee
 */
export function chatLineHref(pathname: string, hivePath: string, sessionPath: string): string | null {
  return pathname === hivePath || pathname.startsWith(`${hivePath}/`) ? null : sessionPath
}

/**
 * The bottom panel of the shell, on every page: Token usage, Models &
 * projects, Metrics, Chat (the hive log from the shared hive feed, and the
 * dialogs that wait for your answer), Jobs, and Reminders.
 *
 * @param containerRef - The column of the page and the panel, for the height limit
 */
export function ShellPanel({ containerRef }: { containerRef: RefObject<HTMLDivElement | null> }) {
  const { toolId, href, definition } = useAgentTool()
  const router = useRouter()
  const pathname = usePathname()
  const [open] = usePanelOpen()
  const events = useHiveFeed((s) => s.model.events)
  const select = useHiveFeed((s) => s.select)
  // The rows the Jobs tab lists, so the count and the table agree.
  const jobCount = useHiveFeed((s) => jobRows(s.agents).length)
  const reminderCount = useReminders((s) => dueReminders(s.reminders).length)

  const onSelect = (sessionId: string) => {
    const target = chatLineHref(pathname, href('/hive'), href(`/sessions/${encodeURIComponent(sessionId)}`))
    if (target) router.push(target)
    else select(sessionId)
  }

  return (
    <HivePanel
      open={open}
      containerRef={containerRef}
      events={events}
      usage={<TokenUsage toolId={toolId} />}
      rankings={<Rankings toolId={toolId} />}
      metrics={<MetricsTab toolId={toolId} />}
      chat={<ChatTab events={events} onSelect={onSelect} />}
      jobs={definition.ui.features.jobs ? <JobsTab /> : undefined}
      jobCount={jobCount}
      reminders={<RemindersTab />}
      reminderCount={reminderCount}
    />
  )
}

/**
 * The left nav button that opens and closes the bottom panel.
 *
 * WHAT: while the panel is closed, a badge counts the agents that wait for
 * your answer (the "Waiting for you" column of the Chat tab), and the
 * tooltip says it.
 * WHY: a closed panel shows no sign that another agent asks you something;
 * the badge shows it from any page without taking the screen. Open, the
 * panel shows the agents itself.
 * WHY aria-pressed and one fixed name: a screen reader then says "Bottom
 * panel, pressed" or "not pressed"; the tooltip says what a click does.
 */
export function PanelToggle() {
  const [open, setOpen] = usePanelOpen()
  const agents = useHiveFeed((s) => s.agents)
  const muted = useMutedSessions()
  const waiting = open ? 0 : waitingAgents(agents, muted).length
  const waitTitle = waiting === 1 ? '1 agent waits for your answer' : `${waiting} agents wait for your answer`
  return (
    <button
      type="button"
      className="sidebar-nav-item"
      aria-label="Bottom panel"
      aria-pressed={open}
      title={open ? 'Hide the bottom panel' : waiting > 0 ? `Show the bottom panel: ${waitTitle}` : 'Show the bottom panel'}
      onClick={() => setOpen(!open)}
    >
      <PanelBottom className="sidebar-nav-icon" />
      {waiting > 0 && <span className="sidebar-nav-badge">{waiting}</span>}
    </button>
  )
}
