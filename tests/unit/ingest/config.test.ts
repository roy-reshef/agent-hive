import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '@/ingest/config';

const KEYS = [
  'INGEST_RETENTION_DAYS',
  'INGEST_HOST',
];

describe('ingest config', () => {
  afterEach(() => {
    for (const key of KEYS) delete process.env[key];
    vi.restoreAllMocks();
  });

  it('keeps 30 days by default and accepts another whole number of days', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(loadConfig().retentionDays).toBe(30);

    process.env.INGEST_RETENTION_DAYS = '7';
    expect(loadConfig().retentionDays).toBe(7);
  });

  it('listens on 127.0.0.1 by default and on INGEST_HOST when set', () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(loadConfig().host).toBe('127.0.0.1');

    process.env.INGEST_HOST = ' 0.0.0.0 ';
    expect(loadConfig().host).toBe('0.0.0.0');
  });

  it('rejects a retention period below one day or not a whole number', () => {
    for (const value of ['0', '-3', '1.5', 'abc']) {
      process.env.INGEST_RETENTION_DAYS = value;
      expect(() => loadConfig()).toThrow('INGEST_RETENTION_DAYS');
    }
  });
});
