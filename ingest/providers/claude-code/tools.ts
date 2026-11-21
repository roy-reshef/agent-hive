/**
 * Claude Code Tools
 *
 * WHAT: how Claude Code tool names map to the app's two tool groupings: the
 * stored category (tool_calls.category, set by the parser) and the Hive
 * family (what a bee holds), plus MCP server names and input summaries.
 *
 * WHY one module: both groupings key on Claude Code tool names. Teaching the
 * app a new Claude tool is one edit here.
 *
 * @module ingest/providers/claude-code/tools
 */

import * as path from 'path';
import type { ToolCategory } from '@/types/trace';
import type { ToolFamily } from '@/types/hive';
import { shortLine } from '../../text';

/**
 * Infer tool category from Claude Code tool name
 *
 * Claude tools: Bash, Read, Write, Edit, Grep, Glob, Task, NotebookEdit,
 * WebSearch, WebFetch, etc.
 *
 * @param name - Tool name
 * @returns ToolCategory for UI grouping
 */
export function inferClaudeToolCategory(name: string): ToolCategory {
  const lower = name.toLowerCase();
  if (lower === 'bash' || lower.includes('shell')) return 'Bash';
  if (lower === 'read') return 'Read';
  if (lower === 'write' || lower === 'edit' || lower === 'notebookedit') return 'Edit';
  if (lower === 'grep' || lower === 'glob') return 'Grep';
  if (lower === 'task') return 'Task';
  if (lower === 'agent') return 'Agent';
  return 'Other';
}

const FAMILIES: Record<string, ToolFamily> = {
  Bash: 'Shell', BashOutput: 'Shell', KillShell: 'Shell', KillBash: 'Shell',
  Edit: 'Edit', MultiEdit: 'Edit', Write: 'Edit', NotebookEdit: 'Edit',
  Read: 'Read', Grep: 'Read', Glob: 'Read', LS: 'Read', NotebookRead: 'Read',
  WebFetch: 'Web', WebSearch: 'Web',
  Skill: 'Skill',
  Task: 'Agent', Agent: 'Agent',
  AskUserQuestion: 'Ask',
};

/**
 * The family of a tool, which decides what the bee holds.
 *
 * @param toolName - Tool name as stored in tool_calls.name
 */
export function toolFamily(toolName: string): ToolFamily {
  if (toolName.startsWith('mcp__')) return 'MCP';
  return FAMILIES[toolName] ?? 'Other';
}

/**
 * Short MCP server name from an MCP tool name.
 *
 * WHY: tool names carry connector prefixes (`mcp__claude_ai_Atlassian_MCP__x`,
 * `mcp__plugin_aws-core_aws-mcp__x`). The Hive shows one flower per server,
 * so the same server must get the same short name.
 *
 * @param toolName - Tool name, such as `mcp__datadog__search_logs`
 * @returns The server (datadog, atlassian, aws), or undefined for a non-MCP tool
 */
export function mcpServerName(toolName: string): string | undefined {
  const match = /^mcp__(.+?)__/.exec(toolName);
  if (!match) return undefined;
  const server = match[1]
    .replace(/^claude_ai_/i, '')
    .replace(/^plugin_[^_]+_/i, '')
    .replace(/[_-]mcp$/i, '');
  return server.toLowerCase().replace(/_/g, '-');
}

/**
 * One-line summary of a tool's input, for name plates and the hive log.
 *
 * @param toolName - Tool name
 * @param hint     - The most telling input field (command, path, url, query,
 *                   skill or description), as the route extracts it
 */
export function toolInputSummary(toolName: string, hint: string | null | undefined): string {
  if (toolName.startsWith('mcp__')) {
    const action = toolName.replace(/^mcp__.+?__/, '').replace(/_/g, ' ');
    return shortLine(action);
  }
  if (!hint) return '';
  const family = toolFamily(toolName);
  if ((family === 'Edit' || family === 'Read') && hint.includes('/')) return path.basename(hint);
  if (family === 'Web' && /^https?:\/\//.test(hint)) {
    try {
      return new URL(hint).hostname;
    } catch {
      return shortLine(hint);
    }
  }
  return shortLine(hint);
}
