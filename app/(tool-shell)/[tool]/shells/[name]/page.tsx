'use client'

/**
 * Shell page: the terminal of a shell that the "+" dialog started.
 *
 * WHAT: attaches to the shell by its tmux session name. The shell keeps
 * running when you leave; its icon in the left bar opens this page again.
 * Close ends it (see close-shell.tsx); so does `exit` in the shell.
 * WHY a page by tmux session name: a shell writes no transcript, so it has no
 * session page.
 */

import { use, useState } from 'react'
import { useAgentTool } from '@/lib/agent-tools/client-hooks'
import { SessionTerminal } from '@/components/terminal/session-terminal'
import { CloseShellButton } from '@/components/terminal/close-shell'

export default function ShellPage({ params }: { params: Promise<{ tool: string; name: string }> }) {
  const { name } = use(params)
  const { toolId } = useAgentTool()
  // The shell that was closed from this page; its Close button goes away.
  const [closed, setClosed] = useState<string | null>(null)

  return (
    <div className="new-agent-page">
      <div className="new-agent-page-head">
        <span className="new-agent-page-title">Shell</span>
        <code className="new-agent-page-name">{name}</code>
        {closed !== name && (
          <span className="shell-page-actions">
            <CloseShellButton toolId={toolId} name={name} onClosed={() => setClosed(name)} />
          </span>
        )}
      </div>
      {/* key: a click on another shell icon mounts a new terminal, so its status starts again from "Starting". */}
      <SessionTerminal key={name} toolId={toolId} sessionId={name} kind="new-shell" />
    </div>
  )
}
