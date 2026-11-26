/**
 * BFF API Proxy: PUT /api/agent-tools/[tool]/settings/cleanup/[profile]
 *
 * Set or remove cleanupPeriodDays in the settings.json of one profile
 * (CleanupUpdate -> ProfileCleanup). Ingest's reason (for example "The
 * settings file is not valid JSON") passes on with its status, so the page
 * can show it.
 *
 * WHY isTrustedControlRequest: the write changes a file that every claude of
 * the profile reads; only the dashboard's own page on a loopback host may.
 *
 * The frontend never calls ingest directly.
 */

import { NextResponse } from 'next/server'
import { jsonError, toolRoute } from '@/lib/agent-tools/bff-route'
import { IngestHttpError, requestIngest } from '@/lib/agent-tools/server-adapter'
import { isTrustedControlRequest } from '@/lib/agent-tools/terminal-server'
import type { ProfileCleanup } from '@/types/cleanup'

export const PUT = toolRoute<{ tool: string; profile: string }>(async (request, _source, { profile }) => {
  if (!isTrustedControlRequest(request.headers, request.method)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  const body = (await request.json().catch(() => null)) as { days?: unknown } | null
  const days = body?.days
  if (days !== null && (typeof days !== 'number' || !Number.isInteger(days))) return jsonError('Invalid days', 400)
  try {
    const { status, data } = await requestIngest<ProfileCleanup>(`/api/v1/settings/cleanup/${encodeURIComponent(profile)}`, {
      method: 'PUT',
      body: { days },
      cache: 'no-store',
    })
    return NextResponse.json(data, { status })
  } catch (err) {
    if (err instanceof IngestHttpError) return jsonError(err.upstreamError ?? 'Request failed', err.status)
    throw err
  }
})
