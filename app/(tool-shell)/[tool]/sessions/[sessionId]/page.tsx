'use client'

import { use, useCallback, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  useAgentTool,
  useSessionDetail,
  useSessionTurns,
  useSessionEvents,
  SSE_RECONNECTED_EVENT,
  type SSEEvent,
} from '@/lib/agent-tools/client-hooks'
import { TraceThread } from '@/components/replay/trace-thread'
import { Skeleton } from '@/components/ui/skeleton'
import { SessionTerminal } from '@/components/terminal/session-terminal'
import { TerminalToggle, useTerminalAvailability } from '@/components/terminal/terminal-toggle'
import { ShellToggle } from '@/components/terminal/shell-toggle'
import { EndSessionButton } from '@/components/terminal/end-session'
import { DeleteSessionButton } from '@/components/terminal/delete-session'
import { NotifySwitch } from '@/components/terminal/notify-switch'
import { ContinueDialog } from '@/components/terminal/continue-session'
import { projectLabel } from '@/components/hive/hive-model'
import { NotesToggle, SessionNotes, useNotesOpen } from '@/components/notes/session-notes'
import { SideColumn } from '@/components/replay/side-column'
import { terminalHref, wantsTerminal } from '@/lib/terminal/terminal-link'
import { terminalShown } from '@/lib/terminal/terminal-view'
import { useSessionPanel } from '@/lib/terminal/session-panels'
import { useHiveFeed } from '@/components/hive/hive-feed'
import { FactoryBar } from '@/components/factory/factory-bar'

export default function SessionReplayPage({
  params,
}: {
  params: Promise<{ tool: string; sessionId: string }>
}) {
  const { sessionId } = use(params)
  const router = useRouter()
  const { toolId, href, definition } = useAgentTool()
  const terminalFeature = definition.ui.features.terminal
  const {
    session,
    loading: sessionLoading,
    error: sessionError,
    refresh: refreshSession,
  } = useSessionDetail(toolId, sessionId)

  const {
    turns,
    pagination,
    loading: turnsLoading,
    error: turnsError,
    isLoadingMore,
    loadMore,
    refetch,
    refreshTail,
  } = useSessionTurns(
    toolId,
    sessionId,
    // Newest first: the first page holds the latest turns, older pages load on scroll.
    { limit: 100, order: 'desc' },
  )

  // Live sessions: ingest sends session_updated after each write; the shell's
  // SSE stream passes on this session's events, so the replay shows new turns
  // without a reload. After an SSE reconnect it refetches too, because events
  // in the gap are lost.
  const handleSessionEvent = useCallback((event: SSEEvent) => {
    if (event.event !== 'session_updated' && event.event !== SSE_RECONNECTED_EVENT) return
    refreshSession()
    void refreshTail()
  }, [refreshSession, refreshTail])
  useSessionEvents(sessionId, handleSessionEvent)

  // Live terminal: the same claude as the terminal tab, when it runs in agenthive tmux.
  // Subagents have no terminal of their own. The Hive card's Terminal link opens it at once.
  // Open or closed stays while the user visits other sessions.
  const searchParams = useSearchParams()
  const [terminalOpen, setTerminalOpen] = useSessionPanel(sessionId, 'terminal', wantsTerminal(searchParams))
  const terminalAvailability = useTerminalAvailability(toolId, sessionId)
  const isSubagent = session?.relationshipType === 'subagent'
  // An open terminal stays after /clear moves the claude to a new session id.
  const [terminalWasShown, setTerminalWasShown] = useState(false)
  const showTerminal = terminalShown(terminalWasShown, terminalOpen, terminalAvailability?.available)
  if (showTerminal !== terminalWasShown) setTerminalWasShown(showTerminal)

  // Continue: Terminal on a session that is not in agenthive tmux opens a dialog
  // that resumes it or starts a new claude in its folder, with its profile.
  const [continueOpen, setContinueOpen] = useState(false)

  // Session notes: a scratch pad right of the replay or the terminal (not on subagents).
  // The terminal sets selectionRef, so the pad can add the selected terminal text.
  const [notesOpen, setNotesOpen] = useNotesOpen()
  const selectionRef = useRef<(() => string) | null>(null)

  // Session shell: a plain shell in the session directory, above the notes.
  // WHY per session: each open starts a shell in tmux, so it opens only where
  // the user opened it, and shows again when the user comes back.
  const [shellWanted, setShellWanted] = useSessionPanel(sessionId, 'shell')
  const shellOpen = shellWanted && !isSubagent
  const showNotes = notesOpen && !isSubagent

  // The work item when this session is the loop agent of one (software factory).
  const factoryItem = useHiveFeed((s) => s.agents.find((agent) => agent.sessionId === sessionId)?.factory)

  const hasMore = pagination?.hasMore ?? false

  if (!sessionLoading && !sessionError && !session) {
    return (
      <div className="session-replay-state">
        <div className="card session-replay-state-card">
          <div className="session-replay-state-title">
            Not found
          </div>
          <div className="session-replay-state-text">
            Session data is not available. It may have been removed or the ID is invalid.
          </div>
          <button
            onClick={() => router.push(href('/sessions'))}
            className="btn"
          >
            Back to sessions
          </button>
        </div>
      </div>
    )
  }

  if (sessionError || turnsError) {
    return (
      <div className="session-replay-state">
        <div className="card session-replay-state-card">
          <div className="session-replay-state-title is-error">
            Error
          </div>
          <div className="session-replay-state-text">
            Could not load session turns.
          </div>
          <button
            onClick={refetch}
            className="btn"
          >
            Retry load
          </button>
        </div>
      </div>
    )
  }

  if (turnsLoading && turns.length === 0) {
    return (
      <div className="session-replay-loading">
        <Skeleton className="session-replay-skel" />
        <Skeleton className="session-replay-skel" />
        <Skeleton className="session-replay-skel" />
      </div>
    )
  }

  return (
    <TraceThread
      session={session}
      turns={turns}
      sessionId={sessionId}
      onBackToSessions={() => router.push(href('/sessions'))}
      hasMore={hasMore}
      loadingMore={isLoadingMore}
      onLoadMore={loadMore}
      totalTurns={pagination?.total ?? session?.totalTurns}
      headerActions={isSubagent ? undefined : (<>
        {factoryItem && <FactoryBar toolId={toolId} item={factoryItem} />}
        {/* Terminal and shell: only for a provider with the terminal feature. */}
        {terminalFeature && (<>
          <TerminalToggle
            availability={terminalAvailability}
            open={showTerminal}
            onToggle={() => setTerminalOpen((open) => !open)}
            onContinue={() => setContinueOpen(true)}
            onOpenMoved={(movedTo) => router.push(terminalHref(href(`/sessions/${encodeURIComponent(movedTo)}`)))}
            sessionId={sessionId}
          />
          {continueOpen && (
            <ContinueDialog
              toolId={toolId}
              sessionId={sessionId}
              profile={session?.profile}
              onClose={() => setContinueOpen(false)}
              onStarted={(name) => router.push(href(`/agents/${encodeURIComponent(name)}`))}
            />
          )}
          <ShellToggle
            availability={terminalAvailability}
            cwd={session?.cwd}
            open={shellOpen}
            onToggle={() => setShellWanted(!shellOpen)}
          />
        </>)}
        <NotesToggle open={notesOpen} onToggle={() => setNotesOpen(!notesOpen)} />
        {/* Notify and End: only while the session's claude runs in agenthive tmux.
            After End, the page stays as a replay; the terminal and the shell close. */}
        {terminalFeature && terminalAvailability?.available && (<>
          <NotifySwitch sessionId={sessionId} />
          <EndSessionButton
            toolId={toolId}
            sessionId={sessionId}
            label={projectLabel(session?.project ?? '')}
            onEnded={() => {
              setTerminalOpen(false)
              setShellWanted(false)
            }}
          />
        </>)}
        {/* Delete: whenever terminal control is on, also after claude ended. */}
        {terminalFeature && terminalAvailability && (terminalAvailability.available || terminalAvailability.reason !== 'disabled') && (
          <DeleteSessionButton
            toolId={toolId}
            sessionId={sessionId}
            label={projectLabel(session?.project ?? '')}
            onDeleted={() => router.push(href('/missions'))}
          />
        )}
      </>)}
      terminal={showTerminal
        ? <SessionTerminal toolId={toolId} sessionId={sessionId} selectionRef={selectionRef} />
        : undefined}
      side={shellOpen || showNotes ? (
        <SideColumn
          top={shellOpen ? (
            <SessionTerminal key={sessionId} toolId={toolId} sessionId={sessionId} kind="shell" onClose={() => setShellWanted(false)} />
          ) : undefined}
          bottom={showNotes ? (
            <SessionNotes
              key={sessionId}
              toolId={toolId}
              sessionId={sessionId}
              selectionRef={showTerminal ? selectionRef : undefined}
              onClose={() => setNotesOpen(false)}
            />
          ) : undefined}
        />
      ) : undefined}
    />
  )
}
