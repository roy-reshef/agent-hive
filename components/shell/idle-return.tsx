'use client'

/**
 * Idle return: after 15 minutes with no use of the app, it opens the home
 * page (Missions).
 *
 * WHAT: a key, a click, a pointer move, the wheel or a touch in this tab is
 * use. A check every CHECK_MS, and when the tab shows again, opens the home
 * page once the last use is IDLE_RETURN_MS old. On the home page it does nothing.
 * WHY: when you come back after a break, you see where each mission stands,
 * not the page you left.
 * WHY the tab showing again is no use, but runs the check: that is the moment
 * you come back, and a hidden tab runs its timers late.
 * WHY capture: the terminal handles its keys itself; capture sees them first.
 */

import { useEffect, useRef } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useAgentTool } from '@/lib/agent-tools/client-hooks'

/** No use for this long opens the home page. */
export const IDLE_RETURN_MS = 15 * 60_000
/** How often the time since the last use is checked. */
const CHECK_MS = 15_000
/** The events that count as use. */
const USE_EVENTS = ['keydown', 'pointerdown', 'pointermove', 'wheel', 'touchstart'] as const

/**
 * True when the app must open the home page now.
 *
 * @param lastUseMs - The last use (epoch ms)
 * @param nowMs     - The time now
 * @param pathname  - The page that shows
 * @param homeHref  - The home page path
 * @param idleMs    - The time with no use
 */
export function shouldReturn(lastUseMs: number, nowMs: number, pathname: string, homeHref: string, idleMs = IDLE_RETURN_MS): boolean {
  return pathname !== homeHref && nowMs - lastUseMs >= idleMs
}

/** Opens the home page after IDLE_RETURN_MS with no use; renders nothing. */
export function IdleReturn() {
  const { definition, href } = useAgentTool()
  const router = useRouter()
  const pathname = usePathname()
  const homeHref = href(definition.defaultRoute)
  // WHY a ref: the last use must survive the effect that starts again on each page change.
  const lastUse = useRef(0)

  useEffect(() => {
    if (lastUse.current === 0) lastUse.current = Date.now()
    const used = () => { lastUse.current = Date.now() }
    const check = () => {
      if (!shouldReturn(lastUse.current, Date.now(), pathname, homeHref)) return
      lastUse.current = Date.now()
      router.push(homeHref)
    }
    const shown = () => { if (document.visibilityState === 'visible') check() }
    for (const name of USE_EVENTS) window.addEventListener(name, used, { capture: true, passive: true })
    document.addEventListener('visibilitychange', shown)
    const timer = setInterval(check, CHECK_MS)
    return () => {
      for (const name of USE_EVENTS) window.removeEventListener(name, used, { capture: true })
      document.removeEventListener('visibilitychange', shown)
      clearInterval(timer)
    }
  }, [router, pathname, homeHref])

  return null
}
