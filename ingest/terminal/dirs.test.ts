/**
 * Folder list tests: what the New agent dialog's folder browser gets.
 *
 * WHY: the list must hold only folders (also links to folders), no files and
 * no hidden folders, in name order, and say why a folder cannot be listed.
 * A new folder must land in the folder you look at, and nowhere else.
 */

import { describe, expect, it } from 'vitest';
import { DIR_LIST_LIMIT, createDir, listDirs, type DirEntry, type DirFs } from './dirs.js';

/** A folder entry, a file entry, or a symlink entry. */
const folder = (name: string): DirEntry => ({ name, isDirectory: () => true, isSymbolicLink: () => false });
const file = (name: string): DirEntry => ({ name, isDirectory: () => false, isSymbolicLink: () => false });
const link = (name: string): DirEntry => ({ name, isDirectory: () => false, isSymbolicLink: () => true });

/** A fake file system: folder path -> entries; `dirs` are the paths that are folders. */
function fakeFs(tree: Record<string, DirEntry[]>, dirs: string[] = Object.keys(tree)): DirFs {
  return {
    readdir: (dir) => {
      if (dir === '/locked') throw Object.assign(new Error('denied'), { code: 'EACCES' });
      const entries = tree[dir];
      if (!entries) throw Object.assign(new Error('gone'), { code: 'ENOENT' });
      return entries;
    },
    isDir: (dir) => dirs.includes(dir),
  };
}

describe('listDirs', () => {
  it('lists folders and links to folders by name, without files and hidden folders', () => {
    const fs = fakeFs(
      { '/h/dev': [folder('web'), file('notes.txt'), folder('.git'), folder('App10'), folder('app2'), link('data'), link('broken')] },
      ['/h/dev', '/h/dev/data'],
    );
    expect(listDirs('~/dev', '/h', fs)).toEqual({
      dir: '/h/dev',
      parent: '/h',
      home: '/h',
      dirs: ['app2', 'App10', 'data', 'web'],
      truncated: false,
    });
  });

  it('has no parent at the root, and accepts ~ and a trailing slash', () => {
    const fs = fakeFs({ '/': [folder('home')], '/h': [] });
    expect(listDirs('/', '/h', fs)).toMatchObject({ dir: '/', parent: null, dirs: ['home'] });
    expect(listDirs('~', '/h', fs)).toMatchObject({ dir: '/h', parent: '/' });
    expect(listDirs('/h/', '/h', fs)).toMatchObject({ dir: '/h' });
  });

  it('cuts a very large folder, and says so', () => {
    const many = Array.from({ length: DIR_LIST_LIMIT + 1 }, (_, i) => folder(`d${String(i).padStart(4, '0')}`));
    const listing = listDirs('/big', '/h', fakeFs({ '/big': many }));
    expect(listing).toMatchObject({ truncated: true });
    expect('dirs' in listing && listing.dirs).toHaveLength(DIR_LIST_LIMIT);
  });

  it('says why a folder cannot be listed, with its status', () => {
    const fs = fakeFs({}, ['/locked', '/gone']);
    expect(listDirs('dev', '/h', fs)).toEqual({ error: 'Enter a full path, such as ~/dev/app', status: 400 });
    expect(listDirs('', '/h', fs)).toEqual({ error: 'Enter a directory', status: 400 });
    expect(listDirs('/nope', '/h', fs)).toEqual({ error: 'No such directory: /nope', status: 404 });
    expect(listDirs('/locked', '/h', fs)).toEqual({ error: 'No permission to read /locked', status: 403 });
    expect(listDirs('/gone', '/h', fs)).toEqual({ error: 'Cannot read /gone', status: 404 });
  });
});

describe('createDir', () => {
  /** A fake file system with the folder /h/dev; mkdir fails with `code` when given. */
  function setup(code?: string) {
    const made: string[] = [];
    const fs = {
      isDir: (dir: string) => dir === '/h/dev',
      mkdir: (dir: string) => {
        if (code) throw Object.assign(new Error(code), { code });
        made.push(dir);
      },
    };
    return { made, create: (name: unknown, folderPath: unknown = '~/dev') => createDir(folderPath, name, '/h', fs) };
  }

  it('creates one folder in the folder, without the space around the name', () => {
    const { made, create } = setup();
    expect(create(' my app ')).toEqual({ name: 'my app' });
    expect(made).toEqual(['/h/dev/my app']);
  });

  it('refuses a name that would land elsewhere or not show, and a wrong folder', () => {
    const { made, create } = setup();
    expect(create('')).toEqual({ error: 'Enter a name', status: 400 });
    expect(create(7)).toEqual({ error: 'Enter a name', status: 400 });
    expect(create('../x')).toMatchObject({ status: 400 });
    expect(create('a/b')).toEqual({ error: 'A folder name cannot hold "/"', status: 400 });
    expect(create('..')).toEqual({ error: 'A name that starts with "." is hidden here', status: 400 });
    expect(create('x', '/nope')).toEqual({ error: 'No such directory: /nope', status: 400 });
    expect(create('x', 'dev')).toMatchObject({ status: 400 });
    expect(made).toEqual([]);
  });

  it('says why the folder was not created', () => {
    expect(setup('EEXIST').create('web')).toEqual({ error: '"web" already exists', status: 409 });
    expect(setup('EACCES').create('web')).toEqual({ error: 'No permission to create a folder in /h/dev', status: 403 });
    expect(setup('ENAMETOOLONG').create('web')).toEqual({ error: 'Cannot create "web"', status: 400 });
  });
});
