/**
 * Tests for the cleanupPeriodDays setting of the profiles.
 *
 * WHY: the write changes a file that holds the user's hooks and permissions.
 * It must keep every other key, refuse a file that is not a JSON object and a
 * value Claude Code refuses, keep a linked file a link, and the index must
 * keep sessions as long as the longest profile value.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  indexRetentionDays,
  isCleanupDays,
  managedCleanupDays,
  profileSettingsPath,
  readCleanupDays,
  writeCleanupDays,
} from './claude-cleanup.js';

let work: string;
let settings: string;

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'claude-cleanup-'));
  mkdirSync(join(work, 'personal', 'projects'), { recursive: true });
  settings = join(work, 'personal', 'settings.json');
});

afterEach(() => rmSync(work, { recursive: true, force: true }));

describe('the cleanupPeriodDays setting', () => {
  it('finds settings.json next to the projects root, and none for another root', () => {
    expect(profileSettingsPath({ name: 'personal', root: join(work, 'personal', 'projects/') })).toBe(settings);
    expect(profileSettingsPath({ name: 'odd', root: '/x/sessions' })).toBeNull();
  });

  it('reads no value from a missing file or a file without the key', () => {
    expect(readCleanupDays(settings)).toEqual({ days: null });
    writeFileSync(settings, '{"model":"opus"}');
    expect(readCleanupDays(settings)).toEqual({ days: null });
  });

  it('sets and removes the value and keeps every other key', () => {
    writeFileSync(settings, JSON.stringify({ hooks: { SessionStart: [] }, permissions: { allow: ['Bash(ls)'] } }));
    expect(writeCleanupDays(settings, 365)).toEqual({ days: 365 });
    expect(JSON.parse(readFileSync(settings, 'utf8'))).toEqual({ hooks: { SessionStart: [] }, permissions: { allow: ['Bash(ls)'] }, cleanupPeriodDays: 365 });
    expect(readCleanupDays(settings)).toEqual({ days: 365 });
    expect(writeCleanupDays(settings, null)).toEqual({ days: null });
    expect(JSON.parse(readFileSync(settings, 'utf8'))).toEqual({ hooks: { SessionStart: [] }, permissions: { allow: ['Bash(ls)'] } });
  });

  it('makes the file when it is missing', () => {
    expect(writeCleanupDays(settings, 90)).toEqual({ days: 90 });
    expect(readFileSync(settings, 'utf8')).toBe('{\n  "cleanupPeriodDays": 90\n}\n');
  });

  it('refuses a value Claude Code refuses, and a file that is not a JSON object, and changes nothing', () => {
    expect(isCleanupDays(0)).toBe(false);
    expect(isCleanupDays(1.5)).toBe(false);
    expect(isCleanupDays(3651)).toBe(false);
    expect(writeCleanupDays(settings, 0)).toEqual({ error: 'The days must be a whole number from 1 to 3650' });
    writeFileSync(settings, '{ broken');
    expect(writeCleanupDays(settings, 60)).toEqual({ error: 'The settings file is not valid JSON' });
    expect(readFileSync(settings, 'utf8')).toBe('{ broken');
    writeFileSync(settings, '[1]');
    expect(readCleanupDays(settings)).toEqual({ error: 'The settings file is not a JSON object' });
  });

  it('writes through a linked settings.json, so it stays a link', () => {
    const real = join(work, 'dotfiles-settings.json');
    writeFileSync(real, '{"model":"opus"}');
    symlinkSync(real, settings);
    expect(writeCleanupDays(settings, 120)).toEqual({ days: 120 });
    expect(lstatSync(settings).isSymbolicLink()).toBe(true);
    expect(JSON.parse(readFileSync(real, 'utf8'))).toEqual({ model: 'opus', cleanupPeriodDays: 120 });
  });

  it('reads the managed value, and none from a missing file', () => {
    const managed = join(work, 'managed-settings.json');
    expect(managedCleanupDays(managed)).toBeNull();
    writeFileSync(managed, '{"cleanupPeriodDays":14}');
    expect(managedCleanupDays(managed)).toBe(14);
  });

  it('keeps the index as long as the longest profile value, at least the configured days', () => {
    const profiles = [{ name: 'personal', root: join(work, 'personal', 'projects') }, { name: 'odd', root: '/x/sessions' }];
    expect(indexRetentionDays(30, profiles)).toBe(30);
    writeCleanupDays(settings, 365);
    expect(indexRetentionDays(30, profiles)).toBe(365);
    writeCleanupDays(settings, 7);
    expect(indexRetentionDays(30, profiles)).toBe(30);
  });
});
