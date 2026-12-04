/**
 * BFF API Proxy: PATCH and DELETE /api/agent-tools/[tool]/reminders/[id]
 *
 * PATCH changes one reminder (ReminderPatch -> Reminder): edit, postpone,
 * done and reopen. DELETE deletes it. See lib/reminders/bff.ts for the checks.
 *
 * WHY the id check here too: only digits may go into the ingest path.
 *
 * The frontend never calls ingest directly.
 */

import { jsonError, toolRoute } from '@/lib/agent-tools/bff-route'
import { forwardReminderRequest } from '@/lib/reminders/bff'

type Params = { tool: string; id: string }

/** Pass the request on, for an id of digits only. */
const forward = (request: Request, id: string) =>
  /^\d+$/.test(id) ? forwardReminderRequest(request, `/${id}`) : jsonError('Invalid reminder id', 400)

export const PATCH = toolRoute<Params>(async (request, _source, { id }) => forward(request, id))

export const DELETE = toolRoute<Params>(async (request, _source, { id }) => forward(request, id))
