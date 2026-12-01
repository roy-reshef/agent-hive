/**
 * Plan usage tests.
 *
 * WHY: the usage panel must show Claude Code's saved reading while it is
 * fresh, ask Anthropic live only when it is old, never call out more than once
 * a minute per profile, and fall back to the saved reading on any failure.
 * Profiles are temp dirs; the network is a fake fetch.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  LIVE_AFTER_MS,
  LIVE_MIN_INTERVAL_MS,
  RATE_LIMIT_BACKOFF_MS,
  retryAfterMs,
  USAGE_URL,
  claudeJsonPaths,
  clearPlanUsageCache,
  configDirOfRoot,
  getProfilePlanUsage,
  parsePlanUsage,
} from './plan-usage';

const NOW = Date.parse('2026-11-10T09:00:00.000Z');

const PAYLOAD = {
  five_hour: { utilization: 10, resets_at: '2026-11-10T12:20:00Z' },
  seven_day: { utilization: 6, resets_at: '2026-11-17T05:00:00Z' },
  limits: [
    { kind: 'session', group: 'session', percent: 10, resets_at: '2026-11-10T12:20:00Z' },
    { kind: 'weekly_scoped', group: 'weekly', percent: 2, resets_at: '2026-11-17T05:00:00Z', scope: { model: { display_name: 'Fable' } } },
  ],
};

function okFetch(body: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch;
}

describe('parsePlanUsage', () => {
  it('reads the 5-hour, weekly and per-model weekly limits', () => {
    expect(parsePlanUsage(PAYLOAD)).toEqual({
      fiveHour: { percent: 10, resetsAt: '2026-11-10T12:20:00Z' },
      sevenDay: { percent: 6, resetsAt: '2026-11-17T05:00:00Z' },
      scoped: [{ label: 'Fable', percent: 2, resetsAt: '2026-11-17T05:00:00Z' }],
    });
  });

  it('returns null without any window', () => {
    expect(parsePlanUsage({ limits: [] })).toBeNull();
    expect(parsePlanUsage(null)).toBeNull();
  });
});

describe('config paths', () => {
  it('finds the config dir from a profile root', () => {
    expect(configDirOfRoot('/h/.claude-personal/projects')).toBe('/h/.claude-personal');
    expect(configDirOfRoot('/data/work')).toBe('/data/work');
  });

  it('also looks in ~/.claude.json for the default ~/.claude dir', () => {
    expect(claudeJsonPaths('/h/.claude', '/h')).toEqual(['/h/.claude/.claude.json', '/h/.claude.json']);
    expect(claudeJsonPaths('/h/.claude-personal', '/h')).toEqual(['/h/.claude-personal/.claude.json']);
  });
});

describe('getProfilePlanUsage', () => {
  let dir: string;
  let root: string;

  beforeEach(() => {
    clearPlanUsageCache();
    dir = mkdtempSync(join(tmpdir(), 'plan-usage-'));
    root = join(dir, 'projects');
    mkdirSync(root);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const save = (fetchedAtMs: number) =>
    writeFileSync(join(dir, '.claude.json'), JSON.stringify({ cachedUsageUtilization: { fetchedAtMs, utilization: PAYLOAD } }));
  const login = (expiresAt: number) =>
    writeFileSync(join(dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'secret-token', expiresAt } }));

  it('uses a fresh saved reading without calling out', async () => {
    save(NOW - 60_000);
    const fetchImpl = okFetch(PAYLOAD);
    const result = await getProfilePlanUsage('p', root, { now: NOW, fetchImpl, home: dir });
    expect(result).toMatchObject({ name: 'p', source: 'saved', usage: { fiveHour: { percent: 10 } } });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('asks live when the saved reading is old, with the bearer token and beta header', async () => {
    save(NOW - LIVE_AFTER_MS - 1);
    login(NOW + 3_600_000);
    const fetchImpl = okFetch({ ...PAYLOAD, five_hour: { utilization: 42, resets_at: null } });
    const result = await getProfilePlanUsage('p', root, { live: true, now: NOW, fetchImpl, home: dir });
    expect(result).toMatchObject({ source: 'live', usage: { fiveHour: { percent: 42 } } });
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(url).toBe(USAGE_URL);
    expect(init.headers).toMatchObject({ Authorization: 'Bearer secret-token', 'anthropic-beta': 'oauth-2025-04-20' });
  });

  it('never returns the token', async () => {
    login(NOW + 3_600_000);
    const result = await getProfilePlanUsage('p', root, { live: true, now: NOW, fetchImpl: okFetch(PAYLOAD), home: dir });
    expect(JSON.stringify(result)).not.toContain('secret-token');
  });

  it('calls out at most once every 5 minutes per profile', async () => {
    login(NOW + 3_600_000);
    const fetchImpl = okFetch(PAYLOAD);
    await getProfilePlanUsage('p', root, { live: true, now: NOW, fetchImpl, home: dir });
    await getProfilePlanUsage('p', root, { live: true, now: NOW + LIVE_MIN_INTERVAL_MS - 1, fetchImpl, home: dir });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await getProfilePlanUsage('p', root, { live: true, now: NOW + LIVE_MIN_INTERVAL_MS, fetchImpl, home: dir });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('falls back to the saved reading with the reason when the login expired', async () => {
    save(NOW - LIVE_AFTER_MS - 1);
    login(NOW - 1);
    const fetchImpl = okFetch(PAYLOAD);
    const result = await getProfilePlanUsage('p', root, { live: true, now: NOW, fetchImpl, home: dir });
    expect(result).toMatchObject({ source: 'saved', error: expect.stringContaining('Login expired') });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('falls back on an HTTP error and says so', async () => {
    save(NOW - LIVE_AFTER_MS - 1);
    login(NOW + 3_600_000);
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 401 })) as unknown as typeof fetch;
    const result = await getProfilePlanUsage('p', root, { live: true, now: NOW, fetchImpl, home: dir });
    expect(result).toMatchObject({ source: 'saved', error: 'Live usage request failed (HTTP 401).' });
  });

  it('backs off after HTTP 429 for at least 10 minutes, or as long as Retry-After says', async () => {
    save(NOW - LIVE_AFTER_MS - 1);
    login(NOW + 3_600_000);
    const fetchImpl = vi.fn(async () => new Response('{}', { status: 429, headers: { 'retry-after': '1800' } })) as unknown as typeof fetch;
    const first = await getProfilePlanUsage('p', root, { live: true, now: NOW, fetchImpl, home: dir });
    expect(first).toMatchObject({ source: 'saved', error: expect.stringContaining('HTTP 429') });
    expect(first.error).toContain('30 min');
    await getProfilePlanUsage('p', root, { live: true, now: NOW + RATE_LIMIT_BACKOFF_MS, fetchImpl, home: dir });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await getProfilePlanUsage('p', root, { live: true, now: NOW + 1_800_000, fetchImpl, home: dir });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('reads Retry-After as seconds or as a date', () => {
    expect(retryAfterMs('120', NOW)).toBe(120_000);
    expect(retryAfterMs(new Date(NOW + 60_000).toUTCString(), NOW)).toBe(60_000);
    expect(retryAfterMs(null, NOW)).toBeNull();
  });

  it('reports none when there is neither a saved reading nor a login', async () => {
    const result = await getProfilePlanUsage('p', root, { live: true, now: NOW, fetchImpl: okFetch(PAYLOAD), home: dir });
    expect(result).toMatchObject({ source: 'none', usage: null, error: 'No Claude login found for this profile.' });
  });
});

describe('getProfilePlanUsage live opt-in', () => {
  let dir: string;
  let root: string;

  beforeEach(() => {
    clearPlanUsageCache();
    dir = mkdtempSync(join(tmpdir(), 'plan-usage-optin-'));
    root = join(dir, 'projects');
    mkdirSync(root);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const saveOld = () =>
    writeFileSync(join(dir, '.claude.json'), JSON.stringify({ cachedUsageUtilization: { fetchedAtMs: NOW - LIVE_AFTER_MS - 1, utilization: PAYLOAD } }));
  const login = () =>
    writeFileSync(join(dir, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'secret-token', expiresAt: NOW + 3_600_000 } }));

  it('does not call out when live refresh is off, even with an old saved reading and a login', async () => {
    saveOld();
    login();
    const fetchImpl = okFetch(PAYLOAD);
    const result = await getProfilePlanUsage('p', root, { now: NOW, fetchImpl, home: dir });
    expect(result).toMatchObject({ source: 'saved', usage: { fiveHour: { percent: 10 } } });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('sends no token with live off and no saved reading', async () => {
    login();
    const fetchImpl = okFetch(PAYLOAD);
    const result = await getProfilePlanUsage('p', root, { now: NOW, fetchImpl, home: dir });
    expect(result).toMatchObject({ source: 'none' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
