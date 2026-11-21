import { describe, expect, it } from 'vitest';
import { claudeLiveSignals } from './live';

describe('claudeLiveSignals.describeTool', () => {
  it('gives family, server and input summary of an MCP tool', () => {
    expect(claudeLiveSignals.describeTool('mcp__claude_ai_Atlassian_MCP__get_issue', null)).toEqual({
      family: 'MCP',
      server: 'atlassian',
      input: 'get issue',
    });
  });

  it('summarizes a file tool by its file name and has no server', () => {
    expect(claudeLiveSignals.describeTool('Edit', '/repo/src/app.ts')).toEqual({
      family: 'Edit',
      server: undefined,
      input: 'app.ts',
    });
  });
});

describe('claudeLiveSignals.systemMarkers', () => {
  it('matches the system records the Claude parser writes', () => {
    expect(claudeLiveSignals.systemMarkers).toEqual({
      compaction: 'Context compacted',
      interrupted: '[Request interrupted',
    });
  });
});
