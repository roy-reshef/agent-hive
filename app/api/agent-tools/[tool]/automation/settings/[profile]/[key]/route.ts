/**
 * BFF API Proxy: PUT and DELETE /api/agent-tools/[tool]/automation/settings/[profile]/[key]
 *
 * PUT sets one value (AutomationSettingUpdate -> AutomationSetting). DELETE
 * sets it back to its default. See lib/automation/bff.ts for the checks.
 *
 * The frontend never calls ingest directly.
 */

import { toolRoute } from '@/lib/agent-tools/bff-route'
import { forwardAutomationSettings } from '@/lib/automation/bff'

type Params = { tool: string; profile: string; key: string }

export const PUT = toolRoute<Params>(async (request, _source, { profile, key }) => forwardAutomationSettings(request, profile, key))

export const DELETE = toolRoute<Params>(async (request, _source, { profile, key }) => forwardAutomationSettings(request, profile, key))
