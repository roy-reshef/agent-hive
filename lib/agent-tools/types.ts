/**
 * Agent Tool Type System
 *
 * Defines the compile-time contract for the multi-source agent dashboard.
 * All types are pure TypeScript — no React dependencies, no IO.
 *
 */

import type { TraceSource, TraceToolCall } from '@/types/trace'
import type { ToolDisplay } from '@/components/replay/tool-formatters'

// ============================================================================
// Agent Tool Identity
// ============================================================================

/**
 * Concrete ingest-backed agent tool sources. Same set as TraceSource.
 */
export type SourceToolId = TraceSource

/**
 * Supported tool scopes in the shell (the `[tool]` URL segment).
 * Equal to SourceToolId: there is no synthetic aggregate scope.
 */
export type AgentToolId = SourceToolId

// ============================================================================
// Tool Capabilities
// ============================================================================

/**
 * Feature flags declaring what capabilities a tool supports.
 * Used by CapabilityGate to conditionally render nav items, pages, and features.
 *
 * Default values (before tool-specific overrides):
 * - sessions: true
 * - replay: true
 * - activity: true
 * - subagents: per tool
 */
export interface AgentToolCapabilities {
  /** Session browsing (list + detail) */
  sessions: boolean
  /** Turn-level session replay */
  replay: boolean
  /** Activity/event log browsing */
  activity: boolean
  /** Subagent relationship tracking */
  subagents: boolean
}

// ============================================================================
// Navigation
// ============================================================================

/**
 * Navigation item for the sidebar.
 * Each tool profile defines its own nav items filtered by capabilities.
 */
export interface ToolNavItem {
  /** Unique nav item identifier (e.g. 'ovr', 'ses', 'act') */
  id: string
  /** URL builder function that accepts a tool ID and returns the full href */
  href: (toolId: AgentToolId) => string
  /** Short abbreviation label (e.g. 'OVR', 'SES', 'ACT') */
  label: string
  /** Full tooltip title (e.g. 'Overview', 'Sessions', 'Activity') */
  title: string
  /** If set, nav item only appears when this capability is true */
  requiredCapability?: keyof AgentToolCapabilities
}

// ============================================================================
// UI Profile
// ============================================================================

/**
 * Per-tool UI profile: the texts, commands and replay formatting that differ
 * per provider. Components read it through useAgentTool().definition.ui, so a
 * new provider fills its definition file and needs no component changes.
 * All fields are client-safe: no server-only functions or IO.
 */
export interface AgentToolUIProfile {
  /** Speaker label of the agent's messages in the replay (e.g. 'Claude') */
  assistantLabel: string
  /** The agent's CLI command, as terminal hints name it (e.g. 'claude') */
  cliName: string
  /** The shell command that continues a session inside agenthive tmux */
  resumeCommand: (sessionId: string) => string
  /** Live terminal */
  terminal: {
    /** The mark the agent puts before your messages, to find and paint them */
    userMark: string
  }
  /** Replay */
  replay: {
    /** How a tool call's input shows: a diff for edits, the file for writes, else JSON */
    formatToolDisplay: (tool: TraceToolCall) => ToolDisplay
  }
  /** Which provider features the UI offers */
  features: {
    /** The plan usage pill in the header */
    planUsage: boolean
    /** The live terminal, the session shell, End session and New agent */
    terminal: boolean
    /** The Jobs tab of the bottom panel */
    jobs: boolean
  }
}

// ============================================================================
// Agent Tool Context
// ============================================================================

/**
 * Value provided by AgentToolProvider React context.
 * Available to all components within a [tool] layout.
 */
export interface AgentToolContextValue {
  /** Current tool ID from URL segment */
  toolId: AgentToolId
  /** Full tool definition with capabilities, nav, and UI profile */
  definition: AgentToolDefinition
  /** Tool capabilities for conditional rendering */
  capabilities: AgentToolCapabilities
  /** URL builder: prepends '/{toolId}' to the given route */
  href: (route: string) => string
}

// ============================================================================
// Agent Tool Definition
// ============================================================================

/**
 * Complete definition of an agent tool.
 * Each registered tool has one definition
 * registered in lib/agent-tools/registry.ts.
 */
export interface AgentToolDefinition {
  /** Tool identifier matching URL segment */
  id: AgentToolId
  /** Full display name (e.g. 'Claude Code') */
  label: string
  /** Default route when navigating to this tool (e.g. '/hive') */
  defaultRoute: string
  /** Feature flags controlling visible pages and capabilities */
  capabilities: AgentToolCapabilities
  /** Sidebar navigation items */
  nav: ToolNavItem[]
  /** UI profile: labels, commands, replay formatting and features */
  ui: AgentToolUIProfile
}
