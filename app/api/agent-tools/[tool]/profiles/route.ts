/**
 * BFF API Proxy: GET /api/agent-tools/[tool]/profiles
 *
 * Lists the configured profile names (named sessions roots, such as
 * `personal` and `org`) for the header profile selector.
 *
 * The frontend never calls ingest directly.
 */

import { proxyIngestJson, sourceScopedQuery, toolRoute } from '@/lib/agent-tools/bff-route'

// Sends source=<tool> too, so the answer stays scoped when a second provider exists.
export const GET = toolRoute(async (_request, source) => proxyIngestJson(`/api/v1/profiles?${sourceScopedQuery(source)}`))
