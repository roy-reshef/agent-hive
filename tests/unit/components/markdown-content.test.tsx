// @vitest-environment jsdom
/**
 * Links in the replay text.
 *
 * WHY: URLs must be clickable wherever claude writes them (text or inline
 * code), and web links must open in a new tab so the session page stays open.
 */

import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { MarkdownContent } from '@/components/replay/markdown-content'

/** The links that a markdown text renders, as [text, href, target]. */
function links(content: string, searchQuery?: string): [string, string | null, string | null][] {
  const { container } = render(<MarkdownContent content={content} searchQuery={searchQuery} />)
  return [...container.querySelectorAll('a')].map((a) => [a.textContent ?? '', a.getAttribute('href'), a.getAttribute('target')])
}

describe('MarkdownContent links', () => {
  afterEach(() => {
    cleanup()
  })

  it('opens a bare URL in a new tab', () => {
    expect(links('open https://a.dev/x now')).toEqual([['https://a.dev/x', 'https://a.dev/x', '_blank']])
  })

  it('links a URL inside inline code, in a new tab', () => {
    const { container } = render(<MarkdownContent content="run `curl http://127.0.0.1:3030/health` now" />)
    const link = container.querySelector('code a')
    expect(link?.getAttribute('href')).toBe('http://127.0.0.1:3030/health')
    expect(link?.getAttribute('target')).toBe('_blank')
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer')
    expect(container.querySelector('code')?.textContent).toBe('curl http://127.0.0.1:3030/health')
  })

  it('keeps a code block as it is', () => {
    expect(links('```\ncurl https://a.dev\n```')).toEqual([])
  })

  it('opens a markdown web link in a new tab, also while searching', () => {
    expect(links('[docs](https://a.dev/docs)')).toEqual([['docs', 'https://a.dev/docs', '_blank']])
    expect(links('[docs](https://a.dev/docs)', 'doc')).toEqual([['docs', 'https://a.dev/docs', '_blank']])
  })

  it('keeps a relative link in the same tab', () => {
    expect(links('[file](lib/foo.ts)')).toEqual([['file', 'lib/foo.ts', null]])
  })
})
