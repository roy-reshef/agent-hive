/**
 * Automation settings tests (DB functions and ingest routes)
 *
 * WHY: a change must need the control token, a bad value or an unknown
 * profile or key must be refused, "Reset to default" must bring the default
 * back, and a rebuild of the index must keep the values.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rmSync } from 'fs';
import { randomUUID } from 'crypto';
import { tmpdir } from 'os';
import { join } from 'path';
import { closeDatabase, getDatabase, initSchema, openDatabase } from '../db/index.js';
import { readAutomationSettings, resetAutomationSetting, writeAutomationSetting } from '../db/automation-settings.js';
import { CONTROL_TOKEN_HEADER } from '../terminal/control.js';
import { createAutomationSettingsRoutes } from './automation-settings.js';
import type { AutomationSetting, AutomationSettings } from '../../types/automation.js';

const TOKEN = 'a'.repeat(32);
const PROFILES = [{ name: 'personal', root: '/home/u/.claude-personal/projects' }];
let dbPath: string;

beforeEach(() => {
  dbPath = join(tmpdir(), `automation-${randomUUID()}.db`);
  openDatabase({ path: dbPath });
  initSchema();
});

afterEach(() => {
  closeDatabase();
  for (const suffix of ['', '-shm', '-wal']) rmSync(`${dbPath}${suffix}`, { force: true });
});

/** The routes with the given token. */
const routes = (token: string | null = TOKEN) => createAutomationSettingsRoutes({ profiles: () => PROFILES, token });

/** A PUT or DELETE request, with the token unless told otherwise. */
function change(method: 'PUT' | 'DELETE', path: string, body?: unknown, token: string | null = TOKEN): Request {
  return new Request(`http://ingest${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { [CONTROL_TOKEN_HEADER]: token } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe('automation settings storage', () => {
  it('stores a value per profile, replaces it, and deletes it on reset', () => {
    const db = getDatabase();
    writeAutomationSetting(db, 'personal', 'limits.pipelines', 3);
    writeAutomationSetting(db, 'personal', 'limits.pipelines', 4);
    writeAutomationSetting(db, 'work', 'limits.pipelines', 1);
    expect(readAutomationSettings(db, 'personal')).toEqual(new Map([['limits.pipelines', 4]]));
    resetAutomationSetting(db, 'personal', 'limits.pipelines');
    expect(readAutomationSettings(db, 'personal').size).toBe(0);
    expect(readAutomationSettings(db, 'work').get('limits.pipelines')).toBe(1);
  });

  it('leaves out a stored text that is not JSON', () => {
    getDatabase().prepare("INSERT INTO automation_settings VALUES ('personal', 'enabled', 'not json', 'x')").run();
    expect(readAutomationSettings(getDatabase(), 'personal').size).toBe(0);
  });

  it('keeps the values when a new schema version rebuilds the index', () => {
    writeAutomationSetting(getDatabase(), 'personal', 'work.prompt', 'Look at board X');
    getDatabase().pragma('user_version = 1');
    initSchema();
    expect(readAutomationSettings(getDatabase(), 'personal').get('work.prompt')).toBe('Look at board X');
  });
});

describe('automation settings routes', () => {
  it('reads the settings of a profile with no token, and refuses an unknown profile', async () => {
    const res = await routes(null).request('/api/v1/automation/settings/personal');
    expect(res.status).toBe(200);
    const body = (await res.json()) as AutomationSettings;
    expect(body.profile).toBe('personal');
    expect(body.settings.find((each) => each.key === 'enabled')?.value).toBe(false);
    expect((await routes().request('/api/v1/automation/settings/nope')).status).toBe(404);
  });

  it('sets a value and gives the setting back', async () => {
    const res = await routes().fetch(change('PUT', '/api/v1/automation/settings/personal/limits.pipelines', { value: 3 }));
    expect(res.status).toBe(200);
    expect(((await res.json()) as AutomationSetting).value).toBe(3);
    expect(readAutomationSettings(getDatabase(), 'personal').get('limits.pipelines')).toBe(3);
  });

  it('refuses a change when control is off or the token is wrong', async () => {
    const path = '/api/v1/automation/settings/personal/enabled';
    expect((await routes(null).fetch(change('PUT', path, { value: true }))).status).toBe(403);
    expect((await routes().fetch(change('PUT', path, { value: true }, 'b'.repeat(32)))).status).toBe(401);
    expect((await routes().fetch(change('DELETE', path, undefined, null))).status).toBe(401);
    expect(readAutomationSettings(getDatabase(), 'personal').size).toBe(0);
  });

  it('refuses a bad value, an unknown key and an unknown profile, with the reason', async () => {
    const bad = await routes().fetch(change('PUT', '/api/v1/automation/settings/personal/limits.pipelines', { value: 0 }));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'Enter a number from 1 to 10' });
    expect((await routes().fetch(change('PUT', '/api/v1/automation/settings/personal/nope', { value: 1 }))).status).toBe(404);
    expect((await routes().fetch(change('PUT', '/api/v1/automation/settings/work/enabled', { value: true }))).status).toBe(404);
    expect((await routes().fetch(change('DELETE', '/api/v1/automation/settings/personal/nope'))).status).toBe(404);
  });

  it('resets a value to its default', async () => {
    writeAutomationSetting(getDatabase(), 'personal', 'git.branchPattern', 'agent/{item}');
    const res = await routes().fetch(change('DELETE', '/api/v1/automation/settings/personal/git.branchPattern'));
    expect(res.status).toBe(200);
    expect(((await res.json()) as AutomationSetting).value).toBe('factory/{item}');
    expect(readAutomationSettings(getDatabase(), 'personal').size).toBe(0);
  });
});
