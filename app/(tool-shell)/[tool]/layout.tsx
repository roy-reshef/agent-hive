import type { ReactNode } from 'react'
import { notFound } from 'next/navigation'
import { assertSourceToolId } from '@/lib/agent-tools/registry'
import { ToolLayoutClient } from './tool-layout-client'

interface ToolLayoutProps {
  children: ReactNode
  params: Promise<{ tool: string }>
}

export default async function ToolLayout({ children, params }: ToolLayoutProps) {
  const { tool } = await params

  // Validate tool param — return 404 for unknown tools
  let toolId: ReturnType<typeof assertSourceToolId>
  try {
    toolId = assertSourceToolId(tool)
  } catch {
    notFound()
  }

  return (
    <ToolLayoutClient toolId={toolId}>
      {children}
    </ToolLayoutClient>
  )
}
