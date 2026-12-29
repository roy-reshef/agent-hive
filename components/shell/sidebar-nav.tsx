'use client'

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, usePathname } from 'next/navigation'
import { CircleHelp, Hexagon, List, Settings, Target, type LucideIcon } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useAgentTool, useAllLiveAgents } from '@/lib/agent-tools/client-hooks'
import { useHiveFeed } from '@/components/hive/hive-feed'
import { agentAttention, needsYou, sessionIdOfPath } from '@/lib/hive/attention'
import { isMuted, useMutedSessions } from '@/lib/hive/muted-sessions'
import { reportSeen, seenReportKey, usePageAttended, useSeenSessions } from '@/lib/hive/seen-sessions'
import { NewAgentButton } from '@/components/terminal/new-agent'
import { EndSessionPopover } from '@/components/terminal/end-session'
import { cn } from '@/lib/utils'
import { useProfileNames } from '@/lib/profiles/use-profile-names'
import { SidebarAgents } from './sidebar-agents'
import { SidebarShells } from './sidebar-shells'
import { PanelToggle } from './shell-panel'
import { MessageCenterToggle } from './message-center'

/**
 * Icon for each nav item id.
 *
 * WHY here and not in the tool definition: the definition describes routes and
 * text labels; the icon is a choice of the shell look. An item without an icon
 * shows its short text label instead.
 */
const NAV_ICONS: Record<string, LucideIcon> = {
  missions: Target,
  hive: Hexagon,
  ses: List,
}

/** Nav item that shows a dot when a live agent needs you: the home page, which puts the missions that need you first. */
const NEEDS_YOU_ITEM = 'missions'

function SidebarNavInner() {
  const { toolId, definition, capabilities, href } = useAgentTool()
  // WHY on every page: an agent that needs you should be seen from anywhere.
  // The agent icons follow the profile filter: "All" shows every profile. The
  // shell's hive feed reads the live agents once for the icons and the Hive.
  const { agents, generatedAt } = useHiveFeed(useShallow((s) => ({ agents: s.agents, generatedAt: s.generatedAt })))
  const router = useRouter()
  const pathname = usePathname()

  // The open session page counts as seen while you can see it: its tab shows
  // and its window has the focus. It counts when you come back to it.
  // WHY in render too: the store gets the time only after the render, and a
  // finished turn must not flash.
  const { seen, markSeen } = useSeenSessions()
  const attended = usePageAttended()
  const activeSessionId = sessionIdOfPath(pathname, href('/sessions'))
  const seenNow = useMemo(
    () => (activeSessionId && attended ? { ...seen, [activeSessionId]: Infinity } : seen),
    [seen, activeSessionId, attended],
  )
  useEffect(() => {
    if (activeSessionId && attended) markSeen(activeSessionId)
  }, [activeSessionId, attended, agents, markSeen])
  // The dot counts every profile, whatever the filter says, as the Missions page does.
  // A muted session never counts: you turned its signals off.
  const muted = useMutedSessions()
  const { agents: allAgents, generatedAt: allGeneratedAt } = useAllLiveAgents(toolId)

  // The metrics log gets your first look at each phase of the open session's
  // agent (see seenReportKey). WHY after the first read only: before it, a
  // live agent looks "not live", and the look would count twice.
  const reportedKey = useRef<string | null>(null)
  useEffect(() => {
    if (!activeSessionId || !attended || allGeneratedAt === null) return
    const key = seenReportKey(activeSessionId, allAgents.find((agent) => agent.sessionId === activeSessionId))
    if (key === reportedKey.current) return
    reportedKey.current = key
    reportSeen(toolId, activeSessionId)
  }, [activeSessionId, attended, allAgents, allGeneratedAt, toolId])
  const profiles = useProfileNames()
  const needYou = allAgents.filter((agent) =>
    needsYou(agentAttention(agent, seenNow[agent.sessionId], isMuted(muted, agent.sessionId)))).length

  // The tab title counts the same agents, as in a chat app: "(2) AgentHive".
  // WHY here: the nav is on every page, so the count shows from any page.
  // WHY the pathname too: a page change can set the title again without the count.
  useEffect(() => {
    const base = document.title.replace(/^\(\d+\) /, '')
    document.title = needYou > 0 ? `(${needYou}) ${base}` : base
  }, [needYou, pathname])

  // Right-click on an agent icon: the End session menu, next to that icon.
  const [agentMenu, setAgentMenu] = useState<{ sessionId: string; label: string; icon: HTMLElement } | null>(null)
  const closeAgentMenu = useCallback(() => setAgentMenu(null), [])

  // The settings page sits apart from the tool's nav items, above Help.
  const settingsHref = href('/settings')
  const settingsActive = pathname === settingsHref || pathname.startsWith(settingsHref + '/')

  // Filter nav items by required capability
  const visibleItems = definition.nav.filter(
    item => !item.requiredCapability || capabilities[item.requiredCapability]
  )

  return (
    <nav className="sidebar-nav">
      {visibleItems.map((item) => {
        // Build the full href for this nav item under the current tool
        const itemHref = href(item.href(definition.id).replace(/^\/[^/]+/, ''))
        // Active if pathname matches the item's target (or starts with it for nested routes)
        const isActive =
          pathname === itemHref || pathname.startsWith(itemHref + '/') || pathname.startsWith(itemHref + '?')
        const Icon = NAV_ICONS[item.id]

        return (
          <button
            key={item.id}
            type="button"
            title={item.title}
            aria-label={item.title}
            onClick={() => router.push(itemHref)}
            className={cn('sidebar-nav-item', isActive && 'is-active')}
          >
            {Icon ? <Icon className="sidebar-nav-icon" /> : item.label}
            {item.id === NEEDS_YOU_ITEM && needYou > 0 && (
              <span className="sidebar-nav-dot" aria-label={`${needYou} need you`} />
            )}
          </button>
        )
      })}
      <SidebarAgents
        agents={agents}
        seen={seenNow}
        muted={muted}
        activeSessionId={activeSessionId}
        sessionHref={(sessionId) => href(`/sessions/${encodeURIComponent(sessionId)}`)}
        toolHref={href}
        nowMs={generatedAt ? Date.parse(generatedAt) : 0}
        onAgentMenu={(agent, label, icon) => setAgentMenu({ sessionId: agent.sessionId, label, icon })}
        profiles={profiles}
      />
      {agentMenu && (
        <EndSessionPopover
          key={agentMenu.sessionId}
          toolId={definition.id}
          sessionId={agentMenu.sessionId}
          label={agentMenu.label}
          anchor={agentMenu.icon.getBoundingClientRect()}
          side="right"
          withMenu
          onClose={closeAgentMenu}
          onEnded={closeAgentMenu}
        />
      )}
      {definition.ui.features.terminal && <SidebarShells />}
      {definition.ui.features.terminal && <NewAgentButton />}
      <div className="sidebar-nav-spacer" />
      <PanelToggle />
      <MessageCenterToggle />
      <button
        type="button"
        title="Settings"
        aria-label="Settings"
        onClick={() => router.push(settingsHref)}
        className={cn('sidebar-nav-item', settingsActive && 'is-active')}
      >
        <Settings className="sidebar-nav-icon" />
      </button>
      <button
        type="button"
        title="Help"
        aria-label="Help"
        className="sidebar-nav-item"
      >
        <CircleHelp className="sidebar-nav-icon" />
      </button>
    </nav>
  )
}

export function SidebarNav() {
  return (
    <Suspense fallback={
      <nav className="sidebar-nav">
        {/* Minimal skeleton fallback */}
      </nav>
    }>
      <SidebarNavInner />
    </Suspense>
  )
}
