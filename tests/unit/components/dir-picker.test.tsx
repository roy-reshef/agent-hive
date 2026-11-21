// @vitest-environment jsdom

/**
 * Folder browser tests (components/terminal/dir-picker.tsx).
 *
 * WHY: the box must list the right folder, a click or Enter must go into a
 * folder, a path part must go up, Tab must complete, and the list must ask
 * the BFF again only when the folder changes.
 */

import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DirPicker } from '@/components/terminal/dir-picker'

/** A fake BFF: ~/dev holds three folders, /nope does not exist, all else is empty. */
function stubDirs() {
  const fetchSpy = vi.fn(async (url: string) => {
    const folder = new URL(url, 'http://x').searchParams.get('path')
    if (folder === '~/dev') {
      return Response.json({ dir: '/h/dev', parent: '/h', home: '/h', dirs: ['agent-hive', 'agents-lab', 'web'], truncated: false })
    }
    if (folder === '/nope') return Response.json({ error: 'No such directory: /nope' }, { status: 404 })
    return Response.json({ dir: '/h/dev/web', parent: '/h/dev', home: '/h', dirs: [], truncated: false })
  })
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

/** The folders the BFF was asked for, in order. */
const asked = (fetchSpy: ReturnType<typeof stubDirs>) =>
  fetchSpy.mock.calls.map(([url]) => new URL(String(url), 'http://x').searchParams.get('path'))

/** The picker with its own box state, as the dialog holds it. */
function Picker({ start, recent = [] }: { start: string; recent?: string[] }) {
  const [value, setValue] = useState<string | null>(null)
  return <DirPicker toolId="claude-code" value={value ?? start} typed={value !== null} recent={recent} onChange={setValue} />
}

const box = () => screen.getByRole('combobox', { name: 'Directory' })
const rowNames = () => screen.queryAllByRole('option').map((row) => row.textContent)

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('DirPicker', () => {
  it('lists the folders in the box folder, and goes into one on a click', async () => {
    const fetchSpy = stubDirs()
    render(<Picker start="~/dev/" />)
    await waitFor(() => expect(rowNames()).toEqual(['agent-hive', 'agents-lab', 'web']))
    expect(screen.getByRole('group', { name: 'Folders in dev' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('option', { name: 'web' }))
    expect(box()).toHaveValue('~/dev/web/')
    await waitFor(() => expect(screen.getByText('No folders here')).toBeInTheDocument())
    expect(asked(fetchSpy)).toEqual(['~/dev', '~/dev/web'])
  })

  it('narrows the list as you type a name, without asking again', async () => {
    const fetchSpy = stubDirs()
    render(<Picker start="~/dev/" />)
    await waitFor(() => expect(rowNames()).toHaveLength(3))

    fireEvent.change(box(), { target: { value: '~/dev/lab' } })
    expect(rowNames()).toEqual(['agents-lab'])
    fireEvent.change(box(), { target: { value: '~/dev/zz' } })
    expect(screen.getByText('No folder here fits "zz"')).toBeInTheDocument()
    expect(asked(fetchSpy)).toEqual(['~/dev'])
  })

  it('completes the name on Tab', async () => {
    stubDirs()
    render(<Picker start="~/dev/w" />)
    await waitFor(() => expect(rowNames()).toEqual(['web']))
    fireEvent.keyDown(box(), { key: 'Tab' })
    expect(box()).toHaveValue('~/dev/web/')
  })

  it('selects a row with the arrow keys and goes into it on Enter', async () => {
    stubDirs()
    render(<Picker start="~/dev/" />)
    await waitFor(() => expect(rowNames()).toHaveLength(3))
    fireEvent.keyDown(box(), { key: 'ArrowDown' })
    fireEvent.keyDown(box(), { key: 'ArrowDown' })
    expect(screen.getByRole('option', { name: 'agents-lab' })).toHaveAttribute('aria-selected', 'true')
    expect(box()).toHaveAttribute('aria-activedescendant', screen.getByRole('option', { name: 'agents-lab' }).id)
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect(box()).toHaveValue('~/dev/agents-lab/')
  })

  it('goes up with a path part', async () => {
    stubDirs()
    render(<Picker start="~/dev/" />)
    const path = await screen.findByRole('navigation', { name: 'Path' })
    expect(path).toHaveTextContent('~/dev')
    fireEvent.click(screen.getByRole('button', { name: '~' }))
    expect(box()).toHaveValue('~/')
  })

  it('shows the recent folders first until you type, and picks one', async () => {
    stubDirs()
    render(<Picker start="~/dev/" recent={['/h/dev/agent-hive', '/srv/api']} />)
    await waitFor(() => expect(rowNames()).toEqual(['~/dev/agent-hive', '/srv/api', 'agent-hive', 'agents-lab', 'web']))
    fireEvent.click(screen.getByRole('option', { name: '/srv/api' }))
    expect(box()).toHaveValue('/srv/api/')
  })

  it('hides the recent folders while you type, and shows them again for an empty box', async () => {
    stubDirs()
    render(<Picker start="~/dev/" recent={['/h/dev/agent-hive']} />)
    await waitFor(() => expect(rowNames()).toHaveLength(4))
    fireEvent.change(box(), { target: { value: '~/dev/a' } })
    expect(rowNames()).toEqual(['agent-hive', 'agents-lab'])
    fireEvent.change(box(), { target: { value: '' } })
    expect(rowNames()[0]).toBe('~/dev/agent-hive')
  })

  it("shows ingest's reason when a folder cannot be listed", async () => {
    stubDirs()
    render(<Picker start="/nope/" />)
    expect(await screen.findByText('No such directory: /nope')).toBeInTheDocument()
  })
})
