import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { UNPACKED_FILE, createUnpackedStore } from '../unpacked-store.js'
import type { UnpackedFolder } from '../unpacked-store.js'

vi.mock('../../../broker/adapters/atomic-write.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../broker/adapters/atomic-write.js')>()
  return { ...actual, writeFileAtomic: vi.fn(actual.writeFileAtomic) }
})

const folders: string[] = []
const profile = (): string => { const made = mkdtempSync(join(tmpdir(), 'orivon-unpacked-store-')); folders.push(made); return made }
const noted: NewProblem[] = []
setProblemNoter((problem) => { noted.push(problem); return 'note' })
afterEach(() => {
  noted.length = 0
  vi.mocked(writeFileAtomic).mockClear()
  for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true })
})

const filePath = (userData: string): string => join(userData, 'integrations', UNPACKED_FILE)
const folder = (name: string, over: Partial<UnpackedFolder> = {}): UnpackedFolder => ({ origin: `https://${name}-12345678.unpacked.invalid`, path: `/home/dev/${name}`, bundleHash: `sha256:${'a'.repeat(64)}`, addedAt: 1000, ...over })
const fileWith = (userData: string, text: string): void => {
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  writeFileSync(filePath(userData), text)
}
const quiet = (userData: string | undefined): ReturnType<typeof createUnpackedStore> => createUnpackedStore({ userData, log: () => {} })

describe('the folders loaded as unpacked integrations', () => {
  it('start as none, and make no file and no folder until one is added', () => {
    const userData = profile()
    const store = quiet(userData)
    expect(store.list()).toEqual([])
    expect(store.get(folder('a').origin)).toBeUndefined()
    expect(store.remove(folder('a').origin)).toBe(true)
    expect(existsSync(join(userData, 'integrations'))).toBe(false)
    expect(writeFileAtomic).not.toHaveBeenCalled()
  })

  it('are written as a version, then a list, and read back by the next run in the order they were added', () => {
    const userData = profile()
    const store = quiet(userData)
    expect(store.put(folder('a'))).toBe(true)
    expect(store.put(folder('b', { addedAt: 2000 }))).toBe(true)
    expect(JSON.parse(readFileSync(filePath(userData), 'utf8'))).toEqual({ version: 1, folders: [folder('a'), folder('b', { addedAt: 2000 })] })
    expect(quiet(userData).list()).toEqual([folder('a'), folder('b', { addedAt: 2000 })])
    expect(quiet(userData).get(folder('b').origin)).toEqual(folder('b', { addedAt: 2000 }))
  })

  it('replace the folder of the same origin where it stands, with its new path and hash', () => {
    const userData = profile()
    const store = quiet(userData)
    store.put(folder('a'))
    store.put(folder('b'))
    store.put(folder('a', { bundleHash: `sha256:${'b'.repeat(64)}` }))
    expect(quiet(userData).list().map((each) => [each.origin, each.bundleHash.slice(7, 9)])).toEqual([[folder('a').origin, 'bb'], [folder('b').origin, 'aa']])
  })

  it('write nothing when a folder is put again as it is', () => {
    const store = quiet(profile())
    store.put(folder('a'))
    vi.mocked(writeFileAtomic).mockClear()
    expect(store.put(folder('a'))).toBe(true)
    expect(writeFileAtomic).not.toHaveBeenCalled()
  })

  it('are forgotten for good, and forgetting one that is not there writes nothing', () => {
    const userData = profile()
    const store = quiet(userData)
    store.put(folder('a'))
    store.put(folder('b'))
    vi.mocked(writeFileAtomic).mockClear()
    expect(store.remove(folder('c').origin)).toBe(true)
    expect(writeFileAtomic).not.toHaveBeenCalled()
    expect(store.remove(folder('a').origin)).toBe(true)
    expect(quiet(userData).list()).toEqual([folder('b')])
  })

  it('are kept in memory only with no profile folder, and never reach a profile that has one', () => {
    const userData = profile()
    const memory = quiet(undefined)
    expect(memory.put(folder('a'))).toBe(true)
    expect(memory.list()).toEqual([folder('a')])
    expect(quiet(userData).list()).toEqual([])
    expect(writeFileAtomic).not.toHaveBeenCalled()
  })

  it('keep a folder for this run, and say so, when the file cannot be written', () => {
    const userData = profile()
    mkdirSync(filePath(userData), { recursive: true })
    const store = quiet(userData)
    expect(store.put(folder('a'))).toBe(false)
    expect(store.list()).toEqual([folder('a')])
  })
})

describe('a file the store cannot use as it is', () => {
  it('that is not JSON is copied beside itself, and an empty list is started over it', () => {
    const userData = profile()
    fileWith(userData, '{not json')
    const store = quiet(userData)
    expect(store.list()).toEqual([])
    expect(readdirSync(join(userData, 'integrations')).filter((name) => name.startsWith(`${UNPACKED_FILE}.corrupt`))).toHaveLength(1)
    expect(noted.map((problem) => problem.code)).toEqual(['set-aside'])
    expect(store.put(folder('a'))).toBe(true)
    expect(quiet(userData).list()).toEqual([folder('a')])
  })

  it('of a version this build does not read is left exactly as it is, with a note, and a folder lasts for the run only', () => {
    const userData = profile()
    const newer = '{"version":2,"folders":[{"origin":"x"}]}'
    fileWith(userData, newer)
    const store = quiet(userData)
    expect(store.list()).toEqual([])
    expect(store.put(folder('a'))).toBe(false)
    expect(store.list()).toEqual([folder('a')])
    expect(readFileSync(filePath(userData), 'utf8')).toBe(newer)
    expect(noted.map((problem) => problem.code)).toEqual(['blocked', 'not-saved'])
  })

  it('that holds no list is as one of another form, left as it is', () => {
    const userData = profile()
    fileWith(userData, '{"version":1}')
    const store = quiet(userData)
    expect(store.put(folder('a'))).toBe(false)
    expect(readFileSync(filePath(userData), 'utf8')).toBe('{"version":1}')
  })

  it('has its unreadable entries and its repeats left out, and says how many in a note that names no path', () => {
    const userData = profile()
    const good = folder('a')
    fileWith(userData, JSON.stringify({ version: 1, folders: [good, null, 'text', { ...good, origin: 'https://orivon.invalid' }, { ...folder('b'), addedAt: 'soon' }, { ...folder('c'), path: '' }, { ...good, addedAt: 5 }, { ...folder('d'), origin: 'https://d.example' }] }))
    const store = quiet(userData)
    expect(store.list()).toEqual([{ ...good, addedAt: 5 }])
    expect(noted).toEqual([expect.objectContaining({ area: 'unpacked', code: 'dropped', detail: UNPACKED_FILE })])
    expect(noted[0]?.summary).not.toMatch(/\/|\\/)
  })
})
