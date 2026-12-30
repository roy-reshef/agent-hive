/**
 * BFF API Proxy: POST /api/agent-tools/[tool]/factory/items/[id]/approve-plan
 *
 * Approve the plan of a work item, so the gate lets its coder start, and tell
 * its loop agent to go on (ApprovePlanResponse).
 *
 * Only for requests from the dashboard's own page on a loopback host; adds
 * the control token for ingest. The frontend never calls ingest directly.
 */

import type { NextRequest } from 'next/server'
import { approveFactoryPlan } from '@/lib/agent-tools/agent-control-proxy'

export async function POST(request: NextRequest, { params }: { params: Promise<{ tool: string; id: string }> }) {
  const { tool, id } = await params
  return approveFactoryPlan(request, tool, id)
}
