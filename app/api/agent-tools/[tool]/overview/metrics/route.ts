/**
 * BFF API Proxy — GET /api/agent-tools/[tool]/overview/metrics
 *
 * Proxies the attention metrics (Metrics tab) to the ingest service.
 * Injects the source filter from the [tool] URL segment.
 *
 * BFF proxy — frontend never calls ingest directly.
 */

import { overviewRoute } from '@/lib/agent-tools/bff-route'

export const GET = overviewRoute('metrics')
