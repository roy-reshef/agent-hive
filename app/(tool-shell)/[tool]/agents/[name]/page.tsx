'use client'

/**
 * New agent page: the terminal of a claude that has no transcript yet, under
 * the same top bar as a session page.
 *
 * WHAT: attaches to the claude by its tmux session name, and asks for its
 * status. The top bar shows the folder as the name, the folder, the session
 * id, Notify and End (see newAgentSession). When its session is in the DB
 * (after the first prompt), the page changes to the session page with the
 * terminal open.
 * WHY: claude writes no transcript before the first prompt, so there is no
 * session page to show until then. A trust prompt for a new folder shows here too.
 * WHY no Shell and no Notes: the shell takes its folder and profile from the
 * session row, and a note belongs to a session in the DB. Both come with the
 * session page after the first prompt.
 */

import { use, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { useAgentTool } from '@/lib/agent-tools/client-hooks'
import { SessionTerminal } from '@/components/terminal/session-terminal'
import { useNewAgentStatus } from '@/components/terminal/new-agent'
import { NotifySwitch } from '@/components/terminal/notify-switch'
import { EndSessionButton } from '@/components/terminal/end-session'
import { TraceThread } from '@/components/replay/trace-thread'
import { newAgentSession } from '@/lib/terminal/new-agent'
import { terminalHref } from '@/lib/terminal/terminal-link'
import type { TraceTurn } from '@/types/trace'

/** A new claude has no turns; one array, so the replay does not sort again on each render. */
const NO_TURNS: TraceTurn[] = []

/** The top bar needs no action after End: the status poll then says that claude stopped. */
const noop = () => {}

export default function NewAgentPage({ params }: { params: Promise<{ tool: string; name: string }> }) {
  const { name } = use(params)
  const { toolId, href } = useAgentTool()
  const router = useRouter()
  const status = useNewAgentStatus(toolId, name)

  // Once: href is a new function on each render of the tool layout.
  const readySessionId = status?.ready ? status.sessionId : null
  const moved = useRef(false)
  useEffect(() => {
    if (!readySessionId || moved.current) return
    moved.current = true
    router.replace(terminalHref(href(`/sessions/${encodeURIComponent(readySessionId)}`)))
  }, [readySessionId, router, href])

  const session = newAgentSession(name, status, toolId)
  // Notify and End need the session id, which the hook gives a moment after start.
  const sessionId = status?.running ? status.sessionId : null

  return (
    <TraceThread
      session={session}
      turns={NO_TURNS}
      sessionId={session.id}
      onBackToSessions={() => router.push(href('/sessions'))}
      hasMore={false}
      loadingMore={false}
      onLoadMore={noop}
      totalTurns={0}
      headerActions={(<>
        {status && !status.running && <span className="new-agent-page-note">This claude does not run any more.</span>}
        {sessionId && (<>
          <NotifySwitch sessionId={sessionId} />
          <EndSessionButton toolId={toolId} sessionId={sessionId} label={session.name ?? name} onEnded={noop} />
        </>)}
      </>)}
      terminal={<SessionTerminal toolId={toolId} sessionId={name} kind="new" />}
    />
  )
}
