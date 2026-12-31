/**
 * BFF API Proxy: POST /api/agent-tools/[tool]/sessions/[sessionId]/delete
 *
 * Deletes a session from the whole system: ingest ends its claude in
 * agenthive tmux first, then deletes its files in the profile and its rows.
 * Answers DeleteSessionResponse, or ingest's error text.
 *
 * Only for requests from the dashboard's own page on a loopback host; adds
 * the control token for ingest. The frontend never calls ingest directly.
 */

import type { NextRequest } from 'next/server'
import { deleteSession } from '@/lib/agent-tools/agent-control-proxy'

export async function POST(request: NextRequest, { params }: { params: Promise<{ tool: string; sessionId: string }> }) {
  const { tool, sessionId } = await params
  return deleteSession(request, tool, sessionId)
}
