import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { ALL_SITES, createChoicesOwed, noteUnpaid, stampOf, stamped } from '../choices-owed.js'

const dirs: string[] = []
const noted: NewProblem[] = []
setProblemNoter((problem) => { noted.push(problem); return 'note' })
afterEach(() => { noted.length = 0; for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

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
    const paid = owed.pay((entry) => { if (entry === 'first') throw new Error('the disk is full') })
    expect(paid).toEqual({ made: 1, stuck: 0, failed: 1 })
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

  it('are told as made but kept when the list could not be written after one was made, and are made again at the next start', () => {
    const path = pathIn()
    const lines: string[] = []
    const owed = createChoicesOwed(path, WORDS, (line) => { lines.push(line) })
    owed.owe('first')
    owed.owe('second')
    const stuck = join(path, '..', `${WORDS.file}.${String(process.pid)}.tmp`)
    mkdirSync(stuck)
    const made: string[] = []

    const paid = owed.pay((entry) => { made.push(entry) })

    expect(paid).toEqual({ made: 0, stuck: 2, failed: 0 })
    expect(lines.join('\n')).toContain('could not be taken off the list')
    rmSync(stuck, { recursive: true })
    expect(listOf(path)).toEqual(['first', 'second'])
    expect(createChoicesOwed(path, WORDS, () => {}).pay((entry) => { made.push(entry) })).toEqual({ made: 2, stuck: 0, failed: 0 })
    expect(made).toEqual(['first', 'second', 'first', 'second'])
    expect(listOf(path)).toEqual([])
  })

  it('count only the entries a clear took off the list', () => {
    const path = pathIn()
    const lines: string[] = []
    const owed = createChoicesOwed(path, WORDS, (line) => { lines.push(line) })
    owed.owe('a')
    owed.owe('b')
    const stuck = join(path, '..', `${WORDS.file}.${String(process.pid)}.tmp`)
    mkdirSync(stuck)

    expect(owed.clear()).toBe(0)
    expect(owed.count()).toBe(2)
    expect(lines.join('\n')).toContain('2 of the forgets owed to the things could not be taken off the list')
    rmSync(stuck, { recursive: true })

    expect(owed.clear()).toBe(2)
    expect(owed.count()).toBe(0)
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

describe('a forget written down more than once', () => {
  it('leaves one entry when only its time differs, the one with the newest time, whichever was written last', () => {
    const path = pathIn()
    const owed = createChoicesOwed(path, WORDS, () => {})
    expect(owed.owe('site @100 https://a.example #feed')).toBe(true)
    expect(owed.owe('site @100 https://b.example')).toBe(true)
    expect(owed.owe('site @200 https://a.example #feed')).toBe(true)
    expect(listOf(path)).toEqual(['site @100 https://b.example', 'site @200 https://a.example #feed'])

    expect(owed.owe('site @150 https://a.example #feed')).toBe(true)

    expect(listOf(path)).toEqual(['site @100 https://b.example', 'site @200 https://a.example #feed'])
    expect(owed.count()).toBe(2)
  })

  it('does not count a different forget as a repeat: another part, another kind, or no time at all', () => {
    const path = pathIn()
    const owed = createChoicesOwed(path, WORDS, () => {})
    owed.owe('site @100 https://a.example')
    owed.owe('site @200 https://a.example #feed')
    owed.owe('principals @300 https://a.example #feed')
    owed.owe('plain')
    owed.owe('plain')

    expect(listOf(path)).toEqual(['site @100 https://a.example', 'site @200 https://a.example #feed', 'principals @300 https://a.example #feed', 'plain'])
  })

  it('does not push an earlier forget off a nearly full list by being repeated', () => {
    const path = pathIn()
    const others = Array.from({ length: 498 }, (_, at) => `site @${String(at + 2)} https://other${String(at)}.example`)
    writeFileSync(join(path, '..', WORDS.file), JSON.stringify({ version: 1, origins: ['site @1 https://kept.example', ...others] }))
    const owed = createChoicesOwed(path, WORDS, () => {})
    for (let at = 600; at < 604; at += 1) owed.owe(`site @${String(at)} https://again.example`)

    expect(owed.entries()).toHaveLength(500)
    expect(owed.entries()[0]).toBe('site @1 https://kept.example')
    expect(owed.entries().at(-1)).toBe('site @603 https://again.example')
    expect(noted.map((problem) => problem.code)).not.toContain('owed-evicted')
  })
})

describe('a list that cannot be read', () => {
  it('says so, while a list that is there, one that is not and one kept in memory do not', () => {
    const path = pathIn()
    createChoicesOwed(path, WORDS, () => {}).owe('a')
    expect(createChoicesOwed(path, WORDS, () => {}).unreadable()).toBe(false)
    expect(createChoicesOwed(pathIn(), WORDS, () => {}).unreadable()).toBe(false)
    expect(createChoicesOwed(null, WORDS, () => {}).unreadable()).toBe(false)

    writeFileSync(join(path, '..', WORDS.file), '{"version":2,"origins":["a"]}')
    const later = createChoicesOwed(path, WORDS, () => {})

    expect(later.unreadable()).toBe(true)
    expect(later.entries()).toEqual([])
    expect(later.owe('b')).toBe(false)
  })
})

describe('what a payment that could not finish says to a report', () => {
  it('is nothing when every forget was made and taken off the list', () => {
    noteUnpaid({ made: 3, stuck: 0, failed: 0 }, WORDS, 'It stays.')
    expect(noted).toEqual([])
  })

  it('is one note in fixed words, with a count, for forgets that were made but stay and for ones that could not be made', () => {
    noteUnpaid({ made: 1, stuck: 2, failed: 1 }, WORDS, 'A grant they name is taken back at the next start.')
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ area: 'things-owed', code: 'owed-unpaid', detail: WORDS.file })
    expect(noted[0]?.summary).toContain('3')
  })

  it('names the file of the store beside the list, so the way out moves both', () => {
    noteUnpaid({ made: 0, stuck: 0, failed: 1 }, { ...WORDS, storeFile: 'things.json' }, 'It stays.')
    expect(noted[0]?.detail).toBe('things.json and things-owed.json')
  })

  it('ends with the sentence the store that pays them gives, not one that is about another kind of store', () => {
    noteUnpaid({ made: 0, stuck: 1, failed: 0 }, WORDS, 'A grant they name is taken back at the next start.')
    expect(noted[0]?.summary).toContain('A grant they name is taken back at the next start.')
    expect(noted[0]?.summary).not.toContain('A choice for a site')
  })
})

describe('what a list that cannot be used says to a report', () => {
  const withStore = { ...WORDS, storeFile: 'things.json' }

  it('names the list alone when it was started over, since the store\'s file was not touched', () => {
    const path = pathIn()
    writeFileSync(join(path, '..', WORDS.file), '{ not json')
    createChoicesOwed(path, withStore, () => {}).entries()
    expect(noted).toEqual([expect.objectContaining({ area: 'things-owed', code: 'set-aside', detail: 'things-owed.json' })])
  })

  it('names both files when it is left as it is, since the way out moves them together', () => {
    const path = pathIn()
    writeFileSync(join(path, '..', WORDS.file), '{"version":9,"origins":[]}')
    createChoicesOwed(path, withStore, () => {}).entries()
    expect(noted).toEqual([expect.objectContaining({ area: 'things-owed', code: 'blocked', detail: 'things.json and things-owed.json' })])
  })
})

describe('the time an entry was written down at', () => {
  it('is the second word, @ and milliseconds, and the entry without it is what the other entries are told apart by', () => {
    expect(stampOf('site @100 https://a.example #feed')).toEqual({ at: 100, rest: 'site https://a.example #feed' })
    expect(stampOf('every-site @7')).toEqual({ at: 7, rest: 'every-site' })
  })

  it('is none for an entry that says no time, or says one that is not milliseconds', () => {
    for (const entry of ['plain', 'site https://a.example', 'site @ https://a.example', 'site @-5 x', 'site @12x x', 'site @1234567890123456 x', '']) expect(stampOf(entry)).toBeUndefined()
  })

  it('is written by stamped after the first word, and read back by stampOf', () => {
    expect(stamped(['site', 'https://a.example', '#feed'], 100)).toBe('site @100 https://a.example #feed')
    expect(stamped(['every-site'], 7)).toBe('every-site @7')
    expect(stampOf(stamped(['grant', 'https://a.example', '#feed'], 42))).toEqual({ at: 42, rest: 'grant https://a.example #feed' })
  })
})
