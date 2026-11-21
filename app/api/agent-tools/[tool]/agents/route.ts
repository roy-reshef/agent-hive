/**
 * BFF API Proxy: /api/agent-tools/[tool]/agents
 *
 *   GET   { available }: can the dashboard start a claude (terminal control is on)
 *   POST  NewAgentRequest: start a new claude in the agenthive tmux server;
 *         answers { name } (its tmux session name), or ingest's error text
 *
 * Only for requests from the dashboard's own page on a loopback host; adds
 * the control token for ingest. The frontend never calls ingest directly.
 */

import type { NextRequest } from 'next/server'
import { newAgentsAvailable, startNewAgent } from '@/lib/agent-tools/agent-control-proxy'

export async function GET(request: NextRequest, { params }: { params: Promise<{ tool: string }> }) {
  const { tool } = await params
  return newAgentsAvailable(request, tool)
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ tool: string }> }) {
  const { tool } = await params
  return startNewAgent(request, tool)
}
