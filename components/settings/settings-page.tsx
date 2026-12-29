'use client'

/**
 * Settings page: the section links on the left, the open section on the right.
 *
 * WHAT: each section has its own URL (/<tool>/settings/<section>), so a link
 * can open it. A change in a section takes effect at once; there is no save.
 * WHY one page for all settings: you look for a setting in one place, not
 * next to each feature.
 */

import Link from 'next/link'
import type { ComponentType } from 'react'
import { useAgentTool } from '@/lib/agent-tools/client-hooks'
import { SETTINGS_SECTIONS, type SettingsSectionId } from '@/lib/settings/sections'
import { cn } from '@/lib/utils'
import { AutomationSettings } from './automation-settings'
import { NotificationSettings } from './notification-settings'
import { SessionCleanupSettings } from './cleanup-settings'
import { PlanUsageSettings } from './usage-settings'

/** The view of each section. */
const SECTION_VIEWS: Record<SettingsSectionId, ComponentType> = {
  notifications: NotificationSettings,
  usage: PlanUsageSettings,
  cleanup: SessionCleanupSettings,
  automation: AutomationSettings,
}

/**
 * @param section - The open section
 */
export function SettingsPage({ section }: { section: SettingsSectionId }) {
  const { href } = useAgentTool()
  const View = SECTION_VIEWS[section]
  return (
    <div className="settings-root">
      <h1 className="settings-title">Settings</h1>
      <div className="settings-body">
        <nav className="settings-sections" aria-label="Settings sections">
          {SETTINGS_SECTIONS.map((item) => (
            <Link
              key={item.id}
              href={href(`/settings/${item.id}`)}
              aria-current={item.id === section ? 'page' : undefined}
              className={cn('settings-section-link', item.id === section && 'is-active')}
            >
              {item.title}
            </Link>
          ))}
        </nav>
        <div className="card settings-panel">
          <View />
        </div>
      </div>
    </div>
  )
}
