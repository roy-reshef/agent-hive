/**
 * README drift: the names that README.md must hold.
 *
 * WHAT: each agenthive command, make target, env var, nav page, bottom panel
 * tab and settings section must be named in README.md, and each local file it
 * links to must exist.
 * WHY: README.md is the public product page. A new command or page that it
 * does not name fails here, not in a user's hands. The test checks names only;
 * the text stays the job of the author.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import definition from '@/lib/agent-tools/claude-code/definition';
import { SETTINGS_SECTIONS } from '@/lib/settings/sections';

const ROOT = path.resolve(__dirname, '../..');
const read = (file: string): string => readFileSync(path.join(ROOT, file), 'utf8');
const README = read('README.md');

/** Env vars that AgentHive sets itself, or that only the dev servers use. Not for the README. */
const INTERNAL_ENV = new Set([
  'INGEST_HOST', 'INGEST_PORT', 'INGEST_URL',
  'AGENTHIVE_CONTROL_TOKEN', 'AGENTHIVE_TMUX_SOCKET', 'AGENTHIVE_ROOT',
]);

/**
 * All matches of the first group of a pattern, each once.
 *
 * @param text    - The text to search
 * @param pattern - A global pattern with one group
 */
function names(text: string, pattern: RegExp): string[] {
  return [...new Set([...text.matchAll(pattern)].map((match) => match[1]))];
}

/**
 * The names that the README does not hold.
 *
 * WHY no letter, digit, "_" or "-" may follow: "make kill-session" must not
 * pass because the README holds "make kill-sessions".
 *
 * @param list   - The names
 * @param prefix - Text that comes before each name, such as "make "
 */
function missing(list: string[], prefix = ''): string[] {
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return list.filter((name) => !new RegExp(`${escape(prefix + name)}(?![A-Za-z0-9_-])`).test(README));
}

/** The source files under a dir, without tests and build output. */
function sourceFiles(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'dist' || entry.name === 'node_modules' ? [] : sourceFiles(file);
    return /\.(ts|tsx|js)$/.test(entry.name) && !/\.test\./.test(entry.name) ? [file] : [];
  });
}

describe('README.md', () => {
  it('names every agenthive command', () => {
    const commands = names(read('scripts/agenthive-cli.sh'), /^ +([a-z]+)\) cmd_[a-z]+/gm);
    expect(commands).toContain('start');
    expect(missing(commands, 'agenthive ')).toEqual([]);
  });

  it('names every make target', () => {
    const targets = names(read('Makefile'), /^([a-z-]+):.*## /gm);
    expect(targets).toContain('db-reset');
    expect(missing(targets, 'make ')).toEqual([]);
  });

  it('names every env var that a user can set', () => {
    const vars = ['ingest', 'lib', 'app', 'bin']
      .flatMap(sourceFiles)
      .flatMap((file) => names(read(file), /\benv\.((?:INGEST|AGENTHIVE)_[A-Z_]+)/g))
      .filter((name) => !INTERNAL_ENV.has(name));
    expect(vars).toContain('INGEST_RETENTION_DAYS');
    expect(missing([...new Set(vars)])).toEqual([]);
  });

  it('names every nav page, panel tab and settings section', () => {
    const tabs = names(read('components/hive/hive-panel.tsx'), /^ +\{ id: '[a-z]+', label: '([^']+)' \}/gm);
    expect(tabs).toContain('Jobs');
    expect(missing([...definition.nav.map((item) => item.title), ...tabs, ...SETTINGS_SECTIONS.map((s) => s.title)])).toEqual([]);
  });

  it('links only to local files that exist', () => {
    const links = names(README, /\]\((?!https?:|#)([^)#\s]+)/g);
    expect(links).toContain('CONTRIBUTING.md');
    expect(links.filter((link) => !existsSync(path.join(ROOT, link)))).toEqual([]);
  });
});
