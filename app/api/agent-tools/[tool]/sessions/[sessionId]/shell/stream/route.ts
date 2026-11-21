/**
 * BFF SSE Proxy: GET /api/agent-tools/[tool]/sessions/[sessionId]/shell/stream?cols=&rows=
 *
 * Opens the session's shell: ingest starts it in tmux on first use, in the
 * session's directory, then attaches a new tmux client. Same events as the
 * terminal stream (ready, output, exit). Closing the EventSource closes the
 * tmux client; the shell keeps running.
 *
 * Only for requests from the dashboard's own page on a loopback host; adds
 * the control token for ingest. See lib/agent-tools/terminal-stream-proxy.ts.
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
  return proxyTerminalStream(request, tool, sessionId, 'shell')
}
