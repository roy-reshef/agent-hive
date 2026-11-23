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
import { useShells } from '@/components/shell/sidebar-shells'
import { profileColorStyle } from '@/lib/profiles/profile-color'
import { useProfileNames } from '@/lib/profiles/use-profile-names'
import { cn } from '@/lib/utils'

export default function ShellPage({ params }: { params: Promise<{ tool: string; name: string }> }) {
  const { name } = use(params)
  const { toolId } = useAgentTool()
  // The shell that was closed from this page; its Close button goes away.
  const [closed, setClosed] = useState<string | null>(null)
  // The top row in the shell's profile color, as its icon in the left bar.
  const profileStyle = profileColorStyle(useShells(toolId).find((s) => s.name === name)?.profile, useProfileNames())

  return (
    <div className="new-agent-page">
      <div className={cn('new-agent-page-head', profileStyle && 'has-profile')} style={profileStyle}>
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
