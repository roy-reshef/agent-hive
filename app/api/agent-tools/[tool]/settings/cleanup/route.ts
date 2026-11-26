/**
 * BFF API Proxy: GET /api/agent-tools/[tool]/settings/cleanup
 *
 * The cleanupPeriodDays of each profile (CleanupSettings), for the Session
 * cleanup section of the settings page.
 *
 * WHY isTrustedControlRequest: the answer names the settings files of your
 * profiles; only the dashboard's own page on a loopback host may read it.
 *
 * The frontend never calls ingest directly.
 */

import { NextResponse } from 'next/server'
import { toolRoute } from '@/lib/agent-tools/bff-route'
import { fetchIngest } from '@/lib/agent-tools/server-adapter'
import { isTrustedControlRequest } from '@/lib/agent-tools/terminal-server'
import type { CleanupSettings } from '@/types/cleanup'

export const GET = toolRoute<{ tool: string }>(async (request) => {
  if (!isTrustedControlRequest(request.headers, request.method)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }
  return NextResponse.json(await fetchIngest<CleanupSettings>('/api/v1/settings/cleanup', { cache: 'no-store' }))
})
