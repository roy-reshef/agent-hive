// tests/unit/ingest/tool-dirs.test.ts
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('os', () => ({
  default: { homedir: () => '/mock/home' },
  homedir: () => '/mock/home',
}));

import {
  TOOL_DIR_REGISTRY,
  parseProfilesEnv,
  profileNameFromRoot,
  resolveProfiles,
} from '@/ingest/config/tool-dirs';

describe('TOOL_DIR_REGISTRY', () => {
  it('should contain only the claude-code entry', () => {
    const types = TOOL_DIR_REGISTRY.map((d) => d.type);
    expect(types).toEqual(['claude-code']);
  });

  it('should have defaultDirs on every entry', () => {
    for (const def of TOOL_DIR_REGISTRY) {
      expect(def.defaultDirs.length).toBeGreaterThan(0);
    }
  });
});

describe('profileNameFromRoot', () => {
  it('names a Claude config dir by its suffix', () => {
    expect(profileNameFromRoot('/h/.claude-personal/projects')).toBe('personal');
    expect(profileNameFromRoot('/h/.claude-org/projects/')).toBe('org');
  });

  it('names the default ~/.claude dir "default"', () => {
    expect(profileNameFromRoot('/h/.claude/projects')).toBe('default');
  });

  it('uses the last dir name for other roots', () => {
    expect(profileNameFromRoot('/data/work')).toBe('work');
  });
});

describe('parseProfilesEnv', () => {
  it('parses name=dir pairs and expands ~', () => {
    expect(parseProfilesEnv('personal=~/.claude-personal, org=/abs/.claude', '/h')).toEqual([
      { name: 'personal', dir: '/h/.claude-personal' },
      { name: 'org', dir: '/abs/.claude' },
    ]);
  });

  it('derives a name for an entry without =', () => {
    expect(parseProfilesEnv('~/.claude-work', '/h')).toEqual([{ name: 'work', dir: '/h/.claude-work' }]);
  });
});

describe('resolveProfiles', () => {
  beforeEach(() => {
    delete process.env.CLAUDE_PROFILES;
  });

  it('builds roots from CLAUDE_PROFILES', () => {
    process.env.CLAUDE_PROFILES = 'personal=/h/.claude-personal,org=/h/.claude';
    expect(resolveProfiles().get('claude-code')).toEqual([
      { name: 'personal', root: '/h/.claude-personal/projects' },
      { name: 'org', root: '/h/.claude/projects' },
    ]);
  });

  it('falls back to the default root with a derived name', () => {
    expect(resolveProfiles().get('claude-code')).toEqual([
      { name: 'default', root: '/mock/home/.claude/projects' },
    ]);
  });

  it('makes repeated names unique', () => {
    process.env.CLAUDE_PROFILES = '/a/.claude,/b/.claude';
    expect(resolveProfiles().get('claude-code')?.map((p) => p.name)).toEqual(['default', 'default-2']);
  });
});
