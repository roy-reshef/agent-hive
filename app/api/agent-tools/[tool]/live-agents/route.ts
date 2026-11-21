/**
 * BFF API Proxy: GET /api/agent-tools/[tool]/live-agents
 *
 * The live sessions with what each does now, for the Hive page and the
 * "needs you" dot in the nav. Forwards ?profile=.
 *
 * The frontend never calls ingest directly.
 */

import { proxyIngestJson, sourceScopedQuery, toolRoute } from '@/lib/agent-tools/bff-route'

// Sends source=<tool> too, so the answer stays scoped when a second provider exists.
export const GET = toolRoute(async (request, source) => {
  const profile = request.nextUrl.searchParams.get('profile')
  return proxyIngestJson(`/api/v1/live-agents?${sourceScopedQuery(source, profile ? { profile } : undefined)}`)
})
