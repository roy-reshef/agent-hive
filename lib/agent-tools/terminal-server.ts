/**
 * Server-side checks for terminal control requests in the BFF.
 *
 * WHAT: decide whether a browser request may use terminal control, and add
 * the control token to the request that the BFF sends to ingest.
 *
 * WHY: terminal control types into running agents, so a request from any
 * other web page must fail. A page on another site can send requests to
 * 127.0.0.1. Browsers mark those with Origin and Sec-Fetch-Site. A DNS
 * rebinding page (evil.example resolving to 127.0.0.1) shares our origin but
 * sends its own name in Host, so Host must be a loopback name too.
 */

import { CONTROL_TOKEN_HEADER } from '@/types/terminal'

/** Host names the dashboard accepts terminal requests on: loopback only. */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * The host name of a Host header value, without the port.
 *
 * @param host - Host header, such as "127.0.0.1:3030" or "[::1]:3030"
 */
export function hostnameOf(host: string | null): string | null {
  if (!host) return null
  const match = /^(\[[^\]]+\]|[^:]+)(?::\d+)?$/.exec(host.trim().toLowerCase())
  return match ? match[1] : null
}

/**
 * True when a browser request may use terminal control.
 *
 * Rules:
 * - Host is a loopback name (blocks DNS rebinding).
 * - Origin, when sent, is http://<Host> exactly (blocks other sites).
 * - A POST must send Origin: browsers always do, so a missing one is not a browser page of ours.
 * - Sec-Fetch-Site, when sent, is same-origin or none.
 *
 * @param headers - Request headers
 * @param method  - Request method
 */
export function isTrustedControlRequest(headers: Headers, method: string): boolean {
  const host = headers.get('host')
  const hostname = hostnameOf(host)
  if (!hostname || !LOOPBACK_HOSTS.has(hostname)) return false

  const origin = headers.get('origin')
  if (origin !== null && origin !== `http://${host}`) return false
  if (origin === null && method.toUpperCase() !== 'GET') return false

  const site = headers.get('sec-fetch-site')
  if (site !== null && site !== 'same-origin' && site !== 'none') return false
  return true
}

/**
 * The headers that carry the control token to ingest; empty when control is off.
 *
 * @param env - Process environment (tests pass their own)
 */
export function controlHeaders(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const token = env.AGENTHIVE_CONTROL_TOKEN?.trim()
  return token ? { [CONTROL_TOKEN_HEADER]: token } : {}
}
