/**
 * BFF API Proxy: GET /api/agent-tools/[tool]/agents/[name]
 *
 * NewAgentStatus of a claude started from the dashboard: does its tmux
 * session run, what is its session id, and is that session in the DB yet.
 *
 * Only for requests from the dashboard's own page on a loopback host; adds
 * the control token for ingest. The frontend never calls ingest directly.
 */

import type { NextRequest } from 'next/server'
import { newAgentStatus } from '@/lib/agent-tools/agent-control-proxy'

export async function GET(request: NextRequest, { params }: { params: Promise<{ tool: string; name: string }> }) {
  const { tool, name } = await params
  return newAgentStatus(request, tool, name)
}
