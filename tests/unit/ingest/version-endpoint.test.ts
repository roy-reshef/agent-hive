/**
 * Tests that the ingest service reports the app version from package.json.
 * WHY: a hard-coded version string drifts from the real release.
 */

import { describe, expect, it } from 'vitest'
import { app } from '@/ingest/index'
import packageJson from '../../../package.json'

describe('ingest version reporting', () => {
  it('GET /health returns the package.json version', async () => {
    const res = await app.request('/health')
    const body = await res.json() as { version: string }

    expect(body.version).toBe(packageJson.version)
  })
})
