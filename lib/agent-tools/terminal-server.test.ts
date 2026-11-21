/**
 * Tests for the BFF terminal control checks.
 *
 * WHY: these checks are what stops another web page from typing into an agent.
 */

import { describe, expect, it } from 'vitest'
import { controlHeaders, hostnameOf, isTrustedControlRequest } from './terminal-server'

const headers = (h: Record<string, string>) => new Headers(h)

/** A test env. The cast: Next's types make NODE_ENV a required key. */
const env = (vars: Record<string, string>) => vars as NodeJS.ProcessEnv

describe('hostnameOf', () => {
  it('strips the port, also from IPv6', () => {
    expect(hostnameOf('127.0.0.1:3030')).toBe('127.0.0.1')
    expect(hostnameOf('[::1]:3030')).toBe('[::1]')
    expect(hostnameOf('LOCALHOST')).toBe('localhost')
    expect(hostnameOf(null)).toBeNull()
  })
})

describe('isTrustedControlRequest', () => {
  it('accepts a same-origin GET (EventSource sends no Origin)', () => {
    expect(isTrustedControlRequest(headers({ host: '127.0.0.1:3030', 'sec-fetch-site': 'same-origin' }), 'GET')).toBe(true)
  })
  it('accepts a same-origin POST', () => {
    expect(isTrustedControlRequest(headers({ host: 'localhost:3029', origin: 'http://localhost:3029' }), 'POST')).toBe(true)
  })
  it('refuses another site', () => {
    expect(isTrustedControlRequest(headers({ host: '127.0.0.1:3030', origin: 'https://evil.example' }), 'POST')).toBe(false)
    expect(isTrustedControlRequest(headers({ host: '127.0.0.1:3030', 'sec-fetch-site': 'cross-site' }), 'GET')).toBe(false)
  })
  it('refuses DNS rebinding: a non-loopback Host', () => {
    expect(isTrustedControlRequest(headers({ host: 'evil.example:3030', origin: 'http://evil.example:3030' }), 'POST')).toBe(false)
  })
  it('refuses a POST without Origin and a port mismatch', () => {
    expect(isTrustedControlRequest(headers({ host: '127.0.0.1:3030' }), 'POST')).toBe(false)
    expect(isTrustedControlRequest(headers({ host: '127.0.0.1:3030', origin: 'http://127.0.0.1:8080' }), 'POST')).toBe(false)
  })
})

describe('controlHeaders', () => {
  it('adds the token when set, nothing otherwise', () => {
    expect(controlHeaders(env({ AGENTHIVE_CONTROL_TOKEN: 'abc' }))).toEqual({ 'x-agenthive-token': 'abc' })
    expect(controlHeaders(env({}))).toEqual({})
  })
})
