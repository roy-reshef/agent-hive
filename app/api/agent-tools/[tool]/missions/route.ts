/**
 * BFF API Proxy: GET /api/agent-tools/[tool]/missions
 *
 * The missions (the sessions you named), with the facts of each, for the
 * Missions page. Every profile: each mission names its own.
 *
 * The frontend never calls ingest directly.
 */

import { proxyIngestJson, sourceScopedQuery, toolRoute } from '@/lib/agent-tools/bff-route'

// Sends source=<tool> too, so the answer stays scoped when a second provider exists.
export const GET = toolRoute(async (_request, source) => proxyIngestJson(`/api/v1/missions?${sourceScopedQuery(source)}`))
