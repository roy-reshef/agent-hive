/**
 * URL detection for the replay.
 *
 * WHY: a missed URL is not clickable, and a URL that takes trailing
 * punctuation or a closing bracket opens a wrong page.
 */

import { describe, expect, it } from 'vitest'
import { isWebLink, splitUrls } from './links'

describe('splitUrls', () => {
  it('keeps text without a URL as one plain piece', () => {
    expect(splitUrls('agenthive serve')).toEqual([{ text: 'agenthive serve' }])
    expect(splitUrls('')).toEqual([{ text: '' }])
  })

  it('finds a URL that is the whole text', () => {
    expect(splitUrls('http://127.0.0.1:3030')).toEqual([{ text: 'http://127.0.0.1:3030', url: 'http://127.0.0.1:3030' }])
  })

  it('splits text around URLs', () => {
    expect(splitUrls('curl https://a.dev/x?y=1 && open http://b.dev')).toEqual([
      { text: 'curl ' },
      { text: 'https://a.dev/x?y=1', url: 'https://a.dev/x?y=1' },
      { text: ' && open ' },
      { text: 'http://b.dev', url: 'http://b.dev' },
    ])
  })

  it('leaves trailing punctuation, brackets and quotes out of the URL', () => {
    expect(splitUrls('(see https://a.dev/p).')[1]).toEqual({ text: 'https://a.dev/p', url: 'https://a.dev/p' })
    expect(splitUrls('"https://a.dev/p",')[1]).toEqual({ text: 'https://a.dev/p', url: 'https://a.dev/p' })
  })

  it('does not take a bare domain or another scheme', () => {
    expect(splitUrls('github.com/x and ftp://a.dev')).toEqual([{ text: 'github.com/x and ftp://a.dev' }])
  })
})

describe('isWebLink', () => {
  it('is true only for http and https targets', () => {
    expect(isWebLink('https://a.dev')).toBe(true)
    expect(isWebLink('HTTP://a.dev')).toBe(true)
    expect(isWebLink('lib/foo.ts')).toBe(false)
    expect(isWebLink('#section')).toBe(false)
    expect(isWebLink(undefined)).toBe(false)
  })
})
