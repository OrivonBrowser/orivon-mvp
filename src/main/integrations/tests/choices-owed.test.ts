import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { ALL_SITES, createChoicesOwed } from '../choices-owed.js'

const dirs: string[] = []
setProblemNoter(() => 'note')
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

const WORDS = { store: 'things-owed', what: 'The forgets owed to the things', file: 'things-owed.json' } as const
const pathIn = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-choices-owed-'))
  dirs.push(dir)
  return join(dir, 'things.json')
}
const listOf = (path: string): unknown => (JSON.parse(readFileSync(join(path, '..', WORDS.file), 'utf8')) as { origins: unknown }).origins

describe('the forgets a store of choices owes', () => {
  it('are written beside the file of the store, and made in the order they were owed, each leaving the list once it was made', () => {
    const path = pathIn()
    const lines: string[] = []
    const owed = createChoicesOwed(path, WORDS, (line) => { lines.push(line) })
    expect(owed.owe('https://a.example')).toBe(true)
    expect(owed.owe(ALL_SITES)).toBe(true)
    expect(listOf(path)).toEqual(['https://a.example', '*'])
    const made: string[] = []
    createChoicesOwed(path, WORDS, () => {}).pay((entry) => { made.push(entry) })
    expect(made).toEqual(['https://a.example', '*'])
    expect(listOf(path)).toEqual([])
  })

  it('keep an entry whose forget could not be made, say so, and go on with the rest', () => {
    const path = pathIn()
    const lines: string[] = []
    const owed = createChoicesOwed(path, WORDS, (line) => { lines.push(line) })
    owed.owe('first')
    owed.owe('second')
    owed.pay((entry) => { if (entry === 'first') throw new Error('the disk is full') })
    expect(listOf(path)).toEqual(['first'])
    expect(lines.join('\n')).toContain('the disk is full')
  })

  it('are all taken off the list when everything is forgotten', () => {
    const path = pathIn()
    const owed = createChoicesOwed(path, WORDS, () => {})
    owed.owe('a')
    owed.owe('b')
    owed.clear()
    expect(listOf(path)).toEqual([])
  })

  it('are kept in memory only, and no file is made, for a store with no file', () => {
    const owed = createChoicesOwed(null, WORDS, () => {})
    expect(owed.owe('a')).toBe(true)
    const made: string[] = []
    owed.pay((entry) => { made.push(entry) })
    expect(made).toEqual(['a'])
    expect(existsSync(join(tmpdir(), WORDS.file))).toBe(false)
  })
})
