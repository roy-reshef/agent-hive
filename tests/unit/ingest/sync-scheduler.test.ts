import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSyncScheduler } from '@/ingest/src/sync-scheduler';
import type { SyncResult } from '@/ingest/sync';

function result(overrides?: Partial<SyncResult>): SyncResult {
  return {
    sessionsInserted: 0,
    sessionsUpdated: 0,
    messagesInserted: 0,
    toolCallsInserted: 0,
    toolResultEventsInserted: 0,
    errors: [],
    metrics: {
      filesConsidered: 0,
      filesSkippedBeforeParse: 0,
      filesParsed: 0,
      filesParsedFully: 0,
      filesParsedIncrementally: 0,
      incrementalFallbacks: 0,
      largestFileBytes: 0,
    },
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe('createSyncScheduler', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('runs queued sync jobs serially', async () => {
    const first = deferred<SyncResult>();
    const order: string[] = [];
    const syncSource = vi
      .fn()
      .mockImplementationOnce(async () => {
        order.push('first:start');
        const value = await first.promise;
        order.push('first:end');
        return value;
      })
      .mockImplementationOnce(async () => {
        order.push('second');
        return result();
      });

    const scheduler = createSyncScheduler({
      syncSource,
      syncPaths: vi.fn(),
    });

    const firstRun = scheduler.enqueueFullSource('claude-code', 'background', { force: true });
    const secondRun = scheduler.enqueueFullSource('claude-code', 'periodic');

    await Promise.resolve();
    expect(scheduler.getStatus().active).toBe(true);
    expect(scheduler.getStatus().queued).toBe(true);
    expect(order).toEqual(['first:start']);

    first.resolve(result());
    await Promise.all([firstRun, secondRun]);

    expect(order).toEqual(['first:start', 'first:end', 'second']);
    expect(syncSource).toHaveBeenCalledTimes(2);
    expect(scheduler.getStatus().active).toBe(false);
    expect(scheduler.getStatus().lastDurationMs).not.toBeNull();
  });

  it('coalesces duplicate queued requests while active', async () => {
    const blocker = deferred<SyncResult>();
    const syncSource = vi
      .fn()
      .mockImplementationOnce(() => blocker.promise)
      .mockResolvedValue(result());

    const scheduler = createSyncScheduler({
      syncSource,
      syncPaths: vi.fn(),
    });

    const firstRun = scheduler.enqueueFullSource('claude-code', 'background', { force: true });
    const queuedA = scheduler.enqueueFullSource('claude-code', 'periodic');
    const queuedB = scheduler.enqueueFullSource('claude-code', 'periodic');

    await Promise.resolve();
    expect(queuedA).toBe(queuedB);
    expect(scheduler.getStatus().queuedReasons).toEqual(['periodic']);

    blocker.resolve(result());
    await Promise.all([firstRun, queuedA, queuedB]);

    expect(syncSource).toHaveBeenCalledTimes(2);
  });

  it('coalesces duplicate requests with the active run', async () => {
    const blocker = deferred<SyncResult>();
    const syncSource = vi.fn().mockImplementation(() => blocker.promise);

    const scheduler = createSyncScheduler({
      syncSource,
      syncPaths: vi.fn(),
    });

    const activeRun = scheduler.enqueueFullSource('claude-code', 'background');

    await Promise.resolve();
    const duplicate = scheduler.enqueueFullSource('claude-code', 'periodic');

    expect(duplicate).toBe(activeRun);
    expect(scheduler.getStatus().queued).toBe(false);

    blocker.resolve(result());
    await Promise.all([activeRun, duplicate]);

    expect(syncSource).toHaveBeenCalledTimes(1);
  });

  it('reports errors without leaving scheduler active', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const scheduler = createSyncScheduler({
      syncSource: vi.fn().mockRejectedValue(new Error('sync failed')),
      syncPaths: vi.fn(),
    });

    await expect(scheduler.enqueueFullSource('claude-code', 'manual')).rejects.toThrow('sync failed');

    const status = scheduler.getStatus();
    expect(status.active).toBe(false);
    expect(status.lastError).toBe('sync failed');
  });

  it('caps recent history at 20 runs by default', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const scheduler = createSyncScheduler({
      syncSource: vi.fn().mockResolvedValue(result()),
      syncPaths: vi.fn(),
    });

    for (let i = 0; i < 25; i++) {
      await scheduler.enqueueFullSource('claude-code', 'manual', { force: i % 2 === 0 });
    }

    expect(scheduler.getStatus().recentRuns).toHaveLength(20);
  });

  it('reports active file and offset from sync progress', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const blocker = deferred<SyncResult>();
    const syncSource = vi.fn().mockImplementation((_source, options) => {
      options.observer.onFileStart({
        sourceType: 'claude-code',
        filePath: '/tmp/session.jsonl',
        fileSize: 2048,
        currentOffset: 1024,
        filesConsidered: 1,
        filesSkippedBeforeParse: 0,
        filesParsed: 0,
        largestFileBytes: 2048,
      });
      return blocker.promise;
    });
    const scheduler = createSyncScheduler({ syncSource, syncPaths: vi.fn() });

    const run = scheduler.enqueueFullSource('claude-code', 'watcher');
    await Promise.resolve();

    const status = scheduler.getStatus();
    expect(status.currentFile).toBe('/tmp/session.jsonl');
    expect(status.currentFileSize).toBe(2048);
    expect(status.currentOffset).toBe(1024);

    blocker.resolve(result());
    await run;
  });

  it('runs a path job again when the same file changes during its run', async () => {
    const blocker = deferred<SyncResult>();
    const syncPaths = vi.fn()
      .mockImplementationOnce(() => blocker.promise)
      .mockResolvedValue(result());
    const scheduler = createSyncScheduler({ syncSource: vi.fn(), syncPaths });

    const first = scheduler.enqueuePaths('claude-code', ['/p/a.jsonl'], 'watcher');
    await Promise.resolve();
    // The running job may have read a.jsonl already: a new change needs its own run.
    const second = scheduler.enqueuePaths('claude-code', ['/p/a.jsonl'], 'watcher');
    expect(second).not.toBe(first);

    blocker.resolve(result());
    await Promise.all([first, second]);
    expect(syncPaths).toHaveBeenCalledTimes(2);
  });

  it('merges waiting path jobs of one source into one run', async () => {
    const blocker = deferred<SyncResult>();
    const syncSource = vi.fn().mockImplementationOnce(() => blocker.promise);
    const syncPaths = vi.fn().mockResolvedValue(result());
    const scheduler = createSyncScheduler({ syncSource, syncPaths });

    const scan = scheduler.enqueueFullSource('claude-code', 'background');
    await Promise.resolve();
    const a = scheduler.enqueuePaths('claude-code', ['/p/b.jsonl'], 'watcher');
    const b = scheduler.enqueuePaths('claude-code', ['/p/a.jsonl'], 'watcher');
    expect(a).toBe(b);

    blocker.resolve(result());
    await Promise.all([scan, a, b]);
    expect(syncPaths).toHaveBeenCalledTimes(1);
    expect(syncPaths.mock.calls[0][1]).toEqual(['/p/a.jsonl', '/p/b.jsonl']);
  });

  it('runs waiting path jobs between the files of a full scan', async () => {
    const order: string[] = [];
    const fileGate = deferred<void>();
    const syncSource = vi.fn().mockImplementation(async (_source, options) => {
      order.push('scan:file1');
      await fileGate.promise;
      await options.betweenFiles();
      order.push('scan:file2');
      return result();
    });
    const syncPaths = vi.fn().mockImplementation(async () => {
      order.push('paths');
      return result();
    });
    const scheduler = createSyncScheduler({ syncSource, syncPaths });

    const scan = scheduler.enqueueFullSource('claude-code', 'periodic');
    await Promise.resolve();
    const live = scheduler.enqueuePaths('claude-code', ['/p/live.jsonl'], 'watcher');
    fileGate.resolve();
    await Promise.all([scan, live]);

    expect(order).toEqual(['scan:file1', 'paths', 'scan:file2']);
    const runs = scheduler.getStatus().recentRuns.map((run) => run.scope);
    expect(runs).toEqual(['paths:claude-code:1', 'full:claude-code']);
    expect(scheduler.getStatus().active).toBe(false);
  });

  it('puts path jobs before waiting full scans', async () => {
    const blocker = deferred<SyncResult>();
    const order: string[] = [];
    const syncSource = vi.fn()
      .mockImplementationOnce(() => blocker.promise)
      .mockImplementation(async () => { order.push('scan'); return result(); });
    const syncPaths = vi.fn().mockImplementation(async () => { order.push('paths'); return result(); });
    const scheduler = createSyncScheduler({ syncSource, syncPaths });

    const running = scheduler.enqueueFullSource('claude-code', 'background', { force: true });
    await Promise.resolve();
    const waitingScan = scheduler.enqueueFullSource('claude-code', 'periodic');
    const live = scheduler.enqueuePaths('claude-code', ['/p/live.jsonl'], 'watcher');

    blocker.resolve(result());
    await Promise.all([running, waitingScan, live]);
    expect(order).toEqual(['paths', 'scan']);
  });

  it('counts each file once in the run history', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const metrics = { ...result().metrics!, filesConsidered: 1, filesParsed: 1 };
    const syncPaths = vi.fn().mockImplementation(async (_source, _paths, options) => {
      options.observer.onFileComplete({
        sourceType: 'claude-code', filePath: '/p/a.jsonl', fileSize: 10, currentOffset: 10,
        filesConsidered: 1, filesSkippedBeforeParse: 0, filesParsed: 1, largestFileBytes: 10,
      });
      return result({ metrics });
    });
    const scheduler = createSyncScheduler({ syncSource: vi.fn(), syncPaths });

    await scheduler.enqueuePaths('claude-code', ['/p/a.jsonl'], 'watcher');
    const [run] = scheduler.getStatus().recentRuns;
    expect(run.filesConsidered).toBe(1);
    expect(run.filesParsed).toBe(1);
  });
});
