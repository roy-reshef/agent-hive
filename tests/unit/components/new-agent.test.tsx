// @vitest-environment jsdom

/**
 * New agent tests: the "+" in the left bar and its dialog.
 *
 * WHY: the "+" must show only while the dashboard can start a claude. The
 * dialog must offer the profile you look at and the directory of its newest
 * session, send what you chose, open the new claude's or shell's page, show
 * why a start failed, and close on Escape or a click outside it. It must not
 * lose a typed task, and not start in the wrong folder while you name a new one.
 * A work item must go to a repository: of the folder, chosen below it, or a
 * new one only when you ask for that folder.
 */

import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useProfileStore } from '@/stores/profile-store'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
vi.mock('@/lib/agent-tools/client-hooks', () => ({
  useAgentTool: () => ({ toolId: 'claude-code', href: (route: string) => `/claude-code${route}` }),
  useProfiles: () => ({ profiles: [{ name: 'default' }, { name: 'personal' }], loading: false }),
}))

import { NewAgentButton, newPagePath } from '@/components/terminal/new-agent'

/** The folder that the dialog would use now. */
const startsIn = () => screen.getByText(/^Start in/).textContent

/** Type a path in the path bar of the folder browser. */
function typePath(text: string) {
  fireEvent.click(screen.getByRole('button', { name: 'Type a path' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Path' }), { target: { value: text } })
}

/** The body of the start request. */
function sentBody(fetchSpy: ReturnType<typeof stubBff>) {
  return JSON.parse(String(fetchSpy.mock.calls.find(([, init]) => init?.method === 'POST')?.[1]?.body))
}

/** A fake BFF: control on or off, sessions of each profile, what each folder is, and the answer to a start. */
function stubBff(opts: { available: boolean; start?: { status: number; body: unknown }; folders?: Record<string, unknown> }) {
  const folders: Record<string, unknown> = { '/w/personal-new': { kind: 'repo', repo: '/w/personal-new' }, ...opts.folders }
  const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.startsWith('/api/agent-tools/claude-code/factory/folder?')) {
      const folder = new URL(url, 'http://x').searchParams.get('path') ?? ''
      return Response.json(folders[folder] ?? { kind: 'plain' })
    }
    const starts = ['/api/agent-tools/claude-code/agents', '/api/agent-tools/claude-code/shells', '/api/agent-tools/claude-code/factory/items']
    if (starts.includes(url) && init?.method === 'POST') {
      return Response.json(opts.start?.body ?? {}, { status: opts.start?.status ?? 201 })
    }
    if (url === '/api/agent-tools/claude-code/agents') return Response.json({ available: opts.available })
    if (url.startsWith('/api/agent-tools/claude-code/dirs?')) {
      return Response.json({ dir: '/w', parent: '/', home: '/h', dirs: [], truncated: false })
    }
    if (url.startsWith('/api/agent-tools/claude-code/sessions?')) {
      const profile = new URL(url, 'http://x').searchParams.get('profile')
      return Response.json({ sessions: [{ cwd: `/w/${profile}-new` }, { cwd: `/w/${profile}-old` }] })
    }
    return new Response('{}', { status: 404 })
  })
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

beforeEach(() => {
  useProfileStore.setState({ profile: 'personal' })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  push.mockClear()
})

describe('NewAgentButton', () => {
  it('shows nothing while terminal control is off', async () => {
    const fetchSpy = stubBff({ available: false })
    const { container } = render(<NewAgentButton />)
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })

  it('starts claude with the chosen profile and directory, then opens its page', async () => {
    const fetchSpy = stubBff({ available: true, start: { status: 201, body: { name: 'claude-app-ab12' } } })
    render(<NewAgentButton />)
    fireEvent.click(await screen.findByRole('button', { name: 'New agent or shell' }))

    // The header's profile, and the directory of its newest session.
    expect(screen.getByRole('radio', { name: 'personal' })).toHaveAttribute('aria-checked', 'true')
    await waitFor(() => expect(startsIn()).toBe('Start in /w/personal-new'))

    fireEvent.click(screen.getByRole('radio', { name: 'default' }))
    await waitFor(() => expect(startsIn()).toBe('Start in /w/default-new'))
    typePath('~/dev/app')
    fireEvent.click(screen.getByRole('button', { name: 'Start claude' }))

    await waitFor(() => expect(push).toHaveBeenCalledWith('/claude-code/agents/claude-app-ab12'))
    // No task and no model: claude starts as it did before the dialog had them.
    expect(sentBody(fetchSpy)).toEqual({ profile: 'default', cwd: '~/dev/app', cols: 120, rows: 32 })
  })

  it('sends the task and the model, and Ctrl+Enter starts', async () => {
    const fetchSpy = stubBff({ available: true, start: { status: 201, body: { name: 'claude-app-ab12' } } })
    render(<NewAgentButton />)
    fireEvent.click(await screen.findByRole('button', { name: 'New agent or shell' }))
    await waitFor(() => expect(startsIn()).toBe('Start in /w/personal-new'))
    expect(screen.getByRole('radio', { name: 'Default' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(screen.getByRole('radio', { name: 'Sonnet' }))
    const task = screen.getByRole('textbox', { name: 'Task (optional)' })
    fireEvent.change(task, { target: { value: 'fix the bug;\nthen test' } })
    fireEvent.keyDown(task, { key: 'Enter', ctrlKey: true })

    await waitFor(() => expect(push).toHaveBeenCalledWith('/claude-code/agents/claude-app-ab12'))
    expect(sentBody(fetchSpy)).toEqual({
      profile: 'personal', cwd: '/w/personal-new', cols: 120, rows: 32, model: 'sonnet', prompt: 'fix the bug;\nthen test',
    })
  })

  it('does not start while you name a new folder', async () => {
    const fetchSpy = stubBff({ available: true })
    render(<NewAgentButton />)
    fireEvent.click(await screen.findByRole('button', { name: 'New agent or shell' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'New folder' })).toBeEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'New folder' }))
    expect(screen.getByRole('button', { name: 'Start claude' })).toBeDisabled()
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Name of the new folder' }), { key: 'Escape' })
    expect(screen.getByRole('button', { name: 'Start claude' })).toBeEnabled()
    expect(screen.getByRole('dialog', { name: 'New agent' })).toBeInTheDocument()
    expect(fetchSpy.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)
  })

  it('opens a shell with the chosen profile and directory, then opens its page', async () => {
    const fetchSpy = stubBff({ available: true, start: { status: 201, body: { name: 'term-app-ab12' } } })
    render(<NewAgentButton />)
    fireEvent.click(await screen.findByRole('button', { name: 'New agent or shell' }))
    expect(screen.getByRole('radio', { name: 'Claude' })).toHaveAttribute('aria-checked', 'true')

    // A task that you typed for a claude does not go to the shell.
    fireEvent.change(screen.getByRole('textbox', { name: 'Task (optional)' }), { target: { value: 'fix the bug' } })
    fireEvent.click(screen.getByRole('radio', { name: 'Shell' }))
    expect(screen.getByRole('dialog', { name: 'New shell' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Task (optional)' })).not.toBeInTheDocument()
    expect(screen.queryByRole('radiogroup', { name: 'Model' })).not.toBeInTheDocument()
    await waitFor(() => expect(startsIn()).toBe('Start in /w/personal-new'))
    fireEvent.click(screen.getByRole('button', { name: 'Open shell' }))

    await waitFor(() => expect(push).toHaveBeenCalledWith('/claude-code/shells/term-app-ab12'))
    const post = fetchSpy.mock.calls.find(([, init]) => init?.method === 'POST')
    expect(post?.[0]).toBe('/api/agent-tools/claude-code/shells')
    expect(sentBody(fetchSpy)).toEqual({ profile: 'personal', cwd: '/w/personal-new', cols: 120, rows: 32 })
  })

  it('starts a work item in the chosen repository, then opens the page of its loop agent', async () => {
    const fetchSpy = stubBff({ available: true, start: { status: 201, body: { name: 'claude-factory-RES-1-ab12', id: 'RES-1-ab12' } } })
    render(<NewAgentButton />)
    fireEvent.click(await screen.findByRole('button', { name: 'New agent or shell' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Work item' }))
    expect(screen.getByRole('dialog', { name: 'New work item' })).toBeInTheDocument()
    expect(screen.queryByRole('radiogroup', { name: 'Model' })).not.toBeInTheDocument()
    await waitFor(() => expect(startsIn()).toBe('Start in /w/personal-new'))

    // No title: nothing to start.
    expect(screen.getByRole('button', { name: 'Start work item' })).toBeDisabled()
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'Add a button' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Id (optional)' }), { target: { value: 'RES-1' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Details (optional)' }), { target: { value: 'On the home page.' } })
    expect((await screen.findByText(/^Repository/)).textContent).toBe('Repository /w/personal-new')
    fireEvent.click(screen.getByRole('button', { name: 'Start work item' }))

    await waitFor(() => expect(push).toHaveBeenCalledWith('/claude-code/agents/claude-factory-RES-1-ab12'))
    const post = fetchSpy.mock.calls.find(([, init]) => init?.method === 'POST')
    expect(post?.[0]).toBe('/api/agent-tools/claude-code/factory/items')
    expect(sentBody(fetchSpy)).toEqual({
      profile: 'personal', folder: '/w/personal-new', cols: 120, rows: 32, title: 'Add a button', key: 'RES-1', link: '', details: 'On the home page.',
    })
  })

  it('asks which repository below the folder, and sends the one you choose', async () => {
    const repos = ['/w/personal-new/api', '/w/personal-new/web']
    const fetchSpy = stubBff({ available: true, start: { status: 201, body: { name: 'claude-factory-a-ab12' } }, folders: { '/w/personal-new': { kind: 'parent', repos } } })
    render(<NewAgentButton />)
    fireEvent.click(await screen.findByRole('button', { name: 'New agent or shell' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Work item' }))
    const select = await screen.findByRole('combobox', { name: 'Repository' })
    expect([...select.querySelectorAll('option')].map((option) => option.textContent)).toEqual(['api', 'web'])
    fireEvent.change(select, { target: { value: '/w/personal-new/web' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'A' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start work item' }))
    await waitFor(() => expect(push).toHaveBeenCalled())
    expect(sentBody(fetchSpy)).toMatchObject({ folder: '/w/personal-new', repo: '/w/personal-new/web' })
  })

  it('starts in a plain folder only after you ask to make it a repository, for that folder only', async () => {
    const fetchSpy = stubBff({ available: true, start: { status: 201, body: { name: 'claude-factory-a-ab12' } }, folders: { '/w/personal-new': { kind: 'plain' } } })
    render(<NewAgentButton />)
    fireEvent.click(await screen.findByRole('button', { name: 'New agent or shell' }))
    fireEvent.click(screen.getByRole('radio', { name: 'Work item' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'A' } })
    const make = await screen.findByRole('checkbox', { name: /Make it one/ })
    expect(screen.getByRole('button', { name: 'Start work item' })).toBeDisabled()
    fireEvent.click(make)
    expect(screen.getByRole('button', { name: 'Start work item' })).toBeEnabled()

    typePath('/w/other')
    expect(await screen.findByRole('checkbox', { name: /Make it one/ })).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Start work item' })).toBeDisabled()
    fireEvent.click(screen.getByRole('checkbox', { name: /Make it one/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Start work item' }))
    await waitFor(() => expect(push).toHaveBeenCalled())
    expect(sentBody(fetchSpy)).toMatchObject({ folder: '/w/other', initRepo: true })
    expect(sentBody(fetchSpy)).not.toHaveProperty('repo')
  })

  it("shows why the start failed, and stays open", async () => {
    stubBff({ available: true, start: { status: 400, body: { error: 'No such directory: /nope' } } })
    render(<NewAgentButton />)
    fireEvent.click(await screen.findByRole('button', { name: 'New agent or shell' }))
    typePath('/nope')
    fireEvent.click(screen.getByRole('button', { name: 'Start claude' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('No such directory: /nope')
    expect(screen.getByRole('dialog', { name: 'New agent' })).toBeInTheDocument()
    expect(push).not.toHaveBeenCalled()
  })

  it('closes on Escape and on a click outside the dialog, not on a click inside it', async () => {
    stubBff({ available: true })
    render(<NewAgentButton />)
    fireEvent.click(await screen.findByRole('button', { name: 'New agent or shell' }))
    const dialog = screen.getByRole('dialog', { name: 'New agent' })

    fireEvent.pointerDown(dialog)
    expect(screen.getByRole('dialog', { name: 'New agent' })).toBeInTheDocument()
    fireEvent.pointerDown(dialog.parentElement as HTMLElement)
    expect(screen.queryByRole('dialog', { name: 'New agent' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'New agent or shell' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'New agent' })).not.toBeInTheDocument()
  })

  it('stays open on a click outside it while the task has text', async () => {
    stubBff({ available: true })
    render(<NewAgentButton />)
    fireEvent.click(await screen.findByRole('button', { name: 'New agent or shell' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Task (optional)' }), { target: { value: 'fix the bug' } })
    const dialog = screen.getByRole('dialog', { name: 'New agent' })
    fireEvent.pointerDown(dialog.parentElement as HTMLElement)
    expect(dialog).toBeInTheDocument()
  })
})

describe('newPagePath', () => {
  it('gives the New agent page of a claude and the shell page of a shell', () => {
    expect(newPagePath('claude', 'claude-app-ab12')).toBe('/agents/claude-app-ab12')
    expect(newPagePath('shell', 'term-app-ab12')).toBe('/shells/term-app-ab12')
  })
})
