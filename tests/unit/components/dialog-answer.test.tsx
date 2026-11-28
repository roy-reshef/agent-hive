// @vitest-environment jsdom

/**
 * Dialog answer tests
 *
 * WHY: a press here types into a running agent. The block must send the
 * signature of the dialog it shows, only the key of the option you pressed,
 * your text only with the text option, and show ingest's reason when nothing
 * was typed.
 */

import Link from 'next/link'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DialogAnswer, SENT_HOLD_MS } from '@/components/hive/dialog-answer'
import type { DialogView } from '@/types/hive'

const permission: DialogView = {
  kind: 'permission',
  text: 'Bash command\n  npm test\nDo you want to proceed?',
  options: [{ key: '1', label: 'Yes' }, { key: '2', label: "Yes, and don't ask again for npm test" }, { key: '3', label: 'No' }],
  textKey: '3',
  answerable: true,
  signature: '0123456789abcdef',
}
const question: DialogView = {
  kind: 'question',
  text: 'Which color do you like?',
  options: [{ key: '1', label: 'Red', detail: 'Warm color' }, { key: '2', label: 'Blue' }],
  textKey: '3',
  answerable: true,
  signature: 'fedcba9876543210',
}

const renderBlock = (dialog: DialogView) =>
  render(<DialogAnswer toolId="claude-code" sessionId="s 1" dialog={dialog} link={<Link href="/t">Open terminal</Link>} />)

describe('DialogAnswer', () => {
  let fetchSpy: ReturnType<typeof vi.fn<(url: string, init?: RequestInit) => Promise<Response>>>

  beforeEach(() => {
    fetchSpy = vi.fn(async () => Response.json({ sent: true }))
    vi.stubGlobal('fetch', fetchSpy)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('shows the dialog text and one button for each option, with its number', () => {
    const { container } = renderBlock(permission)
    expect(container.querySelector('.dialog-answer-text')?.textContent).toBe(permission.text)
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual([
      '1. Yes', "2. Yes, and don't ask again for npm test", '3. No', 'Send',
    ])
    expect(screen.getByRole('link', { name: 'Open terminal' })).toBeTruthy()
  })

  it('sends the signature and the key of the pressed option, then says Sent', async () => {
    renderBlock(permission)
    fireEvent.click(screen.getByRole('button', { name: '1. Yes' }))
    await waitFor(() => expect(screen.getByText('Sent')).toBeTruthy())
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe('/api/agent-tools/claude-code/sessions/s%201/answer')
    expect(JSON.parse(String(init?.body))).toEqual({ signature: permission.signature, key: '1' })
    expect((screen.getByRole('button', { name: '3. No' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('sends your own text with the text option, and only a non-empty line', async () => {
    renderBlock(question)
    const send = screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement
    expect(send.disabled).toBe(true)
    fireEvent.change(screen.getByRole('textbox', { name: 'Your own answer' }), { target: { value: 'Green, it is calm' } })
    expect(send.disabled).toBe(false)
    fireEvent.click(send)
    await waitFor(() => expect(screen.getByText('Sent')).toBeTruthy())
    expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body))).toEqual({ signature: question.signature, key: '3', text: 'Green, it is calm' })
  })

  it('asks a permission prompt for the reason of No, and shows a choice description', () => {
    renderBlock(permission)
    expect(screen.getByRole('textbox', { name: 'No, and tell Claude what to do instead' })).toBeTruthy()
    cleanup()
    renderBlock(question)
    expect(screen.getByRole('button', { name: /1\. Red/ }).textContent).toBe('1. RedWarm color')
  })

  it("shows ingest's reason and lets you answer again", async () => {
    fetchSpy.mockResolvedValue(Response.json({ error: 'The dialog changed. Look at it again, then answer.' }, { status: 409 }))
    renderBlock(permission)
    fireEvent.click(screen.getByRole('button', { name: '1. Yes' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('The dialog changed. Look at it again, then answer.'))
    expect((screen.getByRole('button', { name: '1. Yes' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('lets you answer again when the dialog does not close after Sent', async () => {
    vi.useFakeTimers()
    renderBlock(permission)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '1. Yes' })) })
    expect(screen.getByText('Sent')).toBeTruthy()
    await act(async () => { vi.advanceTimersByTime(SENT_HOLD_MS) })
    expect(screen.queryByText('Sent')).toBeNull()
    expect((screen.getByRole('button', { name: '1. Yes' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('has no buttons for a dialog it cannot answer, only the text and the link', () => {
    renderBlock({ ...question, answerable: false })
    expect(screen.queryAllByRole('button')).toEqual([])
    expect(screen.getByText(/Answer it in its terminal/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Open terminal' })).toBeTruthy()
  })
})
