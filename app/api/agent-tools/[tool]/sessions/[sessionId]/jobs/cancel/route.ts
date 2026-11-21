/**
 * BFF API Proxy: POST /api/agent-tools/[tool]/sessions/[sessionId]/jobs/cancel
 *
 * Asks the session's claude to stop one job: ingest types the stop request
 * into its tmux pane. The body is CancelJobRequest; the answer is
 * CancelJobResponse, or ingest's reason why nothing was typed.
 *
 * Only for requests from the dashboard's own page on a loopback host; adds
 * the control token for ingest. The frontend never calls ingest directly.
 */

import type { NextRequest } from 'next/server'
import { cancelJob } from '@/lib/agent-tools/agent-control-proxy'

export async function POST(request: NextRequest, { params }: { params: Promise<{ tool: string; sessionId: string }> }) {
  const { tool, sessionId } = await params
  return cancelJob(request, tool, sessionId)
}
