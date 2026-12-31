/**
 * BFF API Proxy: POST /api/agent-tools/[tool]/factory/items/[id]/rules/[ruleId]
 *
 * Approve or reject a rule that the lessons of a work item propose
 * (DecideRuleRequest -> DecideRuleResponse). An approved rule goes into the
 * Learned rules of its agent, and so into the prompts of later items.
 *
 * Only for requests from the dashboard's own page on a loopback host; adds
 * the control token for ingest. The frontend never calls ingest directly.
 */

import type { NextRequest } from 'next/server'
import { decideFactoryRule } from '@/lib/agent-tools/agent-control-proxy'

export async function POST(request: NextRequest, { params }: { params: Promise<{ tool: string; id: string; ruleId: string }> }) {
  const { tool, id, ruleId } = await params
  return decideFactoryRule(request, tool, id, ruleId)
}
