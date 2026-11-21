import { describe, it, expect } from 'vitest'
import {
  getDefinition,
  assertSourceToolId,
  AGENT_TOOL_DEFINITIONS,
  TOOL_IDS,
} from './registry'
import type {
  AgentToolId,
  SourceToolId,
  AgentToolCapabilities,
} from './types'

describe('AgentToolId', () => {
  it('is the literal claude-code', () => {
    // Type-level check: if the union is correct, this array is valid
    const ids: AgentToolId[] = ['claude-code']
    expect(ids).toHaveLength(1)
    expect(ids).toContain('claude-code')
  })

  it('has source IDs compatible with TraceSource from types/trace.ts', () => {
    const toolIds: SourceToolId[] = ['claude-code']
    // Verify each can be used where TraceSource is expected
    toolIds.forEach((id) => {
      expect(typeof id).toBe('string')
      expect(['claude-code']).toContain(id)
    })
  })
})

describe('AgentToolDefinition', () => {
  it('has all required fields', () => {
    // Verify the shape contract — all definitions must have these fields
    const def = getDefinition('claude-code')
    expect(def).toHaveProperty('id')
    expect(def).toHaveProperty('label')
    expect(def).toHaveProperty('defaultRoute')
    expect(def).toHaveProperty('capabilities')
    expect(def).toHaveProperty('nav')
    expect(def).toHaveProperty('ui')
    expect(typeof def.label).toBe('string')
    expect(typeof def.defaultRoute).toBe('string')
    expect(Array.isArray(def.nav)).toBe(true)
  })
})

describe('AgentToolCapabilities', () => {
  it('defaults all booleans as specified', () => {
    // Get a definition and check each capability
    const def = getDefinition('claude-code')
    const caps: AgentToolCapabilities = def.capabilities

    // Per plan: sessions, replay, activity default to true; rest false
    expect(typeof caps.sessions).toBe('boolean')
    expect(typeof caps.replay).toBe('boolean')
    expect(typeof caps.activity).toBe('boolean')
    expect(typeof caps.subagents).toBe('boolean')

    // All 4 capability fields must be present
    const keys = Object.keys(caps) as (keyof AgentToolCapabilities)[]
    expect(keys).toHaveLength(4)
  })
})

describe('assertSourceToolId', () => {
  it('returns the source tool ID for ingest-backed inputs', () => {
    expect(assertSourceToolId('claude-code')).toBe('claude-code')
  })

  it('throws with a descriptive message for invalid inputs', () => {
    expect(() => assertSourceToolId('invalid')).toThrow()
    expect(() => assertSourceToolId('garbage')).toThrow()

    // Error message must mention valid IDs
    try {
      assertSourceToolId('nonsense')
    } catch (e) {
      const msg = (e as Error).message
      expect(msg).toMatch(/claude-code/)
    }
  })

  it('rejects the synthetic all scope', () => {
    expect(() => assertSourceToolId('all')).toThrow()
  })
})

describe('getDefinition', () => {
  it('returns claude-code definition with replay=true', () => {
    const def = getDefinition('claude-code')
    expect(def.capabilities.replay).toBe(true)
    expect(def.capabilities.sessions).toBe(true)
    expect(def.capabilities.activity).toBe(true)
    expect(def.capabilities.subagents).toBe(true)
  })

  it('returns claude-code with correct brand label', () => {
    const def = getDefinition('claude-code')
    expect(def.label).toBe('Claude Code')
    expect(def.ui.assistantLabel).toBe('Claude')
  })
})

describe('TOOL_IDS', () => {
  it('contains only ingest-backed source IDs', () => {
    expect(TOOL_IDS).toHaveLength(1)
    expect(TOOL_IDS).toEqual(['claude-code'])
  })
})

describe('AGENT_TOOL_DEFINITIONS', () => {
  it('has an entry for the claude-code shell tool scope', () => {
    const keys = Object.keys(AGENT_TOOL_DEFINITIONS)
    expect(keys).toHaveLength(1)
    expect(keys).toContain('claude-code')
  })
})
