/**
 * BFF side of the automation settings routes
 * (app/api/agent-tools/[tool]/automation/settings/...).
 *
 * WHAT: only the dashboard's own page passes; a change gets the control
 * token; ingest's answer (also an error, such as "Enter a number from 1 to
 * 10") passes on with its status.
 * WHY isTrustedControlRequest, also for GET: the answer holds your prompts.
 * WHY the control token on a change: the values steer agents that run with
 * no one watching, so ingest takes a change only with the token.
 *
 * Server-only. The frontend never calls ingest directly.
 */

import { NextResponse } from 'next/server'
import { jsonError } from '@/lib/agent-tools/bff-route'
import { IngestHttpError, requestIngest } from '@/lib/agent-tools/server-adapter'
import { controlHeaders, isTrustedControlRequest } from '@/lib/agent-tools/terminal-server'

/** A setting key, such as "enabled" or "plan.prompt": only these may go into the ingest path. */
export const AUTOMATION_KEY_REGEX = /^[A-Za-z]+(\.[A-Za-z]+)?$/

/**
 * Pass one automation settings request on to ingest.
 *
 * @param request - The browser request: GET, PUT with { value }, or DELETE
 * @param profile - The profile name from the URL
 * @param key     - The setting key from the URL; absent for GET
 * @throws What requestIngest throws, other than an ingest error status; toolRoute maps it
 */
export async function forwardAutomationSettings(request: Request, profile: string, key?: string): Promise<Response> {
  if (!isTrustedControlRequest(request.headers, request.method)) return jsonError('Forbidden', 403)
  if (key !== undefined && !AUTOMATION_KEY_REGEX.test(key)) return jsonError('Invalid setting key', 400)
  const method = request.method.toUpperCase()
  const body = method === 'PUT' ? { value: ((await request.json().catch(() => null)) as { value?: unknown } | null)?.value } : undefined
  const path = `/api/v1/automation/settings/${encodeURIComponent(profile)}${key ? `/${key}` : ''}`
  try {
    const { status, data } = await requestIngest<unknown>(path, {
      method,
      body,
      cache: 'no-store',
      headers: method === 'GET' ? {} : controlHeaders(),
    })
    return NextResponse.json(data, { status })
  } catch (err) {
    if (err instanceof IngestHttpError) return jsonError(err.upstreamError ?? 'Request failed', err.status)
    throw err
  }
}
