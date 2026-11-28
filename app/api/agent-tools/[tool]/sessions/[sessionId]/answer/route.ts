/**
 * BFF API Proxy: POST /api/agent-tools/[tool]/sessions/[sessionId]/answer
 *
 * Answers the permission prompt or question on the session's pane: ingest
 * types the option key, and your own text, when the pane still shows the
 * dialog the page showed. The body is AnswerDialogRequest; the answer is
 * AnswerDialogResponse, or ingest's reason why nothing was typed.
 *
 * Only for requests from the dashboard's own page on a loopback host; adds
 * the control token for ingest. The frontend never calls ingest directly.
 */

import type { NextRequest } from 'next/server'
import { answerDialog } from '@/lib/agent-tools/agent-control-proxy'

export async function POST(request: NextRequest, { params }: { params: Promise<{ tool: string; sessionId: string }> }) {
  const { tool, sessionId } = await params
  return answerDialog(request, tool, sessionId)
}
