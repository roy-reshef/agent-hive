/**
 * BFF API Proxy: POST /api/agent-tools/[tool]/shells/[name]/close
 *
 * Kill a shell from the "+" dialog, by its tmux session name
 * (CloseShellResponse). What runs in it stops too.
 *
 * Only for requests from the dashboard's own page on a loopback host; adds
 * the control token for ingest. The frontend never calls ingest directly.
 */

import type { NextRequest } from 'next/server'
import { closeShell } from '@/lib/agent-tools/agent-control-proxy'

export async function POST(request: NextRequest, { params }: { params: Promise<{ tool: string; name: string }> }) {
  const { tool, name } = await params
  return closeShell(request, tool, name)
}
