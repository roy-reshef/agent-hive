'use client'

/**
 * Notify switch: turns the notifications of one session off and on again,
 * in the session page header, left of End.
 *
 * WHAT: off mutes the session (lib/hive/muted-sessions.ts). Its agent then
 * never needs you: no desktop notification, no red ring or "?", no nav dot,
 * no tab count, no Missions or Hive "need you". Its sidebar icon shows a gray
 * stop sign. On by default.
 * WHY per session: an agent that runs a long job you check yourself sends
 * signals you do not need, and they hide the agents that need you.
 */

import { Bell, BellOff } from 'lucide-react'
import { isMuted, setSessionMuted, useMutedSessions } from '@/lib/hive/muted-sessions'

/**
 * The switch: on while the session sends its signals.
 *
 * @param sessionId - The session
 */
export function NotifySwitch({ sessionId }: { sessionId: string }) {
  const on = !isMuted(useMutedSessions(), sessionId)
  const Icon = on ? Bell : BellOff
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      className="btn notify-switch"
      title={on ? 'Turn off every notification and signal of this session' : 'Turn the notifications of this session on again'}
      onClick={() => setSessionMuted(sessionId, on)}
    >
      <span className="switch-track" aria-hidden="true" />
      <Icon className="notify-switch-icon" aria-hidden="true" />
      Notify
    </button>
  )
}
