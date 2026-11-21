'use client'

/**
 * New agent page: the terminal of a claude that the dashboard just started.
 *
 * WHAT: attaches to the new claude by its tmux session name, and asks for its
 * status. When its session is in the DB (after the first prompt), the page
 * changes to the session page with the terminal open.
 * WHY: claude writes no transcript before the first prompt, so there is no
 * session page to show until then. A trust prompt for a new folder shows here too.
 */

import { use, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { useAgentTool } from '@/lib/agent-tools/client-hooks'
import { SessionTerminal } from '@/components/terminal/session-terminal'
import { useNewAgentStatus } from '@/components/terminal/new-agent'
import { terminalHref } from '@/lib/terminal/terminal-link'

export default function NewAgentPage({ params }: { params: Promise<{ tool: string; name: string }> }) {
  const { name } = use(params)
  const { toolId, href } = useAgentTool()
  const router = useRouter()
  const status = useNewAgentStatus(toolId, name)

  // Once: href is a new function on each render of the tool layout.
  const sessionId = status?.ready ? status.sessionId : null
  const moved = useRef(false)
  useEffect(() => {
    if (!sessionId || moved.current) return
    moved.current = true
    router.replace(terminalHref(href(`/sessions/${encodeURIComponent(sessionId)}`)))
  }, [sessionId, router, href])

  return (
    <div className="new-agent-page">
      <div className="new-agent-page-head">
        <span className="new-agent-page-title">New agent</span>
        <code className="new-agent-page-name">{name}</code>
        {status && !status.running && <span className="new-agent-page-note">This claude does not run any more.</span>}
      </div>
      <SessionTerminal toolId={toolId} sessionId={name} kind="new" />
    </div>
  )
}
