'use client'

/**
 * SessionTerminal: the live terminal of a Claude Code session in the browser.
 *
 * WHAT: an xterm.js terminal attached to the session's tmux session through
 * the BFF: output arrives over SSE, keys and size changes go out as POSTs.
 * It shows the same claude process as the terminal tab, so you can switch
 * between them at any point. With kind "shell" it shows the session's shell
 * instead: a plain shell in the session's directory that ingest keeps in tmux.
 * With kind "new-shell" it shows a shell from the "+" dialog, apart from any session.
 *
 * WHY xterm.js: a real terminal gives the same keys and screens as the
 * terminal tab (permission dialogs, Esc, Shift+Tab, vim mode, drafts). It is
 * loaded in the effect because it needs the browser (no server render).
 */

import { useEffect, useRef, useState, type RefObject } from 'react'
import { X } from 'lucide-react'
import '@xterm/xterm/css/xterm.css'
import { createInputSender } from '@/lib/terminal/input-sender'
import { browserKeepsKey, isCopyKey, overrideKeySequence } from '@/lib/terminal/keys'
import { paintYourMessages } from '@/lib/terminal/your-messages'
import { cn } from '@/lib/utils'
import type { TerminalMessage } from '@/types/terminal'
import { toolUrl } from '@/lib/agent-tools/client/api'
import { useAgentTool } from '@/lib/agent-tools/client-hooks'

type Status = 'connecting' | 'attached' | 'ended' | 'failed'

/**
 * Which terminal: the claude pane of the session, the session's shell, a new
 * claude without a session yet, or a shell from the "+" dialog.
 */
export type TerminalKind = 'agent' | 'shell' | 'new' | 'new-shell'

const STATUS_TEXT: Record<TerminalKind, Record<Status, string>> = {
  agent: {
    connecting: 'Connecting…',
    attached: 'Attached: same claude as your terminal tab',
    ended: 'claude exited',
    failed: 'Terminal unavailable',
  },
  shell: {
    connecting: 'Starting the shell…',
    attached: 'Shell in the session directory',
    ended: 'Shell exited. Close and open it again for a new one.',
    failed: 'Shell unavailable: the session directory is gone, or tmux failed',
  },
  new: {
    connecting: 'Starting claude…',
    attached: 'New claude: its session page opens after the first prompt. In a new folder, it asks for your trust first.',
    ended: 'claude exited',
    failed: 'This claude does not run any more',
  },
  'new-shell': {
    connecting: 'Starting the shell…',
    attached: 'Shell',
    ended: 'Shell exited',
    failed: 'This shell does not run any more',
  },
}

const HINT_TEXT: Record<TerminalKind, string> = {
  agent: 'Shift+Enter or Ctrl+J: new line. Shift+drag selects, Ctrl+Shift+C copies. Keys the browser keeps, such as Ctrl+W and Ctrl+T, do not reach claude.',
  shell: 'It keeps running when you close this panel. Type exit to end it. Shift+drag selects, Ctrl+Shift+C copies.',
  new: 'It keeps running in tmux when you leave this page. Shift+Enter or Ctrl+J: new line. Shift+drag selects, Ctrl+Shift+C copies.',
  'new-shell': 'It keeps running when you leave this page: its icon in the left bar brings you back. Type exit to end it. Shift+drag selects, Ctrl+Shift+C copies.',
}

/**
 * The BFF stream path of a terminal, below /api/agent-tools/<tool>.
 *
 * @param kind - Which terminal
 * @param id   - The session id; for a new claude or a shell from the "+" dialog, its tmux session name
 */
export function terminalStreamPath(kind: TerminalKind, id: string): string {
  if (kind === 'new') return `/agents/${encodeURIComponent(id)}/stream`
  if (kind === 'new-shell') return `/shells/${encodeURIComponent(id)}/stream`
  return `/sessions/${encodeURIComponent(id)}/${kind === 'shell' ? 'shell' : 'terminal'}/stream`
}

/** Read a CSS custom property of an element, for the xterm.js theme. */
function cssVar(el: Element, name: string): string {
  return getComputedStyle(el).getPropertyValue(name).trim()
}

/**
 * @param sessionId    - The session id; for kinds "new" and "new-shell", the tmux session name
 * @param kind         - The claude pane ("agent", the default), the session's shell, a new claude, or a shell from the "+" dialog
 * @param selectionRef - Set to a reader of the text selected in the terminal while it is open
 *                       (the notes panel's "Add selection" uses it)
 * @param onClose      - When set, the bar shows a close button
 */
export function SessionTerminal({
  toolId,
  sessionId,
  kind = 'agent',
  selectionRef,
  onClose,
}: {
  toolId: string
  sessionId: string
  kind?: TerminalKind
  selectionRef?: RefObject<(() => string) | null>
  onClose?: () => void
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<Status>('connecting')
  const { userMark } = useAgentTool().definition.ui.terminal

  useEffect(() => {
    let disposed = false
    let cleanup = () => {}

    void (async () => {
      const [{ Terminal }, { FitAddon }, { WebLinksAddon }] = await Promise.all([
        import('@xterm/xterm'),
        import('@xterm/addon-fit'),
        import('@xterm/addon-web-links'),
      ])
      const host = hostRef.current
      if (disposed || !host) return

      const term = new Terminal({
        // Decorations, which paint your messages, are proposed API in xterm.js 6.
        allowProposedApi: true,
        cursorBlink: true,
        fontFamily: cssVar(host, '--terminal-font'),
        fontSize: 13,
        theme: {
          background: cssVar(host, '--terminal-bg'),
          foreground: cssVar(host, '--terminal-fg'),
        },
      })
      const fit = new FitAddon()
      term.loadAddon(fit)
      // URLs open in a new tab on click, so the session page stays open.
      term.loadAddon(new WebLinksAddon())
      term.open(host)
      fit.fit()
      // Only claude marks your messages; a shell prompt can start with the same mark.
      const paint =
        kind === 'shell' || kind === 'new-shell'
          ? null
          : paintYourMessages(term, {
              background: cssVar(host, '--terminal-you-bg'),
              foreground: cssVar(host, '--terminal-you-fg'),
            }, userMark)
      if (selectionRef) selectionRef.current = () => term.getSelection()

      // Set by each "ready" event; a reconnect gets a new tmux client and id.
      let terminalId: string | null = null
      const post = async (message: TerminalMessage) => {
        if (!terminalId) return
        const res = await fetch(toolUrl(toolId, `/terminal/${terminalId}`), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(message),
        })
        if (!res.ok) throw new Error(`terminal POST ${res.status}`)
      }
      const sender = createInputSender(post)

      term.attachCustomKeyEventHandler((event) => {
        // false without input: xterm.js skips the key and the browser acts on it.
        if (browserKeepsKey(event)) return false
        if (isCopyKey(event)) {
          // preventDefault: else the browser opens DevTools on Ctrl+Shift+C.
          event.preventDefault()
          if (event.type === 'keydown' && term.hasSelection()) void navigator.clipboard.writeText(term.getSelection())
          return false
        }
        const sequence = overrideKeySequence(event)
        if (sequence === null) return true
        if (event.type === 'keydown') sender.input(sequence)
        return false
      })
      const dataSub = term.onData((data) => sender.input(data))
      const resizeSub = term.onResize(({ cols, rows }) => sender.resize(cols, rows))

      const stream = new EventSource(
        toolUrl(toolId, terminalStreamPath(kind, sessionId), { cols: String(term.cols), rows: String(term.rows) }),
      )
      stream.addEventListener('ready', (event) => {
        terminalId = (JSON.parse((event as MessageEvent).data) as { terminalId: string }).terminalId
        setStatus('attached')
        // The size may have changed while the stream opened.
        sender.resize(term.cols, term.rows)
        term.focus()
      })
      stream.addEventListener('output', (event) => {
        term.write(JSON.parse((event as MessageEvent).data) as string)
      })
      stream.addEventListener('exit', () => {
        terminalId = null
        stream.close()
        setStatus('ended')
      })
      stream.onerror = () => {
        terminalId = null
        // CLOSED: the BFF refused (no retry). Else EventSource reconnects by itself.
        setStatus(stream.readyState === EventSource.CLOSED ? 'failed' : 'connecting')
      }

      const observer = new ResizeObserver(() => fit.fit())
      observer.observe(host)

      cleanup = () => {
        if (selectionRef) selectionRef.current = null
        observer.disconnect()
        stream.close()
        dataSub.dispose()
        resizeSub.dispose()
        paint?.dispose()
        term.dispose()
      }
    })()

    return () => {
      disposed = true
      cleanup()
    }
  }, [toolId, sessionId, kind, selectionRef, userMark])

  return (
    <section className={cn('session-terminal', `is-${kind}`)} aria-label={kind === 'shell' ? 'Session shell' : kind === 'new-shell' ? 'Shell' : 'Live terminal'}>
      <div className="session-terminal-bar">
        <span className={cn('session-terminal-status', `is-${status}`)}>{STATUS_TEXT[kind][status]}</span>
        <span className="session-terminal-hint">{HINT_TEXT[kind]}</span>
        {onClose && (
          <button type="button" className="icon-btn session-terminal-close" title="Close the shell panel" onClick={onClose}>
            <X />
          </button>
        )}
      </div>
      <div className="session-terminal-screen" ref={hostRef} />
    </section>
  )
}
