'use client'

/**
 * Agent tool React context.
 *
 * WHAT: AgentToolProvider puts the current tool (id, definition,
 * capabilities, href builder) in context; useAgentTool() reads it.
 * WHY: every page and component under the [tool] layout needs the tool, and
 * the provider only exposes compile-time definition data: no IO, no fetch.
 */

import { createContext, useContext, useMemo, type ReactNode } from 'react'
import type { AgentToolId, AgentToolContextValue } from '../types'
import { getDefinition } from '../registry'

/**
 * React context for agent tool data.
 * Defaults to null: components must be wrapped in AgentToolProvider.
 */
export const AgentToolContext = createContext<AgentToolContextValue | null>(null)

/**
 * Provider that supplies agent tool context to the component tree.
 *
 * Wraps children in AgentToolContext.Provider with a computed value containing:
 * - toolId: current tool from URL segment
 * - definition: full AgentToolDefinition (capabilities, nav, UI profile)
 * - capabilities: convenience shortcut to definition.capabilities
 * - href: URL builder that prepends `/{toolId}` to any route
 *
 * WHY memoized: a new value object on each render re-renders every
 * useAgentTool() consumer; the value changes only with toolId.
 *
 * @example
 * ```tsx
 * // In app/(tool-shell)/[tool]/layout.tsx
 * export default async function ToolLayout({ children, params }) {
 *   const { tool } = await params
 *   const toolId = assertSourceToolId(tool)
 *   return (
 *     <AgentToolProvider toolId={toolId}>
 *       <ShellFrame>{children}</ShellFrame>
 *     </AgentToolProvider>
 *   )
 * }
 * ```
 */
export function AgentToolProvider({
  toolId,
  children,
}: {
  toolId: AgentToolId
  children: ReactNode
}) {
  const value = useMemo<AgentToolContextValue>(() => {
    const definition = getDefinition(toolId)
    return {
      toolId,
      definition,
      capabilities: definition.capabilities,
      href: (route: string) => `/${toolId}${route}`,
    }
  }, [toolId])

  return (
    <AgentToolContext.Provider value={value}>
      {children}
    </AgentToolContext.Provider>
  )
}

/**
 * Hook to access the current agent tool context.
 *
 * Must be called within a component tree wrapped by AgentToolProvider.
 * Throws a descriptive error if used outside the provider to catch
 * misconfiguration at development time.
 *
 * @returns AgentToolContextValue with toolId, definition, capabilities, href builder
 * @throws Error if called outside AgentToolProvider
 *
 * @example
 * ```tsx
 * function MyComponent() {
 *   const { toolId, capabilities, href } = useAgentTool()
 *   return <a href={href('/hive')}>{toolId} Hive</a>
 * }
 * ```
 */
export function useAgentTool(): AgentToolContextValue {
  const ctx = useContext(AgentToolContext)
  if (ctx === null) {
    throw new Error(
      'useAgentTool() must be used within an AgentToolProvider. ' +
        'Wrap your layout in app/(tool-shell)/[tool]/layout.tsx with ' +
        '<AgentToolProvider toolId={...}>.',
    )
  }
  return ctx
}
