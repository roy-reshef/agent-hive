/**
 * BFF API Proxy: GET and POST /api/agent-tools/[tool]/reminders
 *
 * GET lists all reminders (ReminderList); POST adds one (ReminderInput ->
 * Reminder). Reminders do not belong to a provider; the [tool] segment is
 * only checked. See lib/reminders/bff.ts for the checks.
 *
 * The frontend never calls ingest directly.
 */

import { toolRoute } from '@/lib/agent-tools/bff-route'
import { forwardReminderRequest } from '@/lib/reminders/bff'

export const GET = toolRoute(async (request) => forwardReminderRequest(request, ''))

export const POST = toolRoute(async (request) => forwardReminderRequest(request, ''))
