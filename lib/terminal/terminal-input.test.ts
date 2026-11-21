/**
 * Tests for the browser terminal's input path.
 *
 * WHY: claude must get the keys in the order they were typed, and Shift+Enter
 * must add a line instead of sending the prompt.
 */

import { describe, expect, it } from 'vitest'
import type { TerminalMessage } from '@/types/terminal'
import { createInputSender } from './input-sender'
import { browserKeepsKey, isCopyKey, overrideKeySequence, type KeyLike } from './keys'

/** A post that records messages and waits until the test releases it. */
function gatedPost() {
  const sent: TerminalMessage[] = []
  const gates: Array<() => void> = []
  const post = (message: TerminalMessage) => new Promise<void>((resolve) => {
    sent.push(message)
    gates.push(resolve)
  })
  const release = () => gates.shift()?.()
  return { sent, post, release }
}

describe('createInputSender', () => {
  it('joins keys typed during a POST and keeps their order', async () => {
    const { sent, post, release } = gatedPost()
    const sender = createInputSender(post)
    sender.input('a')
    sender.input('b')
    sender.input('c')
    release()
    await Promise.resolve()
    await Promise.resolve()
    release()
    await sender.idle()
    expect(sent).toEqual([{ type: 'input', data: 'a' }, { type: 'input', data: 'bc' }])
  })

  it('sends only the last size, before queued keys', async () => {
    const { sent, post, release } = gatedPost()
    const sender = createInputSender(post)
    sender.input('x')
    sender.resize(80, 24)
    sender.input('y')
    sender.resize(120, 40)
    for (let i = 0; i < 5; i++) {
      release()
      await new Promise((r) => setTimeout(r, 0))
    }
    await sender.idle()
    expect(sent).toEqual([
      { type: 'input', data: 'x' },
      { type: 'resize', cols: 120, rows: 40 },
      { type: 'input', data: 'y' },
    ])
  })

  it('splits a large paste', async () => {
    const sent: TerminalMessage[] = []
    const sender = createInputSender(async (m) => { sent.push(m) }, 4)
    sender.input('abcdefghij')
    await sender.idle()
    expect(sent.map((m) => (m.type === 'input' ? m.data : ''))).toEqual(['abcd', 'efgh', 'ij'])
  })

  it('goes on after a failed POST', async () => {
    let calls = 0
    const sender = createInputSender(async () => {
      calls += 1
      if (calls === 1) throw new Error('404')
    })
    sender.input('a')
    await sender.idle()
    sender.input('b')
    await sender.idle()
    expect(calls).toBe(2)
  })
})

const key = (over: Partial<KeyLike>): KeyLike => ({
  type: 'keydown', key: 'Enter', code: '', shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...over,
})

describe('overrideKeySequence', () => {
  it('sends Shift+Enter as Ctrl+J (newline in claude)', () => {
    expect(overrideKeySequence(key({ shiftKey: true }))).toBe('\n')
  })
  it('leaves Enter, Ctrl+Shift+Enter and other keys to xterm.js', () => {
    expect(overrideKeySequence(key({}))).toBeNull()
    expect(overrideKeySequence(key({ shiftKey: true, ctrlKey: true }))).toBeNull()
    expect(overrideKeySequence(key({ key: 'a', shiftKey: true }))).toBeNull()
  })
})

describe('browserKeepsKey', () => {
  it('gives F11 (full screen) to the browser', () => {
    expect(browserKeepsKey(key({ key: 'F11' }))).toBe(true)
  })
  it('gives other keys to the terminal', () => {
    expect(browserKeepsKey(key({ key: 'F10' }))).toBe(false)
    expect(browserKeepsKey(key({ key: 'Enter' }))).toBe(false)
  })
})

describe('isCopyKey', () => {
  const ctrlShift = { ctrlKey: true, shiftKey: true }
  it('is Ctrl+Shift+C, also with Caps Lock and with a non-Latin layout', () => {
    expect(isCopyKey(key({ ...ctrlShift, key: 'C', code: 'KeyC' }))).toBe(true)
    expect(isCopyKey(key({ ...ctrlShift, key: 'c', code: 'KeyC' }))).toBe(true)
    expect(isCopyKey(key({ ...ctrlShift, key: 'ב', code: 'KeyC' }))).toBe(true)
  })
  it('leaves Ctrl+C (the interrupt) and other keys to the terminal', () => {
    expect(isCopyKey(key({ ctrlKey: true, key: 'c', code: 'KeyC' }))).toBe(false)
    expect(isCopyKey(key({ ...ctrlShift, altKey: true, key: 'C', code: 'KeyC' }))).toBe(false)
    expect(isCopyKey(key({ ...ctrlShift, key: 'V', code: 'KeyV' }))).toBe(false)
  })
})
