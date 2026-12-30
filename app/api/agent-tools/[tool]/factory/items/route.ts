/**
 * BFF API Proxy: POST /api/agent-tools/[tool]/factory/items
 *
 * Start a work item of the software factory (StartFactoryItemRequest): its
 * worktree, and its loop agent in the agenthive tmux server. Answers
 * { name, id } (the tmux session name and the item id), or ingest's error text.
 *
 * Only for requests from the dashboard's own page on a loopback host; adds
 * the control token for ingest. The frontend never calls ingest directly.
 */

import type { NextRequest } from 'next/server'
import { startFactoryItem } from '@/lib/agent-tools/agent-control-proxy'

export async function POST(request: NextRequest, { params }: { params: Promise<{ tool: string }> }) {
  const { tool } = await params
  return startFactoryItem(request, tool)
}
