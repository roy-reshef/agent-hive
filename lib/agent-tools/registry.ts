/**
 * Agent Tool Registry
 *
 * Central registry mapping AgentToolId to AgentToolDefinition.
 * Used by AgentToolProvider to resolve tool profiles at runtime.
 *
 * Pure TypeScript — no React, no IO, no side effects.
 */

import { TRACE_SOURCES } from '@/types/trace'
import type { AgentToolDefinition, AgentToolId, SourceToolId } from './types'
import claudeCodeDef from './claude-code/definition'

/**
 * Map of all tool definitions indexed by AgentToolId.
 * Used by getDefinition() for O(1) lookup.
 */
export const AGENT_TOOL_DEFINITIONS: Record<AgentToolId, AgentToolDefinition> = {
  'claude-code': claudeCodeDef,
}

/**
 * Ordered array of source tool IDs (from TRACE_SOURCES).
 */
export const TOOL_IDS: SourceToolId[] = [...TRACE_SOURCES]

/**
 * Look up a tool definition by its ID.
 * Returns the full AgentToolDefinition — capabilities, nav, UI profile, etc.
 */
export function getDefinition(toolId: AgentToolId): AgentToolDefinition {
  return AGENT_TOOL_DEFINITIONS[toolId]
}

/**
 * Validate and narrow a raw string to a provider id (the `[tool]` URL segment).
 * Throws an Error with a descriptive message listing valid IDs if the input
 * is not a registered tool ID.
 *
 * Use this at trust boundaries (e.g. URL param parsing) to ensure
 * downstream code only sees valid ids. The one check for the shell layout
 * and the BFF routes (AgentToolId and SourceToolId are the same set).
 */
export function assertSourceToolId(raw: string): SourceToolId {
  if (TOOL_IDS.includes(raw as SourceToolId)) {
    return raw as SourceToolId
  }
  throw new Error(
    `Invalid source tool ID: "${raw}". Expected one of: ${TOOL_IDS.join(', ')}.`,
  )
}
