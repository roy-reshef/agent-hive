/**
 * Folder browser rule tests (lib/terminal/dir-picker.ts).
 *
 * WHY: the directory box drives the folder list, Tab and the path parts. A
 * wrong split lists the wrong folder, and a wrong join starts claude in the
 * wrong place.
 */

import { describe, expect, it } from 'vitest'
import {
  completeTyped,
  folderValue,
  joinFolder,
  matchDirs,
  pathCrumbs,
  splitTyped,
  tildePath,
} from '@/lib/terminal/dir-picker'

describe('splitTyped', () => {
  it('lists home for an empty box or ~', () => {
    expect(splitTyped('')).toEqual({ folder: '~', prefix: '' })
    expect(splitTyped(' ~ ')).toEqual({ folder: '~', prefix: '' })
  })

  it('lists the folder before the last "/", with the name after it', () => {
    expect(splitTyped('~/dev/ag')).toEqual({ folder: '~/dev', prefix: 'ag' })
    expect(splitTyped('~/dev/')).toEqual({ folder: '~/dev', prefix: '' })
    expect(splitTyped('~/')).toEqual({ folder: '~', prefix: '' })
    expect(splitTyped('/')).toEqual({ folder: '/', prefix: '' })
    expect(splitTyped('/us')).toEqual({ folder: '/', prefix: 'us' })
  })

  it('lists nothing for a name without a folder', () => {
    expect(splitTyped('dev')).toBeNull()
  })
})

describe('joinFolder and folderValue', () => {
  it('joins a name to a folder, also at the root', () => {
    expect(joinFolder('~/dev', 'app')).toBe('~/dev/app')
    expect(joinFolder('~', 'dev')).toBe('~/dev')
    expect(joinFolder('/', 'opt')).toBe('/opt')
  })

  it('adds one trailing "/"', () => {
    expect(folderValue('/w/app')).toBe('/w/app/')
    expect(folderValue('/w/app/')).toBe('/w/app/')
  })
})

describe('tildePath', () => {
  it('shows the home folder as ~, and only a whole folder name', () => {
    expect(tildePath('/h/u', '/h/u')).toBe('~')
    expect(tildePath('/h/u/dev', '/h/u')).toBe('~/dev')
    expect(tildePath('/h/user2/dev', '/h/u')).toBe('/h/user2/dev')
    expect(tildePath('/h/u/dev', '')).toBe('/h/u/dev')
  })
})

describe('matchDirs', () => {
  it('puts names that start with the typed name first, then names that hold it', () => {
    expect(matchDirs(['agent-hive', 'my-agent', 'web', 'Agents'], 'ag')).toEqual(['agent-hive', 'Agents', 'my-agent'])
    expect(matchDirs(['b', 'a'], '')).toEqual(['b', 'a'])
  })
})

describe('completeTyped', () => {
  const names = ['agent-hive', 'agents-lab', 'Web']

  it('completes one fitting folder with its "/"', () => {
    expect(completeTyped('~/dev/w', names)).toBe('~/dev/Web/')
    expect(completeTyped('/o', ['opt'])).toBe('/opt/')
  })

  it('completes the part that several folders share', () => {
    expect(completeTyped('~/dev/a', names)).toBe('~/dev/agent')
  })

  it('adds nothing when no folder fits or nothing is shared', () => {
    expect(completeTyped('~/dev/agent', names)).toBeNull()
    expect(completeTyped('~/dev/x', names)).toBeNull()
    expect(completeTyped('dev', names)).toBeNull()
  })
})

describe('pathCrumbs', () => {
  it('starts at ~ inside home', () => {
    expect(pathCrumbs('/h/u/dev/app', '/h/u')).toEqual([
      { label: '~', value: '~/' },
      { label: 'dev', value: '~/dev/' },
      { label: 'app', value: '~/dev/app/' },
    ])
  })

  it('starts at / outside home', () => {
    expect(pathCrumbs('/opt/x', '/h/u')).toEqual([
      { label: '/', value: '/' },
      { label: 'opt', value: '/opt/' },
      { label: 'x', value: '/opt/x/' },
    ])
    expect(pathCrumbs('/', '/h/u')).toEqual([{ label: '/', value: '/' }])
  })
})
