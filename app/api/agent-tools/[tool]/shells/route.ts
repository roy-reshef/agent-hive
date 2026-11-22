/**
 * BFF API Proxy: /api/agent-tools/[tool]/shells
 *
 *   GET   ShellList: the shells from the "+" dialog that still run, for the left bar
 *   POST  NewAgentRequest: start a plain shell in the agenthive tmux server;
 *         answers { name } (its tmux session name), or ingest's error text
 *
 * Only for requests from the dashboard's own page on a loopback host; adds
 * the control token for ingest. The frontend never calls ingest directly.
 */

import type { NextRequest } from 'next/server'
import { listShells, startNewShell } from '@/lib/agent-tools/agent-control-proxy'

export async function GET(request: NextRequest, { params }: { params: Promise<{ tool: string }> }) {
  const { tool } = await params
  return listShells(request, tool)
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ tool: string }> }) {
  const { tool } = await params
  return startNewShell(request, tool)
}
