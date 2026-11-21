/**
 * Claude Code Ingest Provider
 *
 * WHAT: Claude Code keeps one JSONL file per session in
 * `~/.claude/projects/<encoded-cwd>/<session-id>.jsonl`, with subagent files
 * in nested `subagents/` directories. The directory name is the session cwd
 * with every `/` replaced by `-`.
 *
 * WHY: all Claude-specific knowledge for discovery, project naming and
 * parsing sits here, behind the IngestProvider interface.
 */

import { discoverJsonlSources } from '../jsonl-discovery';
import type { IngestProvider } from '../types';
import { parseClaudeSession, parseClaudeSessionAppend } from './parser';
import { claudeProjectFromPath } from './project-path';
import { claudeSessionName } from './session-name';
import { claudeLiveSignals } from './live';

export { claudeProjectFromPath } from './project-path';

export const claudeCodeProvider: IngestProvider = {
  id: 'claude-code',
  displayName: 'Claude Code',
  parserVersion: 'parser-v1',
  dirs: {
    defaultDirs: ['.claude/projects'],
    profiles: { envVar: 'CLAUDE_PROFILES', subdir: 'projects' },
  },
  discover: (roots) => discoverJsonlSources('claude-code', roots),
  isSessionFile: (fileName) => fileName.endsWith('.jsonl'),
  projectFromPath: claudeProjectFromPath,
  sessionName: claudeSessionName,
  live: claudeLiveSignals,
  parseSession: (filePath, project) => parseClaudeSession(filePath, project),
  parseSessionAppend: (filePath, project, options) =>
    parseClaudeSessionAppend(filePath, project, options),
};
