/**
 * BFF API Proxy: GET /api/agent-tools/[tool]/agents/[name]/stream
 *
 * SSE: the terminal of a new claude, by its tmux session name, before claude
 * has a session in the DB. Same events as the session terminal stream.
 *
 * Only for requests from the dashboard's own page on a loopback host; adds
 * the control token for ingest. The frontend never calls ingest directly.
 */

import type { NextRequest } from 'next/server'
import { proxyAgentStream } from '@/lib/agent-tools/terminal-stream-proxy'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest, { params }: { params: Promise<{ tool: string; name: string }> }) {
  const { tool, name } = await params
  return proxyAgentStream(request, tool, name)
}
