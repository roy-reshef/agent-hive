/**
 * BFF API Proxy: GET /api/agent-tools/[tool]/plan-usage
 *
 * The 5-hour and weekly limit usage per profile, for the overview usage
 * panel. Forwards ?profile=. Tokens never leave ingest: the response holds
 * only percents, reset times and the source of the numbers.
 *
 * The frontend never calls ingest directly.
 */

import { proxyIngestJson, sourceScopedQuery, toolRoute } from '@/lib/agent-tools/bff-route'

// Sends source=<tool> too, so the answer stays scoped when a second provider exists.
export const GET = toolRoute(async (request, source) => {
  const params = request.nextUrl.searchParams
  const forward: Record<string, string> = {}
  const profile = params.get('profile')
  if (profile) forward.profile = profile
  // Only the opt-in live flag passes through; it lets ingest use the login token.
  if (params.get('live') === '1') forward.live = '1'
  return proxyIngestJson(
    `/api/v1/plan-usage?${sourceScopedQuery(source, forward)}`,
    { timeout: 15_000 },
  )
})
