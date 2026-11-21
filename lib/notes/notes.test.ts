/**
 * Notes panel helper tests
 *
 * WHY: the saver must never lose the newest text and never send two saves
 * at once (out of order, the older text would win). Text added from the
 * terminal must not carry the terminal's padding spaces.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNoteSaver, type NoteSaveResult, type NoteSaveStatus } from './note-saver'
import { appendSelection } from './note-text'

describe('createNoteSaver', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  /** A saver whose saves wait until the test resolves them. */
  function setup(initial = '') {
    const statuses: NoteSaveStatus[] = []
    const pending: Array<{ body: string; resolve: (result: NoteSaveResult) => void }> = []
    const save = vi.fn((body: string) => new Promise<NoteSaveResult>((resolve) => pending.push({ body, resolve })))
    const saver = createNoteSaver({ initial, save, delayMs: 800, onStatus: (s) => statuses.push(s) })
    return { saver, save, pending, statuses }
  }

  it('saves once, after the delay since the last change', async () => {
    const { saver, save, pending, statuses } = setup()
    saver.change('a')
    await vi.advanceTimersByTimeAsync(500)
    saver.change('ab')
    await vi.advanceTimersByTimeAsync(799)
    expect(save).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(save).toHaveBeenCalledTimes(1)
    expect(pending[0].body).toBe('ab')
    pending[0].resolve('saved')
    await vi.runAllTimersAsync()
    expect(statuses.at(-1)).toBe('saved')
  })

  it('saves a change made during a save right after it, never two at once', async () => {
    const { saver, save, pending, statuses } = setup()
    saver.change('a')
    await vi.advanceTimersByTimeAsync(800)
    saver.change('ab')
    await vi.advanceTimersByTimeAsync(800)
    expect(save).toHaveBeenCalledTimes(1)

    pending[0].resolve('saved')
    await vi.advanceTimersByTimeAsync(0)
    expect(save).toHaveBeenCalledTimes(2)
    expect(pending[1].body).toBe('ab')
    pending[1].resolve('saved')
    await vi.runAllTimersAsync()
    expect(statuses.at(-1)).toBe('saved')
  })

  it('flush saves at once, and does nothing when the server has the text', async () => {
    const { saver, save, pending } = setup('same')
    await saver.flush()
    expect(save).not.toHaveBeenCalled()

    saver.change('new')
    const flushed = saver.flush()
    expect(save).toHaveBeenCalledWith('new')
    pending[0].resolve('saved')
    await flushed
  })

  it('shows a failed or too large save, and tries again on flush', async () => {
    const { saver, save, pending, statuses } = setup()
    saver.change('big')
    await vi.advanceTimersByTimeAsync(800)
    pending[0].resolve('too_large')
    await vi.advanceTimersByTimeAsync(0)
    expect(statuses.at(-1)).toBe('too_large')

    const flushed = saver.flush()
    expect(save).toHaveBeenCalledTimes(2)
    pending[1].resolve('saved')
    await flushed
    expect(statuses.at(-1)).toBe('saved')
  })

  it('counts a thrown save as failed', async () => {
    const statuses: NoteSaveStatus[] = []
    const saver = createNoteSaver({
      initial: '',
      save: () => Promise.reject(new Error('offline')),
      delayMs: 800,
      onStatus: (s) => statuses.push(s),
    })
    saver.change('x')
    await saver.flush()
    expect(statuses.at(-1)).toBe('failed')
  })
})

describe('appendSelection', () => {
  it('cuts the terminal padding and ends with a line break', () => {
    expect(appendSelection('', '  ls -la   \n\nfoo  \n\n')).toBe('  ls -la\n\nfoo\n')
  })

  it('starts on a new line after existing text', () => {
    expect(appendSelection('memo', 'out')).toBe('memo\nout\n')
    expect(appendSelection('memo\n', 'out')).toBe('memo\nout\n')
  })

  it('keeps the note when the selection holds no text', () => {
    expect(appendSelection('memo', '   \n  ')).toBe('memo')
  })

  it('turns Windows line breaks into plain ones', () => {
    expect(appendSelection('', 'a\r\nb')).toBe('a\nb\n')
  })
})
