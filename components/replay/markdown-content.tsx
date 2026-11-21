'use client'

import { type ReactNode, Fragment } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { isWebLink, splitUrls } from '@/lib/replay/links'
import { cn } from '@/lib/utils'

interface MarkdownContentProps {
  content: string
  searchQuery?: string
  className?: string
}

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function highlightTextNode(text: string, query: string): ReactNode[] {
  const parts = text.split(new RegExp(`(${escapeRegExp(query)})`, 'gi'))
  return parts.map((part, i) =>
    part.toLowerCase() === query.toLowerCase()
      ? <mark key={i} className="markdown-content-mark">{part}</mark>
      : part,
  )
}

function highlightChildren(children: ReactNode, query: string): ReactNode {
  if (!query) return children

  if (typeof children === 'string') {
    return <>{highlightTextNode(children, query)}</>
  }

  if (typeof children === 'number') return children

  if (Array.isArray(children)) {
    return children.map((child, i) => (
      <Fragment key={i}>{highlightChildren(child, query)}</Fragment>
    ))
  }

  return children
}

/**
 * Links that take you to another site open in a new tab, so the session page stays open.
 */
function WebLink({ href, title, children }: { href?: string; title?: string; children?: ReactNode }) {
  const web = isWebLink(href)
  return (
    <a href={href} title={title} target={web ? '_blank' : undefined} rel={web ? 'noopener noreferrer' : undefined}>
      {children}
    </a>
  )
}

/**
 * Inline code with its URLs as links: markdown links URLs in text, not in code.
 * Block code ends with a newline and stays as it is.
 */
function CodeWithLinks({ className, children }: { className?: string; children?: ReactNode }) {
  if (typeof children !== 'string' || children.includes('\n')) return <code className={className}>{children}</code>
  return (
    <code className={className}>
      {splitUrls(children).map((part, i) =>
        part.url ? <WebLink key={i} href={part.url}>{part.text}</WebLink> : <Fragment key={i}>{part.text}</Fragment>,
      )}
    </code>
  )
}

function makeComponents(searchQuery: string | undefined) {
  const links = {
    a({ href, title, children }: React.ComponentPropsWithoutRef<'a'>) {
      return <WebLink href={href} title={title}>{searchQuery ? highlightChildren(children, searchQuery) : children}</WebLink>
    },
    code({ className, children }: React.ComponentPropsWithoutRef<'code'>) {
      return <CodeWithLinks className={className}>{children}</CodeWithLinks>
    },
  }
  if (!searchQuery) return links

  const highlight = (children: ReactNode) => highlightChildren(children, searchQuery)

  return {
    ...links,
    p({ children, ...props }: React.ComponentPropsWithoutRef<'p'> & { children?: ReactNode }) {
      return <p {...props}>{highlight(children)}</p>
    },
    li({ children, ...props }: React.ComponentPropsWithoutRef<'li'> & { children?: ReactNode }) {
      return <li {...props}>{highlight(children)}</li>
    },
    strong({ children, ...props }: React.ComponentPropsWithoutRef<'strong'> & { children?: ReactNode }) {
      return <strong {...props}>{highlight(children)}</strong>
    },
    em({ children, ...props }: React.ComponentPropsWithoutRef<'em'> & { children?: ReactNode }) {
      return <em {...props}>{highlight(children)}</em>
    },
  }
}

export function MarkdownContent({ content, searchQuery, className }: MarkdownContentProps) {
  return (
    <div className={cn('md-content', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={makeComponents(searchQuery)}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
}
