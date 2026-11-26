/**
 * Session cleanup settings routes tests
 *
 * WHY: the PUT writes a profile's settings.json. It must take only a served
 * profile name and a valid value, show the file problems, and the GET must
 * give the index days and the managed value.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { createCleanupSettingsRoutes } from './cleanup-settings.js';

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'cleanup-api-'));
  mkdirSync(join(home, '.claude-personal', 'projects'), { recursive: true });
  mkdirSync(join(home, '.claude', 'projects'), { recursive: true });
});

afterEach(() => rmSync(home, { recursive: true, force: true }));

const app = () => createCleanupSettingsRoutes({
  profiles: () => [
    { name: 'personal', root: join(home, '.claude-personal', 'projects') },
    { name: 'default', root: join(home, '.claude', 'projects') },
  ],
  baseDays: () => 30,
  managedPath: join(home, 'managed-settings.json'),
  home,
});
const put = (profile: string, body: unknown) => app().request(`/api/v1/settings/cleanup/${profile}`, {
  method: 'PUT',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

describe('cleanup settings routes', () => {
  it('lists each profile with its value, the managed value and the index days', async () => {
    writeFileSync(join(home, '.claude', 'settings.json'), '{"cleanupPeriodDays":90}');
    writeFileSync(join(home, 'managed-settings.json'), '{"cleanupPeriodDays":14}');
    expect(await (await app().request('/api/v1/settings/cleanup')).json()).toEqual({
      profiles: [
        { name: 'personal', settingsPath: '~/.claude-personal/settings.json', days: null },
        { name: 'default', settingsPath: '~/.claude/settings.json', days: 90 },
      ],
      managedDays: 14,
      claudeDefaultDays: 30,
      minDays: 1,
      maxDays: 3650,
      indexDays: 90,
      baseIndexDays: 30,
    });
  });

  it('sets and removes the value of one profile', async () => {
    expect(await (await put('personal', { days: 365 })).json()).toEqual({ name: 'personal', settingsPath: '~/.claude-personal/settings.json', days: 365 });
    expect(JSON.parse(readFileSync(join(home, '.claude-personal', 'settings.json'), 'utf8'))).toEqual({ cleanupPeriodDays: 365 });
    expect((await (await put('personal', { days: null })).json()).days).toBeNull();
  });

  it('refuses a bad value, an unknown profile and a broken settings file', async () => {
    expect((await put('personal', { days: 0 })).status).toBe(400);
    expect((await put('personal', { days: '30' })).status).toBe(400);
    expect((await put('../etc', { days: 30 })).status).toBe(404);
    writeFileSync(join(home, '.claude', 'settings.json'), '{ broken');
    const broken = await put('default', { days: 30 });
    expect(broken.status).toBe(409);
    expect(await broken.json()).toEqual({ error: 'The settings file is not valid JSON' });
  });
});
