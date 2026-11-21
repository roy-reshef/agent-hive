/**
 * BFF API Proxy: POST /api/agent-tools/[tool]/sessions/[sessionId]/end
 *
 * Ends the session's claude (/exit, then a kill after the grace time) and
 * its shell. Answers EndSessionResponse, or ingest's error text.
 *
 * Only for requests from the dashboard's own page on a loopback host; adds
 * the control token for ingest. The frontend never calls ingest directly.
 */

import type { NextRequest } from 'next/server'
import { endSession } from '@/lib/agent-tools/agent-control-proxy'

export async function POST(request: NextRequest, { params }: { params: Promise<{ tool: string; sessionId: string }> }) {
  const { tool, sessionId } = await params
  return endSession(request, tool, sessionId)
}
