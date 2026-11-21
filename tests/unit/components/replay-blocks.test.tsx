// @vitest-environment jsdom

import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import claudeDefinition from '@/lib/agent-tools/claude-code/definition'

import { ToolBlock, extractCommand } from '@/components/replay/tool-block'
import { SkillBlock } from '@/components/replay/skill-block'
import { SubagentBlock } from '@/components/replay/subagent-block'
import { ThinkingBlock } from '@/components/replay/thinking-block'
import { InjectedContextBlock, sentenceCaseTag } from '@/components/replay/injected-context-block'
import { TurnCard } from '@/components/replay/turn-card'
import type { TraceToolCall, TraceTurn } from '@/types/trace'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}))

vi.mock('@/lib/agent-tools/client-hooks', () => ({
  useAgentTool: () => ({ toolId: 'claude-code', definition: claudeDefinition, href: (path: string) => `/claude-code${path}` }),
  useSessionTurns: () => ({ turns: [], loading: false, error: null }),
}))

function makeTool(overrides: Partial<TraceToolCall> = {}): TraceToolCall {
  return {
    type: 'tool_call',
    id: 'tool-1',
    name: 'Bash',
    category: 'Bash',
    inputJson: JSON.stringify({ command: 'docker images | grep agent-hive' }),
    resultEvents: [{ type: 'result_event', content: 'agent-hive latest', isPartial: false }],
    status: 'success',
    ...overrides,
  }
}

afterEach(() => {
  cleanup()
})

describe('extractCommand', () => {
  it('returns the command input of a shell call', () => {
    expect(extractCommand(makeTool())).toBe('docker images | grep agent-hive')
  })

  it('returns an empty string when there is no command or the input is not JSON', () => {
    expect(extractCommand(makeTool({ inputJson: JSON.stringify({ file_path: '/a/b.ts' }) }))).toBe('')
    expect(extractCommand(makeTool({ inputJson: JSON.stringify({ command: 42 }) }))).toBe('')
    expect(extractCommand(makeTool({ inputJson: 'not json' }))).toBe('')
  })
})

describe('sentenceCaseTag', () => {
  it('turns a tag name into a sentence-case label', () => {
    expect(sentenceCaseTag('local-command-stdout')).toBe('Local command stdout')
    expect(sentenceCaseTag('COMMAND_NAME')).toBe('Command name')
    expect(sentenceCaseTag('x')).toBe('X')
  })
})

describe('ToolBlock', () => {
  it('shows the kind pill and the command, without repeating the tool name', () => {
    const { container } = render(<ToolBlock tool={makeTool()} />)

    expect(screen.getByText('Bash')).toHaveClass('activity-row-kind')
    expect(screen.getAllByText('Bash')).toHaveLength(1)
    expect(screen.getByText('docker images | grep agent-hive')).toHaveClass('activity-row-target', 'mono')
    expect(container.querySelector('.activity-row-dot')).toHaveStyle({ '--c': 'var(--status-success)' })
  })

  it('shows the tool name next to the pill when it differs from the kind, and the file relative to the project', () => {
    render(
      <ToolBlock
        tool={makeTool({
          name: 'Write',
          category: 'Edit',
          inputJson: JSON.stringify({ file_path: '/repo/src/app.ts', content: 'x' }),
        })}
        projectPath="/repo"
      />,
    )

    expect(screen.getByText('Edit')).toHaveClass('activity-row-kind')
    expect(screen.getByText('Write')).toHaveClass('activity-row-name')
    expect(screen.getByText('src/app.ts')).toHaveAttribute('title', '/repo/src/app.ts')
  })

  it('marks a pending call with a pulsing dot and an error call with the error row', () => {
    const { container, rerender } = render(<ToolBlock tool={makeTool({ status: 'pending' })} />)
    expect(container.querySelector('.activity-row-dot')).toHaveClass('is-pending')

    rerender(<ToolBlock tool={makeTool({ status: 'error', error: 'exit 1' })} />)
    expect(container.querySelector('.activity-row')).toHaveClass('is-error')
  })

  it('expands to Input and Result panels and collapses again', () => {
    render(<ToolBlock tool={makeTool()} />)

    const head = screen.getAllByRole('button')[0]
    fireEvent.click(head)
    expect(screen.getByText('Input')).toBeInTheDocument()
    expect(screen.getByText('Result')).toBeInTheDocument()
    expect(screen.getByText(/agent-hive latest/)).toHaveClass('activity-row-pre')

    fireEvent.click(head)
    expect(screen.queryByText('Input')).toBeNull()
  })

  it('offers Expand for a long input', () => {
    const longInput = JSON.stringify({ command: 'x', lines: Array.from({ length: 12 }, (_, i) => `line ${i}`) })
    render(<ToolBlock tool={makeTool({ inputJson: longInput })} />)

    fireEvent.click(screen.getAllByRole('button')[0])
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }))
    expect(screen.getByRole('button', { name: 'Collapse' })).toBeInTheDocument()
  })
})

describe('other activity blocks', () => {
  it('labels skill and subagent rows with sentence-case kind pills', () => {
    render(
      <>
        <SkillBlock skill={{ type: 'skill_use', name: 'dataviz', inputSummary: 'chart', status: 'success' }} />
        <SubagentBlock
          subagent={{
            type: 'subagent_link',
            subagentSessionId: 'agent-1234567890abcdef',
            subagentSource: 'claude-code',
            relationship: 'spawned',
          }}
          parentTurnIndex={0}
        />
      </>,
    )

    expect(screen.getByText('Skill')).toHaveClass('activity-row-kind', 'is-skill')
    expect(screen.getByText('Agent')).toHaveClass('activity-row-kind', 'is-agent')

    fireEvent.click(screen.getByText('Subagent'))
    expect(screen.getByRole('button', { name: 'Load subagent' })).toHaveClass('btn')
  })

  it('renders thinking and injected context as soft blocks with their accent class', () => {
    const { container } = render(
      <>
        <ThinkingBlock thinking={{ type: 'thinking', content: 'Let me check the image first.', isRedacted: false }} />
        <InjectedContextBlock part={{ tagName: 'system-reminder', content: 'Be concise.' }} />
      </>,
    )

    expect(container.querySelector('.event-block.is-thinking')).toHaveTextContent('Thinking')
    expect(container.querySelector('.event-block.is-warning')).toHaveTextContent('System reminder')
  })
})

describe('TurnCard (nested subagent turn)', () => {
  it('expands to You and Claude messages, with a tool count chip and a Truncated footer', () => {
    const source = { sourceType: 'claude-code', sourceFile: 'a.jsonl' } as const
    const turn: TraceTurn = {
      id: 'nested-turn-1',
      sessionId: 'agent-1',
      index: 0,
      userMessage: { id: 'u', ordinal: 0, role: 'user', content: 'Find the entrypoint', sourceMetadata: source },
      assistantMessages: [{ id: 'a', ordinal: 1, role: 'assistant', content: 'Found it.', sourceMetadata: source }],
      activities: [makeTool({ messageOrdinal: 1 })],
      startedAt: null,
      endedAt: null,
      durationMs: 1200,
      isTruncated: true,
    }
    const { container } = render(<TurnCard turn={turn} />)

    expect(container.querySelector('.turn-card-badge')).toHaveTextContent('1')
    fireEvent.click(screen.getByText('Find the entrypoint'))

    expect(screen.getByText('You')).toHaveClass('turn-card-role', 'is-user')
    expect(screen.getByText('Claude')).toHaveClass('turn-card-role', 'is-asst')
    expect(screen.getByText('Truncated')).toHaveClass('turn-card-truncated')
  })

  it('renders the open main-replay card for the thread variant, and reports a click as focus', () => {
    const source = { sourceType: 'claude-code', sourceFile: 'a.jsonl' } as const
    const turn: TraceTurn = {
      id: 'turn-3',
      sessionId: 's-1',
      index: 2,
      userMessage: { id: 'u', ordinal: 0, role: 'user', content: 'Ship it', sourceMetadata: source },
      assistantMessages: [{ id: 'a', ordinal: 1, role: 'assistant', content: 'Shipped.', sourceMetadata: source }],
      activities: [],
      startedAt: null,
      endedAt: null,
      durationMs: 1200,
    }
    const onFocus = vi.fn()
    const { container } = render(<TurnCard variant="thread" turn={turn} focused onFocus={onFocus} />)

    const card = container.querySelector('article.trace-turn')!
    expect(card).toHaveClass('is-focused')
    expect(card.querySelector('.trace-turn-num')).toHaveTextContent('03')
    expect(screen.getByText('Claude')).toHaveClass('trace-turn-role', 'is-asst')
    expect(screen.getByText('Shipped.')).toBeInTheDocument()
    fireEvent.click(card)
    expect(onFocus).toHaveBeenCalled()
  })
})
