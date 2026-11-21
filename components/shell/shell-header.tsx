'use client'

import Link from 'next/link'
import { getSourceLabel } from '@/types/trace'
import { useAgentTool, useIngestLiveUpdates } from '@/lib/agent-tools/client-hooks'
import { AgentHiveLogo } from '@/components/brand/agenthive-logo'
import { HeaderClock } from './header-clock'
import { HeaderPlanUsage } from './plan-usage'
import { ProfileSelector } from './profile-selector'

/**
 * App header. Left: brand, the plan usage. Right edge: the indexing indicator
 * (while ingest syncs), the profile filter, then the clock.
 *
 * WHY the filter on the right: it stays in one place on every page, apart
 * from the read-only numbers on the left.
 * WHY no period here: each view that shows a period (sessions list, Token
 * usage, Models & projects) has its own period control.
 *
 * WHY a clock, last: a full-screen browser hides the OS clock; the right end
 * is where the OS shows it.
 *
 * WHY no sync button: ingest keeps the index current by itself (file watcher
 * plus a periodic resync), so a manual sync is never needed.
 */
export function ShellHeader() {
  const { toolId, definition, href } = useAgentTool()
  const liveUpdates = useIngestLiveUpdates(toolId)
  const indexingSourceLabel = liveUpdates.currentSource
    ? getSourceLabel(liveUpdates.currentSource)
    : getSourceLabel(toolId)

  return (
    <header className="shell-header">
      {/* Brand: links to the home page, the Inbox */}
      <Link
        href={href(definition.defaultRoute)}
        aria-label="AgentHive home"
        className="shell-brand"
      >
        <AgentHiveLogo className="shell-brand-logo" />
        <span className="shell-brand-name">AgentHive</span>
      </Link>

      {/* Read-only numbers: the plan limits */}
      <div className="shell-header-stats">
        {definition.ui.features.planUsage && <HeaderPlanUsage />}
      </div>

      {/* Right edge: indexing indicator, the profile filter, then the clock */}
      <div className="shell-header-controls">
        {liveUpdates.indexing && (
          <span
            className="status-pill is-pulsing shell-indexing"
            title={`Ingest is ${liveUpdates.phase ?? 'syncing'}${liveUpdates.connected ? '' : ' (SSE reconnecting)'}`}
          >
            Indexing {indexingSourceLabel}
          </span>
        )}
        {/* Filter: profile (empty with one profile) */}
        <div className="shell-header-filters">
          <ProfileSelector />
        </div>
        <HeaderClock />
      </div>
    </header>
  )
}
