/**
 * BFF API Proxy: GET /api/agent-tools/[tool]/automation/settings/[profile]
 *
 * The automation settings of one profile (AutomationSettings), for
 * Settings > Automation. See lib/automation/bff.ts for the checks.
 *
 * The frontend never calls ingest directly.
 */

import { toolRoute } from '@/lib/agent-tools/bff-route'
import { forwardAutomationSettings } from '@/lib/automation/bff'

export const GET = toolRoute<{ tool: string; profile: string }>(async (request, _source, { profile }) =>
  forwardAutomationSettings(request, profile))
