/**
 * Folder browser rule tests (lib/terminal/dir-picker.ts).
 *
 * WHY: the state decides which folder the browser lists and where claude
 * starts. A wrong split lists the wrong folder, and a wrong join starts claude
 * in the wrong place.
 */

import { describe, expect, it } from 'vitest'
import {
  chosenDir,
  completeTyped,
  firstState,
  folderValue,
  joinFolder,
  matchDirs,
  openFolder,
  pathCrumbs,
  selectFolder,
  splitTyped,
  stepSelection,
  stepTrail,
  tildePath,
  typePath,
  viewedFolder,
} from '@/lib/terminal/dir-picker'

describe('firstState', () => {
  it('selects the newest session folder in its parent', () => {
    const state = firstState('/h/dev/app')
    expect(viewedFolder(state)).toBe('/h/dev')
    expect(chosenDir(state)).toBe('/h/dev/app')
    expect(chosenDir(firstState('/opt'))).toBe('/opt')
  })

  it('opens home without a session folder, and the root for "/"', () => {
    expect(chosenDir(firstState(undefined))).toBe('~')
    expect(chosenDir(firstState('/'))).toBe('/')
  })
})

describe('openFolder and stepTrail', () => {
  const dev = openFolder(firstState(undefined), '~/dev', '/h')

  it('opens a folder, and Start uses it', () => {
    expect(chosenDir(dev)).toBe('~/dev')
    expect(chosenDir(openFolder(dev, '/srv/api/', '/h'))).toBe('/srv/api')
    expect(chosenDir(openFolder(dev, '/', '/h'))).toBe('/')
  })

  it('goes back and forward, and stays at the ends', () => {
    const back = stepTrail(dev, -1)
    expect(viewedFolder(back)).toBe('~')
    expect(viewedFolder(stepTrail(back, -1))).toBe('~')
    expect(viewedFolder(stepTrail(back, 1))).toBe('~/dev')
    expect(viewedFolder(stepTrail(dev, 1))).toBe('~/dev')
  })

  it('drops the folders after the open one when you open another', () => {
    const other = openFolder(stepTrail(dev, -1), '/opt', '/h')
    expect(other.trail).toEqual(['~', '/opt'])
  })

  it('adds no step for the open folder, also when it is written in the other way', () => {
    const selected = selectFolder(dev, 'app')
    const again = openFolder(selected, '/h/dev/', '/h')
    expect(again.trail).toEqual(['~', '~/dev'])
    expect(chosenDir(again)).toBe('~/dev')
  })
})

describe('selectFolder and typePath', () => {
  const dev = openFolder(firstState(undefined), '~/dev', '/h')

  it('uses the selected folder, and the open one again without a selection', () => {
    expect(chosenDir(selectFolder(dev, 'app'))).toBe('~/dev/app')
    expect(chosenDir(selectFolder(selectFolder(dev, 'app'), null))).toBe('~/dev')
  })

  it('lists the folder of a typed path, and uses the typed path or the folder you select there', () => {
    const typed = typePath(dev, '/srv/ap')
    expect(viewedFolder(typed)).toBe('/srv')
    expect(chosenDir(typed)).toBe('/srv/ap')
    expect(chosenDir(selectFolder(typed, 'api'))).toBe('/srv/api')
    expect(viewedFolder(typePath(dev, 'name'))).toBeNull()
    expect(chosenDir(typePath(typed, null))).toBe('~/dev')
  })

  it('closes the name field of a new folder on every move', () => {
    const naming = { ...dev, naming: true }
    const moves = [selectFolder(naming, null), typePath(naming, '/'), stepTrail(naming, -1), openFolder(naming, '/opt', '/h')]
    expect(moves.map((state) => state.naming)).toEqual([false, false, false, false])
  })
})

describe('stepSelection', () => {
  const names = ['a', 'b', 'c', 'd']
  it('starts at the first name, moves, and stays at the edges', () => {
    expect(stepSelection(names, null, 2)).toBe('a')
    expect(stepSelection(names, 'gone', 1)).toBe('a')
    expect(stepSelection(names, 'a', 2)).toBe('c')
    expect(stepSelection(names, 'c', 2)).toBe('c')
    expect(stepSelection(names, 'a', -1)).toBe('a')
    expect(stepSelection([], null, 1)).toBeNull()
  })
})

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
      { label: '~', value: '~' },
      { label: 'dev', value: '~/dev' },
      { label: 'app', value: '~/dev/app' },
    ])
  })

  it('starts at / outside home', () => {
    expect(pathCrumbs('/opt/x', '/h/u')).toEqual([
      { label: '/', value: '/' },
      { label: 'opt', value: '/opt' },
      { label: 'x', value: '/opt/x' },
    ])
    expect(pathCrumbs('/', '/h/u')).toEqual([{ label: '/', value: '/' }])
  })
})
