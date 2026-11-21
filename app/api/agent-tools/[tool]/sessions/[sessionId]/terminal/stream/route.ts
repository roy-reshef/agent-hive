/**
 * BFF SSE Proxy: GET /api/agent-tools/[tool]/sessions/[sessionId]/terminal/stream?cols=&rows=
 *
 * Attaches a new tmux client to the session and passes its output through
 * as SSE (events: ready, output, exit). Closing the EventSource closes the
 * tmux client; claude keeps running.
 *
 * Only for requests from the dashboard's own page on a loopback host; adds
 * the control token for ingest. When ingest refuses, the status passes
 * through, so the EventSource stops instead of reconnecting.
 * See lib/agent-tools/terminal-stream-proxy.ts.
 *
 * The frontend never calls ingest directly.
 */

import { NextRequest } from 'next/server'
import { proxyTerminalStream } from '@/lib/agent-tools/terminal-stream-proxy'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ tool: string; sessionId: string }> },
) {
  const { tool, sessionId } = await params
  return proxyTerminalStream(request, tool, sessionId, 'terminal')
}
