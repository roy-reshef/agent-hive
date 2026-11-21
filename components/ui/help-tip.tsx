'use client'

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { CircleHelp } from 'lucide-react'

interface HelpTipProps {
  /** What the help is about, for the button's accessible name ("About Plan usage") */
  topic: string
  /** The explanation: a few short sentences or a small list */
  children: ReactNode
  /** Open the popover to the left of the button (for cards near the right edge) */
  alignEnd?: boolean
}

/**
 * Small "?" button that opens a short explanation of a card.
 *
 * WHY click, not hover only: hover popovers are hard to read and do not work
 * on touch or keyboard. It opens on click (or Enter / Space), and closes on a
 * second click, Escape, or a click outside.
 */
export function HelpTip({ topic, children, alignEnd = false }: HelpTipProps) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLSpanElement>(null)
  const popoverId = useId()

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    const onPointer = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [open])

  return (
    <span ref={rootRef} className="help-tip">
      <button
        type="button"
        className="help-tip-button"
        aria-label={`About ${topic}`}
        aria-expanded={open}
        aria-controls={popoverId}
        onClick={() => setOpen((v) => !v)}
      >
        <CircleHelp aria-hidden="true" />
      </button>
      {open && (
        <span id={popoverId} role="dialog" aria-label={topic} className={`help-tip-popover${alignEnd ? ' is-end' : ''}`}>
          <span className="help-tip-title">{topic}</span>
          {children}
        </span>
      )}
    </span>
  )
}
