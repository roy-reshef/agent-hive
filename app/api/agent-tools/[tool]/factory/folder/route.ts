/**
 * BFF API Proxy: GET /api/agent-tools/[tool]/factory/folder?path=
 *
 * What a folder is for a work item of the software factory (FactoryFolder):
 * in a repository, above repositories, or neither. The New work item dialog
 * asks it for the folder that you pick.
 *
 * Only for requests from the dashboard's own page on a loopback host; adds
 * the control token for ingest. The frontend never calls ingest directly.
 */

import type { NextRequest } from 'next/server'
import { factoryFolder } from '@/lib/agent-tools/agent-control-proxy'

export async function GET(request: NextRequest, { params }: { params: Promise<{ tool: string }> }) {
  const { tool } = await params
  return factoryFolder(request, tool)
}
