import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { listedRunsFrom, removeLeftovers, runsFrom, swapFolder } from '../swap.js'
import { temp } from './world.js'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })

function tree (): { target: string, staged: string, names: { old: string, held: string } } {
  const root = temp()
  roots.push(root)
  const make = (name: string, text: string): string => {
    mkdirSync(join(root, name))
    writeFileSync(join(root, name, 'v'), text)
    return join(root, name)
  }
  return { target: make('app', 'old'), staged: make('.app.update', 'new'), names: { old: join(root, 'app.old'), held: join(root, 'app.held') } }
}

const v = (folder: string): string => readFileSync(join(folder, 'v'), 'utf8')

describe('swapping a folder', () => {
  it('puts the new one in and keeps the old one aside', () => {
    const { target, staged, names } = tree()
    swapFolder(staged, target, names, () => false)
    expect([v(target), v(names.old)]).toEqual(['new', 'old'])
  })

  it('puts the old one back when the new one cannot take its place', () => {
    const { target, names } = tree()
    expect(() => { swapFolder(join(target, '..', 'missing'), target, names, () => false) }).toThrow()
    expect(v(target)).toBe('old')
  })

  it('moves an old copy still in use out of the way rather than removing it', () => {
    const { target, staged, names } = tree()
    mkdirSync(names.old)
    writeFileSync(join(names.old, 'v'), 'older')
    swapFolder(staged, target, names, () => true, 7)
    expect(v(`${names.held}.7`)).toBe('older')
    removeLeftovers(names, [], () => false)
    expect([existsSync(names.old), existsSync(`${names.held}.7`), existsSync(target)]).toEqual([false, false, true])
  })

  it.runIf(process.platform === 'linux')('tells a folder a program runs from', () => {
    const { target } = tree()
    expect(runsFrom(target)).toBe(false)
    expect(runsFrom(join(process.execPath, '..'))).toBe(true)
  })
})

describe('what ps lists on a Mac', () => {
  const listed = '  501 /Applications/Orivon.app/Contents/MacOS/Orivon\n  502 /Users/b/Apps/Orivon.app/Contents/MacOS/Orivon\n    0 launchd\n'

  it('tells a bundle a program runs from, and whether another account runs it', () => {
    expect(listedRunsFrom(listed, '/Applications/Orivon.app')).toBe(true)
    expect(listedRunsFrom(listed, '/Applications/Orivon.app', 501)).toBe(false)
    expect(listedRunsFrom(listed, '/Applications/Orivon.app', 502)).toBe(true)
    expect(listedRunsFrom(listed, '/Applications/Other.app')).toBe(false)
  })
})
