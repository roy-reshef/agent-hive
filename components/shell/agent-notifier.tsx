'use client'

/**
 * Agent notifier: a desktop notification when a live agent needs you.
 *
 * WHAT: at each new hive feed snapshot, focus change, settings change, and
 * when a wait becomes due, it asks planAlerts what to send, then shows those
 * waits with the browser Notification API. It closes a notification when its
 * wait ends. A click focuses the dashboard and opens the agent's terminal
 * (or its session page when it has no agenthive pane). Renders nothing.
 * WHY in the shell: the feed runs on every page, so you get notified from
 * any page, also when the tab is in the background.
 * WHY the wait key as the tag: with two dashboard tabs open, the browser
 * replaces the second notification instead of showing it twice.
 * WHY the muted map as an input: a muted session has no waits, so a switch
 * to off also closes its open notification.
 *
 * @module components/shell/agent-notifier
 */

import { useEffect, useRef, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useHiveFeed } from '@/components/hive/hive-feed'
import { useAgentTool } from '@/lib/agent-tools/client-hooks'
import { sessionIdOfPath } from '@/lib/hive/attention'
import { useMutedSessions } from '@/lib/hive/muted-sessions'
import { readStored as readSeenSessions, usePageAttended } from '@/lib/hive/seen-sessions'
import { agentWaits, alertContent, endedKeys, planAlerts } from '@/lib/notifications/alerts'
import { usePermission } from '@/lib/notifications/permission'
import { useAlertSettings } from '@/lib/notifications/settings'
import { terminalHref } from '@/lib/terminal/terminal-link'

/** Most handled wait keys kept; the oldest go first. */
const HANDLED_LIMIT = 500
/** The app icon on each notification. */
const ALERT_ICON = '/brand/agenthive-icon-192.png'

/**
 * Add a key to the handled set, and drop the oldest when the set is full.
 *
 * WHY a limit: the set lives as long as the tab, and one key comes per wait.
 *
 * @param handled - The handled keys, oldest first
 * @param key     - The key to add
 */
function remember(handled: Set<string>, key: string): void {
  handled.add(key)
  if (handled.size > HANDLED_LIMIT) handled.delete(handled.values().next().value as string)
}

/** Sends the desktop notifications. Mount once, in the shell. */
export function AgentNotifier() {
  const agents = useHiveFeed((state) => state.agents)
  const permission = usePermission()
  const settings = useAlertSettings(permission === 'granted')
  const router = useRouter()
  const pathname = usePathname()
  const { href } = useAgentTool()
  const attended = usePageAttended()
  const muted = useMutedSessions()
  const activeSessionId = sessionIdOfPath(pathname, href('/sessions'))
  const attendedSessionId = attended ? activeSessionId : null

  const [openedAtMs] = useState(() => Date.now())
  // Moves when a wait becomes due, so the effect runs again with no new snapshot.
  const [dueTick, setDueTick] = useState(0)
  const handled = useRef(new Set<string>())
  const shown = useRef(new Map<string, Notification>())

  useEffect(() => {
    const nowMs = Date.now()
    const waits = agentWaits(agents, readSeenSessions(), muted)
    for (const key of endedKeys(shown.current.keys(), waits)) {
      shown.current.get(key)?.close()
      shown.current.delete(key)
    }

    const plan = planAlerts({ waits, handled: handled.current, settings, attendedSessionId, openedAtMs, nowMs })
    plan.drop.forEach((key) => remember(handled.current, key))
    for (const wait of plan.send) {
      remember(handled.current, wait.key)
      const { title, body } = alertContent(wait, settings.details)
      const notification = new Notification(title, { body, tag: wait.key, silent: !settings.sound, icon: ALERT_ICON })
      const sessionPath = href(`/sessions/${encodeURIComponent(wait.agent.sessionId)}`)
      const target = wait.agent.pane ? terminalHref(sessionPath) : sessionPath
      notification.onclick = () => {
        window.focus()
        router.push(target)
        notification.close()
      }
      notification.onclose = () => {
        if (shown.current.get(wait.key) === notification) shown.current.delete(wait.key)
      }
      shown.current.set(wait.key, notification)
    }

    if (plan.nextAtMs === null) return
    const timer = setTimeout(() => setDueTick((tick) => tick + 1), plan.nextAtMs - nowMs)
    return () => clearTimeout(timer)
  }, [agents, settings, attendedSessionId, openedAtMs, dueTick, href, router, muted])

  return null
}
