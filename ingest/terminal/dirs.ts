/**
 * Folder list for the New agent dialog's folder browser, and its "New folder".
 *
 * WHAT: the subfolders of one folder: names only, no files, no hidden (dot)
 * folders, at most DIR_LIST_LIMIT. And: create one folder in a folder.
 * WHY in ingest: a browser never gives a page the full path of a folder you
 * pick, and claude needs that path. Ingest runs on the same machine, so it can
 * list the folders for the dialog.
 *
 * @module ingest/terminal/dirs
 */

import path from 'path';
import type { CreateDirResponse, DirListing } from '../../types/terminal.js';
import { resolveAgentDir } from './agent.js';

/** Most subfolders in one answer; a folder with more is cut, and says so. */
export const DIR_LIST_LIMIT = 500;

/** One entry of a folder, as `readdirSync(dir, { withFileTypes: true })` gives it. */
export interface DirEntry {
  name: string;
  isDirectory(): boolean;
  isSymbolicLink(): boolean;
}

/** The file system calls of listDirs (tests pass fakes). */
export interface DirFs {
  /** The entries of a folder; throws like readdirSync */
  readdir: (dir: string) => DirEntry[];
  /** True when the path is a folder, after symlinks */
  isDir: (dir: string) => boolean;
}

/**
 * The subfolders of a folder, sorted by name.
 *
 * WHY symlinks too: a link to a folder (for example ~/dev -> /data/dev) is a
 * place to start claude in.
 *
 * @param input - The folder from the dialog; a leading ~ is allowed
 * @param home  - The home folder
 * @param fs    - File system calls
 * @returns The listing, or an error text with its HTTP status
 */
export function listDirs(
  input: unknown,
  home: string,
  fs: DirFs,
): DirListing | { error: string; status: 400 | 403 | 404 } {
  const resolved = resolveAgentDir(input, home, fs.isDir);
  if ('error' in resolved) {
    return { error: resolved.error, status: resolved.error.startsWith('No such directory') ? 404 : 400 };
  }
  const dir = resolved.dir;
  let entries: DirEntry[];
  try {
    entries = fs.readdir(dir);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'EACCES' || code === 'EPERM'
      ? { error: `No permission to read ${dir}`, status: 403 }
      : { error: `Cannot read ${dir}`, status: 404 };
  }
  const names = entries
    .filter((entry) => !entry.name.startsWith('.'))
    .filter((entry) => entry.isDirectory() || (entry.isSymbolicLink() && fs.isDir(path.join(dir, entry.name))))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }));
  const parent = path.dirname(dir);
  return {
    dir,
    parent: parent === dir ? null : parent,
    home,
    dirs: names.slice(0, DIR_LIST_LIMIT),
    truncated: names.length > DIR_LIST_LIMIT,
  };
}

/** The file system calls of createDir (tests pass fakes). */
export interface CreateDirFs {
  /** Creates one folder; throws like mkdirSync without `recursive` */
  mkdir: (dir: string) => void;
  /** True when the path is a folder, after symlinks */
  isDir: (dir: string) => boolean;
}

/**
 * Create one folder in an existing folder.
 *
 * WHY only a plain name: with a "/" or ".." in it, the new folder would land
 * in another place than the folder you look at.
 * WHY no name that starts with a dot: the list hides those folders, so the
 * new one would not show.
 *
 * @param input - The folder from the dialog; a leading ~ is allowed
 * @param name  - The name from the dialog
 * @param home  - The home folder
 * @param fs    - File system calls
 * @returns The name of the new folder, or an error text with its HTTP status
 */
export function createDir(
  input: unknown,
  name: unknown,
  home: string,
  fs: CreateDirFs,
): CreateDirResponse | { error: string; status: 400 | 403 | 409 } {
  const resolved = resolveAgentDir(input, home, fs.isDir);
  if ('error' in resolved) return { error: resolved.error, status: 400 };
  const plain = typeof name === 'string' ? name.trim() : '';
  if (!plain) return { error: 'Enter a name', status: 400 };
  if (plain.includes('/')) return { error: 'A folder name cannot hold "/"', status: 400 };
  if (plain.startsWith('.')) return { error: 'A name that starts with "." is hidden here', status: 400 };
  try {
    fs.mkdir(path.join(resolved.dir, plain));
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') return { error: `"${plain}" already exists`, status: 409 };
    return code === 'EACCES' || code === 'EPERM' || code === 'EROFS'
      ? { error: `No permission to create a folder in ${resolved.dir}`, status: 403 }
      : { error: `Cannot create "${plain}"`, status: 400 };
  }
  return { name: plain };
}
