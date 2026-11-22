/**
 * Claude Code Agent Tool Definition
 *
 * Session browsing + replay focused. Supports subagent relationships.
 */

import type { AgentToolDefinition } from '../types'
import { formatToolDisplay } from '@/components/replay/tool-formatters'

const definition: AgentToolDefinition = {
  id: 'claude-code',
  label: 'Claude Code',
  defaultRoute: '/missions',
  capabilities: {
    sessions: true,
    replay: true,
    activity: true,
    subagents: true,
  },
  // Missions is the home page, so it comes first.
  nav: [
    {
      id: 'missions',
      href: (toolId) => `/${toolId}/missions`,
      label: 'MIS',
      title: 'Missions',
    },
    {
      id: 'hive',
      href: (toolId) => `/${toolId}/hive`,
      label: 'HIV',
      title: 'Hive',
    },
    {
      id: 'ses',
      href: (toolId) => `/${toolId}/sessions`,
      label: 'SES',
      title: 'Sessions',
    },
  ],
  ui: {
    assistantLabel: 'Claude',
    cliName: 'claude',
    resumeCommand: (sessionId) => `agenthive claude --resume ${sessionId}`,
    // Claude Code draws this mark before your messages (and before the input box).
    terminal: { userMark: '❯' },
    // Edit, MultiEdit and Write inputs show as diffs and files.
    replay: { formatToolDisplay },
    features: { planUsage: true, terminal: true, jobs: true },
  },
}

export default definition
