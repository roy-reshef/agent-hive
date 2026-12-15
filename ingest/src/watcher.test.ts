/**
 * Watcher Service Tests
 *
 * Tests the chokidar-based file watcher with debounce, periodic resync,
 * temp file filtering, error handling, and lifecycle management.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';

// Module under test
import { createWatcher, WatcherConfig, WatcherStatus } from './watcher';

// ============================================================================
// Helpers
// ============================================================================

let tempDir: string;

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'watcher-test-'));
});

afterEach(async () => {
  try { await fs.rm(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
});

async function createFile(filePath: string, content = '{"type":"test"}\n') {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content);
}

function buildConfig(overrides?: Partial<WatcherConfig>): WatcherConfig {
  return {
    sourceDirs: new Map([['claude-code', [tempDir]]]),
    debounceMs: 100, // Short debounce for tests
    resyncIntervalMs: 60000, // Long interval to avoid firing during tests
    isSessionFile: (_source, filePath) => filePath.endsWith('.jsonl'),
    onPathsChanged: vi.fn(),
    onFullResync: vi.fn(),
    ...overrides,
  };
}

// ============================================================================
// Test 1: Watcher creation and lifecycle
// ============================================================================

describe('createWatcher()', () => {
  it('returns an object with start(), stop(), and getStatus() methods', () => {
    const watcher = createWatcher(buildConfig());
    expect(watcher).toBeDefined();
    expect(typeof watcher.start).toBe('function');
    expect(typeof watcher.stop).toBe('function');
    expect(typeof watcher.getStatus).toBe('function');
  });

  it('getStatus() returns default status before start()', () => {
    const watcher = createWatcher(buildConfig());
    const status: WatcherStatus = watcher.getStatus();
    expect(status.running).toBe(false);
    expect(status.filesWatched).toBe(0);
    expect(status.lastSyncAt).toBeNull();
    expect(status.lastError).toBeNull();
    expect(status.sourceCount).toBe(0);
  });
});

// ============================================================================
// Test 2: Watcher start() watches configured source directories
// ============================================================================

describe('watcher.start()', () => {
  it('sets running to true after start', async () => {
    const watcher = createWatcher(buildConfig());
    await watcher.start();
    expect(watcher.getStatus().running).toBe(true);
    await watcher.stop();
  });

  it('watches source directories with chokidar for file changes', async () => {
    const onSync = vi.fn();
    const watcher = createWatcher(buildConfig({
      onPathsChanged: onSync,
      debounceMs: 200,
    }));
    await watcher.start();

    // Give chokidar a moment to set up
    await new Promise((r) => setTimeout(r, 500));

    // Create a .jsonl file in the watched directory
    await createFile(path.join(tempDir, 'session1.jsonl'), '{"role":"user","content":"hello"}\n');

    // Wait for chokidar awaitWriteFinish (300ms) + debounce (200ms) + buffer
    await new Promise((r) => setTimeout(r, 800));

    expect(onSync).toHaveBeenCalledWith('claude-code', [path.join(tempDir, 'session1.jsonl')]);
    await watcher.stop();
  }, 15000);

  it('ignores files that the provider does not accept', async () => {
    const onSync = vi.fn();
    const watcher = createWatcher(buildConfig({ onPathsChanged: onSync, debounceMs: 200 }));
    await watcher.start();
    await new Promise((r) => setTimeout(r, 500));

    await createFile(path.join(tempDir, 'notes.md'), '# Test\n');
    await createFile(path.join(tempDir, 'session1.jsonl'));

    await new Promise((r) => setTimeout(r, 800));
    expect(onSync).toHaveBeenCalledTimes(1);
    expect(onSync).toHaveBeenCalledWith('claude-code', [path.join(tempDir, 'session1.jsonl')]);
    await watcher.stop();
  }, 15000);

  it('sees session files in folders made after start (recursive)', async () => {
    const onSync = vi.fn();
    const watcher = createWatcher(buildConfig({ onPathsChanged: onSync, debounceMs: 200 }));
    await watcher.start();
    await new Promise((r) => setTimeout(r, 500));

    // A new project folder, then a subagents folder inside a session folder.
    const nested = path.join(tempDir, '-home-me-new-project', 'abc', 'subagents', 'agent-1.jsonl');
    await createFile(nested);

    await new Promise((r) => setTimeout(r, 1200));
    expect(onSync).toHaveBeenCalledWith('claude-code', [nested]);
    await watcher.stop();
  }, 15000);
});

// ============================================================================
// Test 3: Debounce — rapid changes within debounceMs batch into one sync
// ============================================================================

describe('debounce behavior', () => {
  it('batches rapid file changes within debounce window into a single sync trigger', async () => {
    const onSync = vi.fn();
    const watcher = createWatcher(buildConfig({
      onPathsChanged: onSync,
      debounceMs: 500,
    }));
    await watcher.start();
    await new Promise((r) => setTimeout(r, 500));

    // Rapidly create 3 files
    await createFile(path.join(tempDir, 'a.jsonl'), '{"a":1}\n');
    await createFile(path.join(tempDir, 'b.jsonl'), '{"b":2}\n');
    await createFile(path.join(tempDir, 'c.jsonl'), '{"c":3}\n');

    // Wait for chokidar stabilization + debounce window
    await new Promise((r) => setTimeout(r, 1200));

    // Should be called exactly once for this batch (all same source type)
    expect(onSync).toHaveBeenCalledTimes(1);
    expect(onSync).toHaveBeenCalledWith('claude-code', [
      path.join(tempDir, 'a.jsonl'),
      path.join(tempDir, 'b.jsonl'),
      path.join(tempDir, 'c.jsonl'),
    ]);
    await watcher.stop();
  }, 20000);
});

describe('changes during a running sync', () => {
  it('syncs a change that arrives while the previous batch is syncing', async () => {
    const calls: string[][] = [];
    let releaseFirst!: () => void;
    const firstSync = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const onSync = vi.fn(async (_source: string, paths: string[]) => {
      calls.push(paths);
      if (calls.length === 1) await firstSync;
    });
    const watcher = createWatcher(buildConfig({ onPathsChanged: onSync, debounceMs: 100 }));
    await watcher.start();
    await new Promise((r) => setTimeout(r, 500));

    await createFile(path.join(tempDir, 'a.jsonl'));
    await new Promise((r) => setTimeout(r, 700));
    expect(calls).toEqual([[path.join(tempDir, 'a.jsonl')]]);

    // The first sync is still running when b.jsonl changes.
    await createFile(path.join(tempDir, 'b.jsonl'));
    await new Promise((r) => setTimeout(r, 700));
    releaseFirst();
    await new Promise((r) => setTimeout(r, 300));

    expect(calls).toContainEqual([path.join(tempDir, 'b.jsonl')]);
    await watcher.stop();
  }, 15000);
});

describe('debounce max wait', () => {
  it('syncs within the max wait while events keep arriving', async () => {
    const onSync = vi.fn();
    const watcher = createWatcher(buildConfig({ onPathsChanged: onSync, debounceMs: 400, maxWaitMs: 900 }));
    await watcher.start();
    await new Promise((r) => setTimeout(r, 500));

    // A new file every 150 ms: each event restarts the 400 ms debounce.
    const startedAt = Date.now();
    for (let i = 0; i < 16 && onSync.mock.calls.length === 0; i++) {
      await createFile(path.join(tempDir, `s${i}.jsonl`));
      await new Promise((r) => setTimeout(r, 150));
    }

    // awaitWriteFinish adds about 300 ms before the first event.
    expect(onSync).toHaveBeenCalled();
    expect(Date.now() - startedAt).toBeLessThan(2000);
    await watcher.stop();
  }, 15000);
});

// ============================================================================
// Test 4: Temp file filtering
// ============================================================================

describe('temp file filtering', () => {
  it('filters out editor swap files ending in ~', async () => {
    const onSync = vi.fn();
    const watcher = createWatcher(buildConfig({ onPathsChanged: onSync, debounceMs: 200 }));
    await watcher.start();
    await new Promise((r) => setTimeout(r, 500));

    await createFile(path.join(tempDir, 'session1.jsonl~'), '{}');

    // Wait longer than debounce window
    await new Promise((r) => setTimeout(r, 800));
    expect(onSync).not.toHaveBeenCalled();
    await watcher.stop();
  }, 15000);

  it('filters out .DS_Store files', async () => {
    const onSync = vi.fn();
    const watcher = createWatcher(buildConfig({ onPathsChanged: onSync, debounceMs: 200 }));
    await watcher.start();
    await new Promise((r) => setTimeout(r, 500));

    await createFile(path.join(tempDir, '.DS_Store'), '');

    await new Promise((r) => setTimeout(r, 800));
    expect(onSync).not.toHaveBeenCalled();
    await watcher.stop();
  }, 15000);

  it('filters out .swp files', async () => {
    const onSync = vi.fn();
    const watcher = createWatcher(buildConfig({ onPathsChanged: onSync, debounceMs: 200 }));
    await watcher.start();
    await new Promise((r) => setTimeout(r, 500));

    await createFile(path.join(tempDir, 'session1.swp'), '');

    await new Promise((r) => setTimeout(r, 800));
    expect(onSync).not.toHaveBeenCalled();
    await watcher.stop();
  }, 15000);

  it('allows valid .jsonl files through', async () => {
    const onSync = vi.fn();
    const watcher = createWatcher(buildConfig({
      onPathsChanged: onSync,
      debounceMs: 200,
    }));
    await watcher.start();
    await new Promise((r) => setTimeout(r, 500));

    await createFile(path.join(tempDir, 'valid.jsonl'), '{"test":1}\n');

    await new Promise((r) => setTimeout(r, 800));
    expect(onSync).toHaveBeenCalledWith('claude-code', [path.join(tempDir, 'valid.jsonl')]);
    await watcher.stop();
  }, 15000);
});

// ============================================================================
// Test 5: Graceful error handling
// ============================================================================

describe('error handling', () => {
  it('watcher.start() handles missing directories gracefully', async () => {
    const missingDir = path.join(tempDir, 'nonexistent');
    const onSync = vi.fn();
    const watcher = createWatcher(buildConfig({
      sourceDirs: new Map([['claude-code', [missingDir]]]),
      onPathsChanged: onSync,
    }));
    // Should not throw
    await watcher.start();
    await new Promise((r) => setTimeout(r, 300));
    const status = watcher.getStatus();
    expect(status.filesWatched).toBe(0);
    await watcher.stop();
  }, 10000);

  it('watcher stop() is idempotent (safe to call twice)', async () => {
    const watcher = createWatcher(buildConfig());
    await watcher.start();
    await watcher.stop();
    // Second stop should not throw
    await watcher.stop();
    expect(watcher.getStatus().running).toBe(false);
  });
});

// ============================================================================
// Test 6: Periodic resync
// ============================================================================

describe('periodic resync', () => {
  it('periodic resync callback fires with source types at configured interval', async () => {
    vi.useFakeTimers();
    const onSync = vi.fn();
    const watcher = createWatcher(buildConfig({
      onFullResync: onSync,
      resyncIntervalMs: 300000, // 5 min
      debounceMs: 500,
    }));
    await watcher.start();

    // Advance time past one resync interval
    vi.advanceTimersByTime(300001);

    // onSyncTrigger should be called for each source type
    expect(onSync).toHaveBeenCalledWith('claude-code');
    vi.useRealTimers();
    await watcher.stop();
  });

  it('periodic resync does not crash if onSyncTrigger throws synchronously', async () => {
    vi.useFakeTimers();
    const watcher = createWatcher(buildConfig({
      onFullResync: () => { throw new Error('test error'); },
      resyncIntervalMs: 300000,
    }));
    await watcher.start();

    // Should not throw
    vi.advanceTimersByTime(300001);
    expect(watcher.getStatus().lastError).toBe('test error');
    vi.useRealTimers();
    await watcher.stop();
  });
});

// ============================================================================
// Test 7: WatcherStatus sourceCount
// ============================================================================

describe('WatcherStatus', () => {
  it('reports sourceCount matching the number of source types', async () => {
    const watcher = createWatcher(buildConfig({
      sourceDirs: new Map([
        ['claude-code', [tempDir]],
      ]),
    }));
    await watcher.start();
    const status = watcher.getStatus();
    expect(status.sourceCount).toBe(1);
    await watcher.stop();
  });

  it('counts the session files it watches, also in sub folders, and no other file', async () => {
    await createFile(path.join(tempDir, 'a.jsonl'));
    await createFile(path.join(tempDir, 'project', 'b.jsonl'));
    await createFile(path.join(tempDir, 'project', 'notes.txt'));
    const watcher = createWatcher(buildConfig());
    await watcher.start();
    await vi.waitFor(() => expect(watcher.getStatus().filesWatched).toBe(2), { timeout: 5000 });
    await watcher.stop();
  }, 10000);
});

// ============================================================================
// Test 8: start() idempotency
// ============================================================================

describe('start idempotency', () => {
  it('starting an already running watcher does not crash', async () => {
    const watcher = createWatcher(buildConfig({ debounceMs: 500 }));
    await watcher.start();
    await watcher.start(); // double start
    expect(watcher.getStatus().running).toBe(true);
    await watcher.stop();
  });
});
