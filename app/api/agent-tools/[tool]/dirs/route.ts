/**
 * BFF API Proxy: /api/agent-tools/[tool]/dirs
 *
 *   GET   ?path=<folder>: DirListing, the subfolders of a folder, for the New
 *         agent dialog's folder browser; or ingest's error text with its status
 *   POST  CreateDirRequest: create one folder; answers CreateDirResponse, or
 *         ingest's error text with its status
 *
 * Only for requests from the dashboard's own page on a loopback host; adds
 * the control token for ingest. The frontend never calls ingest directly.
 */

import type { NextRequest } from 'next/server'
import { createAgentDir, listAgentDirs } from '@/lib/agent-tools/agent-control-proxy'

export async function GET(request: NextRequest, { params }: { params: Promise<{ tool: string }> }) {
  const { tool } = await params
  return listAgentDirs(request, tool)
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ tool: string }> }) {
  const { tool } = await params
  return createAgentDir(request, tool)
}
