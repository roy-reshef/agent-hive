/**
 * BFF side of the reminder routes (app/api/agent-tools/[tool]/reminders/...).
 *
 * WHAT: one step for the four reminder requests: only the dashboard's own
 * page passes, then the request goes to ingest, and ingest's answer (also an
 * error, such as "Invalid reminder") passes on with its status.
 * WHY isTrustedControlRequest, also for GET: a reminder holds your own text,
 * so only the dashboard's own page on a loopback host may read or change it,
 * as for the notes.
 *
 * Server-only. The frontend never calls ingest directly.
 */

import { NextResponse } from 'next/server'
import { jsonError } from '@/lib/agent-tools/bff-route'
import { IngestHttpError, requestIngest } from '@/lib/agent-tools/server-adapter'
import { isTrustedControlRequest } from '@/lib/agent-tools/terminal-server'

/**
 * Pass one reminder request on to ingest.
 *
 * @param request - The browser request; its method and JSON body pass on
 * @param path    - Below /api/v1/reminders: '' or '/<id>'
 * @throws What requestIngest throws, other than an ingest error status; toolRoute maps it
 */
export async function forwardReminderRequest(request: Request, path: string): Promise<Response> {
  if (!isTrustedControlRequest(request.headers, request.method)) return jsonError('Forbidden', 403)
  const method = request.method.toUpperCase()
  const body = method === 'POST' || method === 'PATCH' ? await request.json().catch(() => null) : undefined
  try {
    const { status, data } = await requestIngest<unknown>(`/api/v1/reminders${path}`, { method, body, cache: 'no-store' })
    return NextResponse.json(data, { status })
  } catch (err) {
    if (err instanceof IngestHttpError) return jsonError(err.upstreamError ?? 'Request failed', err.status)
    throw err
  }
}
