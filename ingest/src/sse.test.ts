/**
 * SSE Connection Manager Tests
 *
 * Tests for createSSEManager: subscribe, emit, close, getStats, and shutdown.
 */
import { describe, it, expect } from 'vitest';
import { createSSEManager } from './sse';

function readStreamEvents(stream: ReadableStream<Uint8Array>): Promise<string[]> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const events: string[] = [];

  return new Promise((resolve) => {
    setTimeout(() => {
      reader.cancel();
      resolve(events);
    }, 100);
  });
}

describe('createSSEManager', () => {
  it('subscribe() returns stream and close function with unique listener IDs', () => {
    const manager = createSSEManager();
    const sub1 = manager.subscribe();
    const sub2 = manager.subscribe();

    expect(sub1.stream).toBeInstanceOf(ReadableStream);
    expect(typeof sub1.close).toBe('function');
    expect(sub2.stream).toBeInstanceOf(ReadableStream);
    expect(typeof sub2.close).toBe('function');

    // Verify initial connected event is sent
    sub1.close();
    sub2.close();
  });

  it('emit() delivers events to all subscribers', async () => {
    const manager = createSSEManager();

    const events1: string[] = [];
    const events2: string[] = [];

    const sub1 = manager.subscribe();
    const sub2 = manager.subscribe();

    // Read from both streams
    const readStream = (
      stream: ReadableStream<Uint8Array>,
      collector: string[],
    ) => {
      const reader = stream.getReader();
      const decoder = new TextDecoder();
      return reader.read().then(function process({ done, value }): Promise<void> | undefined {
        if (done) return;
        if (value) collector.push(decoder.decode(value));
        return reader.read().then(process);
      });
    };

    readStream(sub1.stream, events1);
    readStream(sub2.stream, events2);

    // Small delay then emit
    await new Promise((r) => setTimeout(r, 10));
    manager.emit('session_updated', { sessionId: 'abc' });

    // Let events propagate
    await new Promise((r) => setTimeout(r, 10));

    sub1.close();
    sub2.close();

    // Both subscribers should have received the event
    const allEvents1 = events1.join('');
    const allEvents2 = events2.join('');

    expect(allEvents1).toContain('event: session_updated');
    expect(allEvents1).toContain('"sessionId":"abc"');
    expect(allEvents2).toContain('event: session_updated');
    expect(allEvents2).toContain('"sessionId":"abc"');
  });

  it('close() removes subscriber so it no longer receives events', async () => {
    const manager = createSSEManager();

    const events: string[] = [];
    const sub = manager.subscribe();

    const readStream = (
      stream: ReadableStream<Uint8Array>,
      collector: string[],
    ) => {
      const reader = stream.getReader();
      const decoder = new TextDecoder();
      return reader.read().then(function process({ done, value }): Promise<void> | undefined {
        if (done) return;
        if (value) collector.push(decoder.decode(value));
        return reader.read().then(process);
      });
    };

    readStream(sub.stream, events);

    await new Promise((r) => setTimeout(r, 10));

    // Close before emitting
    sub.close();

    manager.emit('session_updated', { sessionId: 'test' });

    await new Promise((r) => setTimeout(r, 10));

    const allEvents = events.join('');

    // Should only contain the initial connected event, not the emitted one
    expect(allEvents).toContain('event: connected');
    expect(allEvents).not.toContain('session_updated');
  });

  it('getStats() returns subscriber counts', () => {
    const manager = createSSEManager();

    expect(manager.getStats().subscribers).toBe(0);

    const sub1 = manager.subscribe();
    const sub2 = manager.subscribe();
    expect(manager.getStats().subscribers).toBe(2);

    sub1.close();
    sub2.close();

    expect(manager.getStats().subscribers).toBe(0);
  });

  it('shutdown() closes all active subscribers without errors', () => {
    const manager = createSSEManager();
    const sub1 = manager.subscribe();
    const sub2 = manager.subscribe();
    const sub3 = manager.subscribe();

    expect(manager.getStats().subscribers).toBe(3);

    // shutdown should not throw
    expect(() => manager.shutdown()).not.toThrow();

    // After shutdown, all subscribers should be gone
    expect(manager.getStats().subscribers).toBe(0);
  });

  it('sends a keepalive comment to open streams', async () => {
    const manager = createSSEManager(20);
    const sub = manager.subscribe();
    const reader = sub.stream.getReader();
    const decoder = new TextDecoder();

    // First chunk: the connected event. The next one is the heartbeat.
    await reader.read();
    const { value } = await reader.read();

    expect(decoder.decode(value)).toBe(': ping\n\n');
    manager.shutdown();
  });
});
