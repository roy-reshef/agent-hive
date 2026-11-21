/**
 * SSE Routes & Sync Integration Tests
 *
 * Tests for eventsRoutes (the global SSE endpoint) and sync pipeline SSE
 * emission.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { Hono } from 'hono';
import { eventsRoutes } from './events';
import { sseManager } from '../../src/sse';

describe('GET /api/v1/events - Global SSE endpoint', () => {
  let app: Hono;

  beforeAll(() => {
    app = new Hono();
    app.route('/', eventsRoutes);
  });

  it('returns text/event-stream content type', async () => {
    const res = await app.request('/api/v1/events');
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/event-stream');
    expect(res.headers.get('Cache-Control')).toBe('no-cache');
    expect(res.headers.get('Connection')).toBe('keep-alive');
    expect(res.headers.get('X-Accel-Buffering')).toBe('no');
  });

  it('returns a readable stream with connected event', async () => {
    const res = await app.request('/api/v1/events');
    expect(res.body).toBeInstanceOf(ReadableStream);

    // Read the initial connected event
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    const { value } = await reader.read();
    reader.cancel();

    const text = decoder.decode(value);
    expect(text).toContain('event: connected');
    expect(text).toContain('data: {}');
  });

  it('creates a new subscriber in the SSE manager', () => {
    const statsBefore = sseManager.getStats();
    const { close } = sseManager.subscribe();
    const statsAfter = sseManager.getStats();
    expect(statsAfter.subscribers).toBe(statsBefore.subscribers + 1);

    close();
    const statsClean = sseManager.getStats();
    expect(statsClean.subscribers).toBe(statsBefore.subscribers);
  });
});

describe('SSE Manager emits events to subscribers', () => {
  it('emit() sends session_created to global subscribers', async () => {
    const events: string[] = [];
    const { stream, close } = sseManager.subscribe();

    const reader = stream.getReader();
    const decoder = new TextDecoder();
    reader.read().then(function process({ done, value }: ReadableStreamReadResult<Uint8Array>): Promise<void> | void {
      if (done) return;
      if (value) events.push(decoder.decode(value));
      return reader.read().then(process);
    });

    // Let initial connected event arrive
    await new Promise((r) => setTimeout(r, 20));

    sseManager.emit('session_created', { sessionId: 'test-id', source: 'claude-code' });
    await new Promise((r) => setTimeout(r, 20));

    close();
    reader.cancel();

    const allText = events.join('');
    expect(allText).toContain('event: session_created');
    expect(allText).toContain('"sessionId":"test-id"');
    expect(allText).toContain('"source":"claude-code"');
  });
});

describe('Sync pipeline SSE emission', () => {
  it('sseManager.emit(sync_complete) delivers to global subscribers', async () => {
    const events: string[] = [];
    const { stream, close } = sseManager.subscribe();

    const reader = stream.getReader();
    const decoder = new TextDecoder();
    reader.read().then(function process({ done, value }: ReadableStreamReadResult<Uint8Array>): Promise<void> | void {
      if (done) return;
      if (value) events.push(decoder.decode(value));
      return reader.read().then(process);
    });

    await new Promise((r) => setTimeout(r, 20));

    // Simulate what sync pipeline does after sync completes
    sseManager.emit('sync_complete', {
      source: 'claude-code',
      sessionsInserted: 3,
      sessionsUpdated: 1,
      errors: 0,
    });
    await new Promise((r) => setTimeout(r, 20));

    close();
    reader.cancel();

    const allText = events.join('');
    expect(allText).toContain('event: sync_complete');
    expect(allText).toContain('"source":"claude-code"');
    expect(allText).toContain('"sessionsInserted":3');
  });

  it('sseManager.emit(session_updated) delivers session update events', async () => {
    const events: string[] = [];
    const { stream, close } = sseManager.subscribe();

    const reader = stream.getReader();
    const decoder = new TextDecoder();
    reader.read().then(function process({ done, value }: ReadableStreamReadResult<Uint8Array>): Promise<void> | void {
      if (done) return;
      if (value) events.push(decoder.decode(value));
      return reader.read().then(process);
    });

    await new Promise((r) => setTimeout(r, 20));

    sseManager.emit('session_updated', { sessionId: 'update-test', source: 'claude-code' });
    await new Promise((r) => setTimeout(r, 20));

    close();
    reader.cancel();

    const allText = events.join('');
    expect(allText).toContain('event: session_updated');
    expect(allText).toContain('"sessionId":"update-test"');
  });
});
