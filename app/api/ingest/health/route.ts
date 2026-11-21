import { NextResponse } from 'next/server'
import { fetchIngest } from '@/lib/agent-tools/server-adapter'
import type { IngestHealthResponse } from '@/types/api'

export async function GET() {
  try {
    const result = await fetchIngest<IngestHealthResponse>('/health')
    return NextResponse.json(result)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Ingest service unreachable'
    return NextResponse.json({ status: 'error', error: message }, { status: 502 })
  }
}
