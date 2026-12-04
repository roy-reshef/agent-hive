// @vitest-environment jsdom

/**
 * Hive panel tests
 *
 * WHY: the bottom panel must keep its height inside the limits, remember it
 * and the tab, open on Token usage, hide without losing its tabs, and still
 * tell you about "needs you" lines while the chat is hidden.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  clampPanelHeight,
  HivePanel,
  PANEL_DEFAULT_PX,
  PANEL_HEIGHT_STORAGE_KEY,
  PANEL_MIN_PX,
  PANEL_TAB_STORAGE_KEY,
  parsePanelTab,
  unreadNeeds,
} from '@/components/hive/hive-panel'
import type { HiveEvent } from '@/components/hive/hive-model'
import { useViewActive } from '@/lib/agent-tools/client/view-active'

const event = (id: number, kind: HiveEvent['kind']): HiveEvent => ({ id, at: 0, sessionId: 's1', who: 'bee', kind, text: kind })

describe('clampPanelHeight', () => {
  it('keeps the height between the minimum and 60% of the column', () => {
    expect(clampPanelHeight(250, 800)).toBe(250)
    expect(clampPanelHeight(20, 800)).toBe(PANEL_MIN_PX)
    expect(clampPanelHeight(700, 800)).toBe(480)
    expect(clampPanelHeight(210.6, 800)).toBe(211)
  })

  it('uses the minimum on a column too short for both limits', () => {
    expect(clampPanelHeight(300, 100)).toBe(PANEL_MIN_PX)
  })
})

describe('unreadNeeds', () => {
  it('counts only the "needs you" lines after the last seen line', () => {
    const events = [event(1, 'needs'), event(2, 'tool'), event(3, 'needs'), event(4, 'needs'), event(5, 'home')]
    expect(unreadNeeds(events, 0)).toBe(3)
    expect(unreadNeeds(events, 3)).toBe(1)
    expect(unreadNeeds(events, 5)).toBe(0)
  })
})

describe('parsePanelTab', () => {
  it('accepts the tab ids and nothing else', () => {
    expect(parsePanelTab('usage')).toBe('usage')
    expect(parsePanelTab('rankings')).toBe('rankings')
    expect(parsePanelTab('metrics')).toBe('metrics')
    expect(parsePanelTab('chat')).toBe('chat')
    expect(parsePanelTab('jobs')).toBe('jobs')
    expect(parsePanelTab('reminders')).toBe('reminders')
    expect(parsePanelTab('log')).toBeNull()
    expect(parsePanelTab('')).toBeNull()
  })
})

/** The panel in a column 800 px high. */
function Harness({ events, open = true, jobCount = 0 }: { events: HiveEvent[]; open?: boolean; jobCount?: number }) {
  const columnRef = useRef<HTMLDivElement>(null)
  return (
    <div ref={columnRef} data-testid="column">
      <HivePanel
        open={open}
        containerRef={columnRef}
        events={events}
        usage={<p>usage chart</p>}
        rankings={<p>top lists</p>}
        chat={<p>chat lines</p>}
        jobs={<p>job rows</p>}
        jobCount={jobCount}
      />
    </div>
  )
}

function renderPanel(events: HiveEvent[] = [], open = true, jobCount = 0) {
  const view = render(<Harness events={events} open={open} jobCount={jobCount} />)
  Object.defineProperty(screen.getByTestId('column'), 'clientHeight', { configurable: true, value: 800 })
  return view
}

/** Shows whether its view is active, as a data hook would read it. */
function ActiveProbe({ name }: { name: string }) {
  return <p data-testid={`active-${name}`}>{String(useViewActive())}</p>
}

describe('HivePanel', () => {
  afterEach(() => {
    cleanup()
    window.localStorage.clear()
  })

  it('hides the Jobs tab when the provider has no jobs, also when it was the saved tab', () => {
    window.localStorage.setItem(PANEL_TAB_STORAGE_KEY, 'jobs')
    function NoJobs() {
      const columnRef = useRef<HTMLDivElement>(null)
      return (
        <div ref={columnRef}>
          <HivePanel open containerRef={columnRef} events={[]} usage={<p>usage chart</p>} rankings={<p>top lists</p>} chat={<p>chat lines</p>} />
        </div>
      )
    }
    render(<NoJobs />)
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Token usage', 'Models & projects', 'Chat'])
    expect(screen.getByRole('tabpanel').textContent).toBe('usage chart')
  })

  it('shows the Metrics tab after Models & projects when it has content', () => {
    function WithMetrics() {
      const columnRef = useRef<HTMLDivElement>(null)
      return (
        <div ref={columnRef}>
          <HivePanel open containerRef={columnRef} events={[]} usage={<p>usage chart</p>} rankings={<p>top lists</p>} metrics={<p>metric rows</p>} chat={<p>chat lines</p>} />
        </div>
      )
    }
    render(<WithMetrics />)
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Token usage', 'Models & projects', 'Metrics', 'Chat'])
    fireEvent.click(screen.getByRole('tab', { name: 'Metrics' }))
    expect(screen.getByRole('tabpanel').textContent).toBe('metric rows')
  })

  it('marks only the selected tab of an open panel as active, so hidden tabs stop fetching', () => {
    function Probes({ open }: { open: boolean }) {
      const columnRef = useRef<HTMLDivElement>(null)
      return (
        <div ref={columnRef}>
          <HivePanel
            open={open}
            containerRef={columnRef}
            events={[]}
            usage={<ActiveProbe name="usage" />}
            rankings={<ActiveProbe name="rankings" />}
            chat={<ActiveProbe name="chat" />}
            jobs={<ActiveProbe name="jobs" />}
          />
        </div>
      )
    }
    const active = (name: string) => screen.getByTestId(`active-${name}`).textContent
    const { rerender } = render(<Probes open />)
    expect([active('usage'), active('rankings')]).toEqual(['true', 'false'])

    fireEvent.click(screen.getAllByRole('tab', { hidden: true })[1])
    expect([active('usage'), active('rankings')]).toEqual(['false', 'true'])

    rerender(<Probes open={false} />)
    expect(active('rankings')).toBe('false')
  })

  it('opens on Token usage, the left tab, and switches tabs', () => {
    renderPanel()
    const shown = () => screen.getByRole('tabpanel').textContent

    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Token usage', 'Models & projects', 'Chat', 'Jobs'])
    expect(tabs[0].getAttribute('aria-selected')).toBe('true')
    expect(shown()).toBe('usage chart')

    fireEvent.click(tabs[1])
    expect(shown()).toBe('top lists')

    fireEvent.click(tabs[2])
    expect(shown()).toBe('chat lines')

    fireEvent.click(tabs[3])
    expect(shown()).toBe('job rows')
  })

  it('keeps every tab mounted, hiding the ones not selected, so they keep their state', () => {
    renderPanel()

    expect(screen.getByText('chat lines').closest('[role="tabpanel"]')?.hasAttribute('hidden')).toBe(true)
    expect(screen.getByText('top lists').closest('[role="tabpanel"]')?.hasAttribute('hidden')).toBe(true)
  })

  it('changes the height with the arrow keys, inside the limits, and saves it', () => {
    renderPanel()
    const handle = screen.getByRole('separator', { name: 'Panel height' })
    expect(handle.getAttribute('aria-valuenow')).toBe(String(PANEL_DEFAULT_PX))

    fireEvent.keyDown(handle, { key: 'ArrowUp' })
    expect(handle.getAttribute('aria-valuenow')).toBe(String(PANEL_DEFAULT_PX + 16))
    expect(window.localStorage.getItem(PANEL_HEIGHT_STORAGE_KEY)).toBe(String(PANEL_DEFAULT_PX + 16))

    for (let i = 0; i < 20; i += 1) fireEvent.keyDown(handle, { key: 'ArrowDown' })
    expect(handle.getAttribute('aria-valuenow')).toBe(String(PANEL_MIN_PX))
  })

  it('counts unread "needs you" lines on Chat until you open it', () => {
    const { rerender } = renderPanel([event(1, 'needs'), event(2, 'tool')])
    const chat = () => screen.getByRole('tab', { name: /Chat/ })
    expect(chat().textContent).toBe('Chat1')

    fireEvent.click(chat())
    expect(chat().textContent).toBe('Chat')

    // Back on Token usage: lines seen in the chat stay read, a new one counts.
    fireEvent.click(screen.getByRole('tab', { name: 'Token usage' }))
    rerender(<Harness events={[event(1, 'needs'), event(2, 'tool'), event(3, 'needs')]} />)
    expect(chat().textContent).toBe('Chat1')
  })

  it('shows the number of running jobs on Jobs, also while Jobs is open', () => {
    const { rerender } = renderPanel([], true, 3)
    const jobs = () => screen.getByRole('tab', { name: /Jobs/ })
    expect(jobs().textContent).toBe('Jobs3')
    expect(jobs().querySelector('.hive-panel-badge.is-count')?.getAttribute('title')).toBe('3 jobs run now')

    fireEvent.click(jobs())
    expect(jobs().textContent).toBe('Jobs3')

    // No badge when nothing runs.
    rerender(<Harness events={[]} jobCount={0} />)
    expect(jobs().textContent).toBe('Jobs')
  })

  it('shows the number of due reminders on Reminders, in amber', () => {
    function WithReminders({ count }: { count: number }) {
      const columnRef = useRef<HTMLDivElement>(null)
      return (
        <div ref={columnRef}>
          <HivePanel
            open
            containerRef={columnRef}
            events={[]}
            usage={<p>usage chart</p>}
            rankings={<p>top lists</p>}
            chat={<p>chat lines</p>}
            reminders={<p>reminder rows</p>}
            reminderCount={count}
          />
        </div>
      )
    }
    const { rerender } = render(<WithReminders count={2} />)
    const tab = () => screen.getByRole('tab', { name: /Reminders/ })
    expect(tab().textContent).toBe('Reminders2')
    const badge = tab().querySelector('.hive-panel-badge')
    expect(badge?.classList.contains('is-count')).toBe(false)
    expect(badge?.getAttribute('title')).toBe('2 reminders are due')

    rerender(<WithReminders count={0} />)
    expect(tab().textContent).toBe('Reminders')
  })

  it('remembers the selected tab when the panel mounts again', () => {
    renderPanel()
    fireEvent.click(screen.getByRole('tab', { name: 'Chat' }))
    expect(window.localStorage.getItem(PANEL_TAB_STORAGE_KEY)).toBe('chat')
    cleanup()

    renderPanel()
    expect(screen.getByRole('tab', { name: 'Chat' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tabpanel').textContent).toBe('chat lines')
  })

  it('opens on Token usage when the saved tab is not a tab id', () => {
    window.localStorage.setItem(PANEL_TAB_STORAGE_KEY, 'log')
    renderPanel()
    expect(screen.getByRole('tab', { name: 'Token usage' }).getAttribute('aria-selected')).toBe('true')
  })

  it('hides the whole panel when closed, and keeps its tabs mounted', () => {
    renderPanel([], false)
    expect(screen.getByText('usage chart').closest('section')?.hasAttribute('hidden')).toBe(true)
    expect(screen.queryByRole('tab')).toBeNull()
    expect(screen.getByText('usage chart')).toBeTruthy()
    expect(screen.getByText('chat lines')).toBeTruthy()
  })

  it('gives the saved height to the CSS', () => {
    window.localStorage.setItem(PANEL_HEIGHT_STORAGE_KEY, '320')
    renderPanel()
    expect(screen.getByRole('region', { name: 'Hive panel' }).style.getPropertyValue('--panel-h')).toBe('320px')
  })
})
