'use client'

import type { RefObject } from 'react'
import { PanelBottom } from 'lucide-react'
import { useAgentTool } from '@/lib/agent-tools/client-hooks'
import { useHiveFeed } from '@/components/hive/hive-feed'
import { HivePanel, usePanelOpen } from '@/components/hive/hive-panel'
import { jobRows, JobsTab } from '@/components/hive/jobs-tab'
import { MetricsTab } from '@/components/hive/metrics-tab'
import { Rankings } from '@/components/hive/rankings'
import { TokenUsage } from '@/components/hive/token-usage'
import { RemindersTab } from '@/components/reminders/reminders-tab'
import { dueReminders } from '@/lib/reminders/alerts'
import { useReminders } from '@/lib/reminders/client'

/**
 * The bottom panel of the shell, on every page: Token usage, Models &
 * projects, Metrics, Jobs, and Reminders. The agents that need you are in the
 * Message center, on the right (message-center.tsx).
 *
 * @param containerRef - The column of the page and the panel, for the height limit
 */
export function ShellPanel({ containerRef }: { containerRef: RefObject<HTMLDivElement | null> }) {
  const { toolId, definition } = useAgentTool()
  const [open] = usePanelOpen()
  // The rows the Jobs tab lists, so the count and the table agree.
  const jobCount = useHiveFeed((s) => jobRows(s.agents).length)
  const reminderCount = useReminders((s) => dueReminders(s.reminders).length)

  return (
    <HivePanel
      open={open}
      containerRef={containerRef}
      usage={<TokenUsage toolId={toolId} />}
      rankings={<Rankings toolId={toolId} />}
      metrics={<MetricsTab toolId={toolId} />}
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
 * WHY aria-pressed and one fixed name: a screen reader then says "Bottom
 * panel, pressed" or "not pressed"; the tooltip says what a click does.
 */
export function PanelToggle() {
  const [open, setOpen] = usePanelOpen()
  return (
    <button
      type="button"
      className="sidebar-nav-item"
      aria-label="Bottom panel"
      aria-pressed={open}
      title={open ? 'Hide the bottom panel' : 'Show the bottom panel'}
      onClick={() => setOpen(!open)}
    >
      <PanelBottom className="sidebar-nav-icon" />
    </button>
  )
}
