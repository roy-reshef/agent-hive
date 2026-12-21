// @vitest-environment jsdom

/**
 * Folder browser tests (components/terminal/dir-picker.tsx).
 *
 * WHY: you pick with the mouse where claude starts. A click must select, a
 * double click must open, Back, Forward, Up, the places and the path parts
 * must go to the right folder, and "New folder" must create one there. No key
 * of the browser may start claude or close the dialog by mistake.
 */

import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DirPicker } from '@/components/terminal/dir-picker'
import { firstState } from '@/lib/terminal/dir-picker'

/** A fake BFF with a small folder tree; POST adds a folder to it. */
function stubDirs() {
  const tree: Record<string, string[]> = {
    '/': ['h', 'srv'],
    '/h': ['dev'],
    '/h/dev': ['agent-hive', 'agents-lab', 'web'],
    '/h/dev/web': [],
    '/srv': ['api'],
  }
  const absolute = (folder: string) => folder.replace(/^~/, '/h')
  const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const { path, name } = JSON.parse(String(init.body)) as { path: string; name: string }
      const names = tree[absolute(path)]
      if (names.includes(name)) return Response.json({ error: `"${name}" already exists` }, { status: 409 })
      tree[absolute(path)] = [...names, name].sort()
      return Response.json({ name }, { status: 201 })
    }
    const dir = absolute(new URL(url, 'http://x').searchParams.get('path') ?? '')
    if (!tree[dir]) return Response.json({ error: `No such directory: ${dir}` }, { status: 404 })
    const parent = dir === '/' ? null : dir.slice(0, dir.lastIndexOf('/')) || '/'
    return Response.json({ dir, parent, home: '/h', dirs: tree[dir], truncated: false })
  })
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

/** The picker with its own state in a form, as the dialog holds it. */
function Picker({ start, recent = [], onSubmit }: { start?: string; recent?: string[]; onSubmit?: () => void }) {
  const [state, setState] = useState(() => firstState(start))
  return (
    <form onSubmit={(event) => { event.preventDefault(); onSubmit?.() }}>
      <DirPicker toolId="claude-code" state={state} recent={recent} onMove={setState} />
      <button type="submit">Start</button>
    </form>
  )
}

const tiles = () => screen.queryAllByRole('option').map((tile) => tile.textContent)
const tile = (name: string) => screen.getByRole('option', { name })
const button = (name: string) => screen.getByRole('button', { name })
const chosen = () => screen.getByText(/^Start in/).textContent
const grid = () => screen.getByRole('listbox', { name: 'Folders' })

/** Render the picker with /h/dev open and "web" selected in it. */
async function openDev(props: Partial<Parameters<typeof Picker>[0]> = {}) {
  const fetchSpy = stubDirs()
  render(<Picker start="/h/dev/web" {...props} />)
  await waitFor(() => expect(tiles()).toEqual(['agent-hive', 'agents-lab', 'web']))
  return fetchSpy
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('DirPicker with the mouse', () => {
  it('opens with the newest folder selected among its siblings', async () => {
    await openDev()
    expect(tile('web')).toHaveAttribute('aria-selected', 'true')
    expect(chosen()).toBe('Start in ~/dev/web')
  })

  it('selects a folder on a click, and none on a click on empty space', async () => {
    await openDev()
    fireEvent.click(tile('agents-lab'))
    expect(tile('agents-lab')).toHaveAttribute('aria-selected', 'true')
    expect(tile('web')).toHaveAttribute('aria-selected', 'false')
    expect(chosen()).toBe('Start in ~/dev/agents-lab')
    fireEvent.click(grid())
    expect(chosen()).toBe('Start in ~/dev')
  })

  it('opens a folder on a double click, and goes back, forward and up', async () => {
    await openDev()
    expect(button('Back')).toBeDisabled()
    fireEvent.doubleClick(tile('web'))
    expect(await screen.findByText('No folders here')).toBeInTheDocument()
    expect(chosen()).toBe('Start in ~/dev/web')

    fireEvent.click(button('Back'))
    await waitFor(() => expect(tiles()).toHaveLength(3))
    expect(chosen()).toBe('Start in ~/dev')
    fireEvent.click(button('Forward'))
    expect(chosen()).toBe('Start in ~/dev/web')
    expect(button('Forward')).toBeDisabled()

    await waitFor(() => expect(button('Up')).toBeEnabled())
    fireEvent.click(button('Up'))
    expect(chosen()).toBe('Start in ~/dev')
  })

  it('goes to a path part', async () => {
    await openDev()
    const path = screen.getByRole('navigation', { name: 'Path' })
    expect(path).toHaveTextContent('~dev')
    fireEvent.click(within(path).getByRole('button', { name: '~' }))
    await waitFor(() => expect(tiles()).toEqual(['dev']))
    expect(chosen()).toBe('Start in ~')
  })

  it('goes to a place: home, root or a recent folder', async () => {
    await openDev({ recent: ['/h/dev/web', '/srv/api'] })
    const places = screen.getByRole('group', { name: 'Places' })
    fireEvent.click(within(places).getByText('Root'))
    await waitFor(() => expect(tiles()).toEqual(['h', 'srv']))
    // Up has no folder above the root.
    expect(button('Up')).toBeDisabled()
    fireEvent.click(within(places).getByText('api'))
    expect(chosen()).toBe('Start in /srv/api')
    fireEvent.click(within(places).getByText('Home'))
    expect(chosen()).toBe('Start in ~')
  })
})

describe('DirPicker: New folder', () => {
  it('creates a folder in the open folder and selects it', async () => {
    const fetchSpy = await openDev()
    fireEvent.click(button('New folder'))
    fireEvent.change(screen.getByRole('textbox', { name: 'Name of the new folder' }), { target: { value: 'my-app' } })
    fireEvent.click(button('Create'))
    await waitFor(() => expect(tiles()).toEqual(['agent-hive', 'agents-lab', 'my-app', 'web']))
    expect(tile('my-app')).toHaveAttribute('aria-selected', 'true')
    expect(chosen()).toBe('Start in ~/dev/my-app')
    expect(screen.queryByRole('textbox', { name: 'Name of the new folder' })).not.toBeInTheDocument()
    const post = fetchSpy.mock.calls.find(([, init]) => init?.method === 'POST')
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({ path: '/h/dev', name: 'my-app' })
  })

  it('creates on Enter without starting claude, and shows why a name is refused', async () => {
    const onSubmit = vi.fn()
    await openDev({ onSubmit })
    fireEvent.click(button('New folder'))
    const name = screen.getByRole('textbox', { name: 'Name of the new folder' })
    fireEvent.change(name, { target: { value: 'web' } })
    // fireEvent returns false when the handler prevented the default: the form is not sent.
    expect(fireEvent.keyDown(name, { key: 'Enter' })).toBe(false)
    expect(await screen.findByRole('alert')).toHaveTextContent('"web" already exists')
    expect(name).toBeInTheDocument()
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('closes the name field on Escape, and the key does not reach the dialog', async () => {
    await openDev()
    const onEscape = vi.fn()
    document.addEventListener('keydown', onEscape)
    fireEvent.click(button('New folder'))
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Name of the new folder' }), { key: 'Escape' })
    document.removeEventListener('keydown', onEscape)
    expect(screen.queryByRole('textbox', { name: 'Name of the new folder' })).not.toBeInTheDocument()
    expect(onEscape).not.toHaveBeenCalled()
  })
})

describe('DirPicker with the keys', () => {
  it('moves the selection with the arrows, opens on Enter and goes up on Backspace', async () => {
    await openDev()
    fireEvent.keyDown(grid(), { key: 'ArrowLeft' })
    expect(chosen()).toBe('Start in ~/dev/agents-lab')
    expect(grid()).toHaveAttribute('aria-activedescendant', tile('agents-lab').id)
    fireEvent.keyDown(grid(), { key: 'ArrowRight' })
    expect(fireEvent.keyDown(grid(), { key: 'Enter' })).toBe(false)
    expect(await screen.findByText('No folders here')).toBeInTheDocument()
    fireEvent.keyDown(grid(), { key: 'Backspace' })
    await waitFor(() => expect(tiles()).toHaveLength(3))
  })

  it('narrows the folders to a typed name without asking again, and Tab completes it', async () => {
    const fetchSpy = await openDev()
    fireEvent.click(button('Type a path'))
    const path = screen.getByRole('textbox', { name: 'Path' })
    expect(path).toHaveValue('~/dev/')
    await waitFor(() => expect(tiles()).toHaveLength(3))
    const asked = fetchSpy.mock.calls.length

    fireEvent.change(path, { target: { value: '~/dev/lab' } })
    expect(tiles()).toEqual(['agents-lab'])
    fireEvent.change(path, { target: { value: '~/dev/zz' } })
    expect(screen.getByText('No folder here fits "zz"')).toBeInTheDocument()
    fireEvent.change(path, { target: { value: '~/dev/w' } })
    expect(fetchSpy.mock.calls).toHaveLength(asked)
    fireEvent.keyDown(path, { key: 'Tab' })
    expect(path).toHaveValue('~/dev/web/')
  })

  it('opens the typed folder on Enter, and says why it cannot be listed', async () => {
    await openDev()
    fireEvent.click(button('Type a path'))
    const path = screen.getByRole('textbox', { name: 'Path' })
    fireEvent.change(path, { target: { value: '/nope/' } })
    expect(await screen.findByText('No such directory: /nope')).toBeInTheDocument()
    fireEvent.change(path, { target: { value: '/srv/' } })
    expect(fireEvent.keyDown(path, { key: 'Enter' })).toBe(false)
    expect(screen.queryByRole('textbox', { name: 'Path' })).not.toBeInTheDocument()
    await waitFor(() => expect(tiles()).toEqual(['api']))
    expect(chosen()).toBe('Start in /srv')
  })
})
