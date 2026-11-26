'use client'

/**
 * Pin button: pins or unpins a mission, on its Missions card and on the
 * pinned shelf.
 *
 * WHAT: PUT or DELETE .../sessions/<id>/pin, then the refresh event, so the
 * missions are read again and the card and the shelf show the change.
 * WHY no question before unpin: a pin is one click to set again.
 */

import { useState } from 'react'
import { Pin } from 'lucide-react'
import { toolUrl } from '@/lib/agent-tools/client/api'
import { notifySessionsRefresh } from '@/lib/agent-tools/client/live-updates'
import { cn } from '@/lib/utils'

/**
 * @param toolId    - Current tool
 * @param sessionId - A session of the mission: the newest one
 * @param name      - The mission name, for the label
 * @param pinned    - It is pinned now
 */
export function PinButton({ toolId, sessionId, name, pinned }: { toolId: string; sessionId: string; name: string; pinned: boolean }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const toggle = async () => {
    setBusy(true)
    setFailed(false)
    try {
      const res = await fetch(toolUrl(toolId, `/sessions/${encodeURIComponent(sessionId)}/pin`), {
        method: pinned ? 'DELETE' : 'PUT',
        cache: 'no-store',
      })
      if (!res.ok) throw new Error('pin failed')
      notifySessionsRefresh()
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  const title = failed
    ? 'The pin did not change. Try again.'
    : pinned
      ? 'Unpin. Retention can then delete it after 30 days with no activity.'
      : 'Pin: keep it, always show it, and a click resumes it.'
  return (
    <button
      type="button"
      className={cn('icon-btn mission-pin', pinned && 'is-pinned', failed && 'is-failed')}
      aria-pressed={pinned}
      aria-label={pinned ? `Unpin ${name}` : `Pin ${name}`}
      title={title}
      disabled={busy}
      onClick={() => void toggle()}
    >
      <Pin aria-hidden="true" />
    </button>
  )
}
