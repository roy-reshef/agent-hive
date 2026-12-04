'use client'

import { useRef, type ReactNode } from 'react'
import { HiveFeed } from '@/components/hive/hive-feed'
import { ReminderAlert } from '@/components/reminders/reminder-alert'
import { AgentNotifier } from './agent-notifier'
import { IdleReturn } from './idle-return'
import { ShellHeader } from './shell-header'
import { ShellPanel } from './shell-panel'
import { SidebarNav } from './sidebar-nav'

interface ShellFrameProps {
  /** Page content rendered in the main content area */
  children: ReactNode
}

/**
 * App shell: header, left nav, page content and the bottom panel below it.
 * Sessions are browsed on the sessions page (left nav), not in a side panel.
 *
 * WHY the panel, the hive feed, the notifiers and the idle return here: they
 * work on every page, and they stay mounted when you change pages, so the tabs
 * and the hive log keep their state, the notifiers keep what they sent, a
 * reminder shows on any page, and the idle return keeps the time of your last use.
 */
export function ShellFrame({ children }: ShellFrameProps) {
  const contentRef = useRef<HTMLDivElement>(null)
  return (
    <div className="shell-frame">
      <HiveFeed />
      <AgentNotifier />
      <ReminderAlert />
      <IdleReturn />
      <ShellHeader />
      <main className="shell-main">
        <SidebarNav />
        <div className="shell-content" ref={contentRef}>
          <div className="shell-page">
            {children}
          </div>
          <ShellPanel containerRef={contentRef} />
        </div>
      </main>
    </div>
  )
}
