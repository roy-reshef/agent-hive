/**
 * BFF API Proxy: GET /api/agent-tools/[tool]/overview/hourly-tokens
 *
 * Proxies today's per-hour token usage (the Today chart) to the ingest
 * service. Injects the source filter from the [tool] URL segment and
 * forwards the other query params (such as profile).
 *
 * The frontend never calls ingest directly.
 */

import { overviewRoute } from '@/lib/agent-tools/bff-route'

export const GET = overviewRoute('hourly-tokens')
