import { clsx, type ClassValue } from "clsx"

/** Join class names, skipping falsy values (conditional classes). */
export function cn(...inputs: ClassValue[]) {
  return clsx(inputs)
}

/** Extract the last path segment from a file-system or project path. */
export function shortPath(p: string): string {
  if (!p) return p
  return p.split('/').filter(Boolean).at(-1) ?? p
}

/**
 * Return the path relative to a project root (cwd).
 * Falls back to the last two segments if the root doesn't match.
 */
export function relPath(filePath: string, cwd?: string): string {
  if (!filePath) return ''
  if (cwd) {
    const root = cwd.endsWith('/') ? cwd : cwd + '/'
    if (filePath.startsWith(root)) return filePath.slice(root.length)
  }
  // Fallback: last two path segments so there's always some context
  const parts = filePath.split('/').filter(Boolean)
  return parts.length > 1 ? parts.slice(-2).join('/') : (parts[0] ?? filePath)
}
