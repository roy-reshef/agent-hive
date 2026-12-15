import { describe, it, expect, beforeEach, vi } from 'vitest';

// Mock os.homedir for predictable test behavior
vi.mock('os', () => ({
  default: {
    homedir: () => '/mock/home/user',
  },
  homedir: () => '/mock/home/user',
}));

// Mock fs/promises for deterministic file system tests
const mockAccess = vi.fn();
const mockReaddir = vi.fn();
const dirent = (name: string, kind: 'file' | 'dir') => ({
  name,
  isFile: () => kind === 'file',
  isDirectory: () => kind === 'dir',
});

vi.mock('fs/promises', () => ({
  default: {
    access: (...args: unknown[]) => mockAccess(...args),
    readdir: (...args: unknown[]) => mockReaddir(...args),
  },
  access: (...args: unknown[]) => mockAccess(...args),
  readdir: (...args: unknown[]) => mockReaddir(...args),
}));

// Mock ingest/config to return predictable toolDirs
vi.mock('@/ingest/config', () => ({
  getConfig: () => ({
    toolDirs: new Map([
      ['claude-code', ['/mock/home/user/.claude/projects']],
    ]),
  }),
}));

import { claudeCodeProvider } from '@/ingest/providers/claude-code';
import {
  discoverSources,
  type DiscoveredSource,
} from '@/ingest/sync/sources';

describe('Claude Code Source Discovery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('discoverSources', () => {
    it('should return DiscoveredSource[] with type claude-code', async () => {
      mockAccess.mockResolvedValue(undefined);
      mockReaddir.mockResolvedValue(['session1.jsonl', 'session2.jsonl', 'other.txt']);

      const sources = await discoverSources('claude-code');

      expect(Array.isArray(sources)).toBe(true);
      expect(sources.length).toBeGreaterThan(0);
      expect(sources[0].type).toBe('claude-code');
    });

    it('should use dirs from config when no dirs param', async () => {
      mockAccess.mockResolvedValue(undefined);
      mockReaddir.mockResolvedValue(['session1.jsonl']);

      await discoverSources('claude-code');

      expect(mockAccess).toHaveBeenCalled();
      const accessedPath = mockAccess.mock.calls[0][0];
      expect(accessedPath).toContain('.claude');
      expect(accessedPath).toContain('projects');
    });

    it('provider discover scans the roots it is given', async () => {
      mockAccess.mockResolvedValue(undefined);
      mockReaddir.mockResolvedValue(['session1.jsonl']);

      await claudeCodeProvider.discover(['/custom/claude/sessions']);

      expect(mockAccess.mock.calls[0][0]).toBe('/custom/claude/sessions');
    });

    it('should filter to only .jsonl files', async () => {
      mockAccess.mockResolvedValue(undefined);
      mockReaddir.mockResolvedValue([
        'session1.jsonl',
        'session2.jsonl',
        'readme.md',
        '.DS_Store',
        'config.json',
      ]);

      const sources = await discoverSources('claude-code');

      expect(sources[0].sessionCount).toBe(2);
    });

    it('should handle missing directory gracefully', async () => {
      mockAccess.mockRejectedValue(new Error('ENOENT: no such file or directory'));

      const sources = await discoverSources('claude-code');

      expect(sources.length).toBe(1);
      expect(sources[0].type).toBe('claude-code');
      expect(sources[0].error).toBeDefined();
      expect(sources[0].sessionCount).toBe(0);
    });

    it('should handle read errors gracefully', async () => {
      mockAccess.mockResolvedValue(undefined);
      mockReaddir.mockRejectedValue(new Error('EACCES: permission denied'));

      const sources = await discoverSources('claude-code');

      expect(sources.length).toBe(1);
      expect(sources[0].error).toBeDefined();
      expect(sources[0].sessionCount).toBe(0);
    });

    it('should report sessionCount matching number of .jsonl files', async () => {
      mockAccess.mockResolvedValue(undefined);
      mockReaddir.mockResolvedValue([
        's1.jsonl', 's2.jsonl', 's3.jsonl',
        's4.jsonl', 's5.jsonl',
      ]);

      const sources = await discoverSources('claude-code');

      expect(sources[0].sessionCount).toBe(5);
    });

    it('should discover nested project and subagent session directories', async () => {
      mockAccess.mockResolvedValue(undefined);
      mockReaddir.mockImplementation(async (path: string) => {
        if (path === '/mock/home/user/.claude/projects') {
          return [dirent('project-a', 'dir')];
        }
        if (path === '/mock/home/user/.claude/projects/project-a') {
          return [
            dirent('main.jsonl', 'file'),
            dirent('notes.txt', 'file'),
            dirent('subagents', 'dir'),
          ];
        }
        if (path === '/mock/home/user/.claude/projects/project-a/subagents') {
          return [dirent('agent-1.jsonl', 'file'), dirent('agent-2.jsonl', 'file')];
        }
        return [];
      });

      const sources = await discoverSources('claude-code');

      expect(sources).toEqual([
        {
          type: 'claude-code',
          path: '/mock/home/user/.claude/projects/project-a',
          sessionCount: 1,
        },
        {
          type: 'claude-code',
          path: '/mock/home/user/.claude/projects/project-a/subagents',
          sessionCount: 2,
        },
      ]);
    });
  });
});
