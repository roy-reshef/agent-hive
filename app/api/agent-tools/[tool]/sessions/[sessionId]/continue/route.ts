/**
 * BFF API Proxy: /api/agent-tools/[tool]/sessions/[sessionId]/continue
 *
 *   GET   ContinueOptions: for a session without a claude in agenthive tmux,
 *         the folder of a new claude and whether it can resume
 *   POST  ContinueRequest: resume the session, or start a new claude in its
 *         folder with its profile; answers { name } (the tmux session name)
 *
 * Only for requests from the dashboard's own page on a loopback host; adds
 * the control token for ingest. The frontend never calls ingest directly.
 */

import type { NextRequest } from 'next/server'
import { continueOptions, continueSession } from '@/lib/agent-tools/agent-control-proxy'

export async function GET(request: NextRequest, { params }: { params: Promise<{ tool: string; sessionId: string }> }) {
  const { tool, sessionId } = await params
  return continueOptions(request, tool, sessionId)
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ tool: string; sessionId: string }> }) {
  const { tool, sessionId } = await params
  return continueSession(request, tool, sessionId)
}
