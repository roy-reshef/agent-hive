'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, AlertTriangle } from 'lucide-react'
import { useIngestHealthStore } from '@/stores/ingest-health-store'

const POLL_INTERVAL_MS = 1000
const TIMEOUT_MS = 30000
const HEALTH_FETCH_TIMEOUT_MS = 5000
const HEALTH_ENDPOINT = '/api/ingest/health'
const INITIAL_CHECK_GRACE_MS = 700

export function IngestHealthOverlay() {
  const status = useIngestHealthStore((s) => s.status)
  const hasConnectedOnce = useIngestHealthStore((s) => s.hasConnectedOnce)
  const retry = useIngestHealthStore((s) => s.retry)
  const setConnected = useIngestHealthStore((s) => s.setConnected)
  const setTimeout_ = useIngestHealthStore((s) => s.setTimeout)
  const hydrateConnectedOnce = useIngestHealthStore((s) => s.hydrateConnectedOnce)

  const startedAtRef = useRef<number>(0)
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const statusRef = useRef(status)
  const [showInitialCheck, setShowInitialCheck] = useState(false)

  useEffect(() => {
    statusRef.current = status
  }, [status])

  const stopPolling = useCallback(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current)
      intervalRef.current = null
    }
  }, [])

  const checkHealth = useCallback(async () => {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), HEALTH_FETCH_TIMEOUT_MS)

    try {
      const res = await fetch(HEALTH_ENDPOINT, { signal: controller.signal })
      clearTimeout(timeoutId)
      if (res.ok) {
        const data = await res.json() as { status?: string; ready?: boolean }
        if (data.status === 'ok' && data.ready !== false) {
          setConnected()
          return
        }
      }
    } catch {
      clearTimeout(timeoutId)
    }

    if (statusRef.current === 'connected') {
      startedAtRef.current = Date.now()
      retry()
      return
    }

    const elapsed = Date.now() - startedAtRef.current
    if (elapsed >= TIMEOUT_MS) {
      setTimeout_()
      stopPolling()
    }
  }, [setConnected, setTimeout_, retry, stopPolling])

  const startPolling = useCallback(() => {
    startedAtRef.current = Date.now()
    stopPolling()
    intervalRef.current = setInterval(checkHealth, POLL_INTERVAL_MS)
    checkHealth()
  }, [checkHealth, stopPolling])

  useEffect(() => {
    if (status === 'checking') {
      startPolling()
    }
    return () => stopPolling()
  }, [status, startPolling, stopPolling])

  useEffect(() => {
    hydrateConnectedOnce()
    retry()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (status !== 'checking' || hasConnectedOnce) return

    const timer = setTimeout(() => setShowInitialCheck(true), INITIAL_CHECK_GRACE_MS)
    return () => clearTimeout(timer)
  }, [status, hasConnectedOnce])

  if (status === 'connected') return null

  if (status === 'checking' && !hasConnectedOnce && !showInitialCheck) return null

  // During initial checks and reconnects, avoid blocking the dashboard.
  if (status !== 'timeout') {
    return (
      <div
        className="ingest-overlay-bar"
        aria-live="polite"
      >
        <Loader2 className="ingest-overlay-bar-spinner" aria-hidden="true" />
        <span>{hasConnectedOnce ? 'Reconnecting to data service...' : 'Connecting to data service...'}</span>
      </div>
    )
  }

  const isTimeout = status === 'timeout'

  return (
    <div
      className="ingest-overlay"
      aria-live="polite"
    >
      <div className="card ingest-overlay-card">
        {isTimeout ? (
          <AlertTriangle className="ingest-overlay-icon is-error" aria-hidden="true" />
        ) : (
          <Loader2 className="ingest-overlay-icon is-loading" aria-hidden="true" />
        )}
        <p className="ingest-overlay-title">
          {isTimeout ? 'Unable to connect to data service' : 'Connecting to data service...'}
        </p>
        {isTimeout && (
          <button
            onClick={retry}
            className="btn"
          >
            Retry
          </button>
        )}
      </div>
    </div>
  )
}
