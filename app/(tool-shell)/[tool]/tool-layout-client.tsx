'use client'

import { type ReactNode } from 'react'
import { AgentToolProvider } from '@/lib/agent-tools/client-hooks'
import { ShellFrame } from '@/components/shell/shell-frame'
import type { AgentToolId } from '@/lib/agent-tools/types'

interface ToolLayoutClientProps {
  toolId: AgentToolId
  children: ReactNode
}

export function ToolLayoutClient({ toolId, children }: ToolLayoutClientProps) {
  return (
    <AgentToolProvider toolId={toolId}>
      <ShellFrame>
        {children}
      </ShellFrame>
    </AgentToolProvider>
  )
}
