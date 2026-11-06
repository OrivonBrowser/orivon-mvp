import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_FILE_BYTES } from '../stored-file.js'

// Every file touch of the move is recorded, to prove what is read and in which order the copy and the folder reach the disk.
const seen = vi.hoisted(() => ({ events: [] as string[], reads: [] as string[] }))
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  return {
    ...real,
    readFileSync: ((path: Parameters<typeof real.readFileSync>[0], options?: Parameters<typeof real.readFileSync>[1]) => { seen.reads.push(String(path)); return real.readFileSync(path, options) }) as typeof real.readFileSync,
    renameSync: (from: string, to: string) => { seen.events.push(`rename ${basename(to)}`); real.renameSync(from, to) },
    openSync: ((path: Parameters<typeof real.openSync>[0], flags: Parameters<typeof real.openSync>[1], mode?: Parameters<typeof real.openSync>[2]) => { seen.events.push(`open ${basename(String(path))} ${String(flags)}`); return real.openSync(path, flags, mode) }) as typeof real.openSync,
    fsyncSync: (fd: number) => { seen.events.push('fsync'); real.fsyncSync(fd) }
  }
})

const { setAsideFilesIn, setAsideList } = await import('../set-aside-list.js')

const AT = Date.UTC(2026, 10, 6, 17, 0, 0)
const NEWER = JSON.stringify({ version: 2, entries: [] })
const dirs: string[] = []
function profile (files: Readonly<Record<string, string>> = { 'installed.json': NEWER }): { userData: string, folder: string } {
  const userData = mkdtempSync(join(tmpdir(), 'orivon-set-aside-'))
  dirs.push(userData)
  const folder = join(userData, 'integrations')
  mkdirSync(folder, { recursive: true })
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text)
  return { userData, folder }
}
beforeEach(() => { seen.events.length = 0; seen.reads.length = 0 })
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

describe('moving a file aside', () => {
  it('writes the new copy to disk before the rename, and the folder after it', () => {
    const { userData } = profile()
    const done = setAsideList(userData, 'installed.json', AT)
    expect(done).toEqual({ ok: true, movedTo: 'installed.json.set-aside-20261106T170000Z' })
    const at = (name: string): number => seen.events.findIndex((event) => event.startsWith(name))
    expect(seen.events.filter((event) => event === 'fsync')).toHaveLength(2)
    const copy = seen.events.indexOf('open installed.json.corrupt r+')
    const rename = at('rename installed.json.set-aside-20261106T170000Z')
    const folder = seen.events.indexOf('open integrations r')
    expect(copy).toBeGreaterThanOrEqual(0)
    expect(copy).toBeLessThan(seen.events.indexOf('fsync', copy))
    expect(seen.events.indexOf('fsync', copy)).toBeLessThan(rename)
    expect(rename).toBeLessThan(folder)
    expect(folder).toBeLessThan(seen.events.indexOf('fsync', folder))
  })

  it('does not read a file past the size limit, and says there is no copy of it', () => {
    const { userData, folder } = profile({ 'installed.json': 'x'.repeat(MAX_FILE_BYTES + 1) })
    expect(setAsideList(userData, 'installed.json', AT)).toMatchObject({ ok: false, reason: 'no-copy', cause: 'too-large' })
    expect(seen.reads.filter((path) => path.startsWith(folder))).toEqual([])
    expect(seen.events.filter((event) => event.startsWith('rename'))).toEqual([])
  })

  it('does not move a name that is a folder', () => {
    const { userData, folder } = profile({})
    mkdirSync(join(folder, 'installed.json'))
    expect(setAsideList(userData, 'installed.json', AT)).toMatchObject({ ok: false, reason: 'no-copy', cause: 'unreadable' })
    expect(seen.events.filter((event) => event.startsWith('rename'))).toEqual([])
  })

  it('does not move a file when all the names for copies hold other bytes, and moves one when a copy of its size stands among them', () => {
    const copies: Record<string, string> = { 'installed.json': NEWER }
    for (let n = 0; n < 64; n += 1) copies[n === 0 ? 'installed.json.corrupt' : `installed.json.corrupt-${String(n)}`] = `other ${String(n)}`
    const full = profile(copies)
    expect(setAsideList(full.userData, 'installed.json', AT)).toMatchObject({ ok: false, reason: 'no-copy', cause: 'copies-used-up' })
    const roomy = profile({ ...copies, 'installed.json.corrupt-30': NEWER })
    expect(setAsideList(roomy.userData, 'installed.json', AT)).toMatchObject({ ok: true })
  })

  it('does not move a file that is gone', () => {
    const { userData } = profile({})
    expect(setAsideList(userData, 'grants.json', AT)).toMatchObject({ ok: false, reason: 'no-copy', cause: 'unreadable' })
  })
})

describe('the files set aside, as a later start lists them', () => {
  it('lists each with the copy that holds its bytes, newest first, and leaves out names that are not ones a move makes', () => {
    const { userData } = profile({
      'installed.json.corrupt': 'older',
      'installed.json.corrupt-1': NEWER,
      'installed.json.set-aside-20261106T170000Z': NEWER,
      'grants.json.set-aside-20261107T080000Z-2': 'a record with no copy',
      'builtins.json.set-aside-notes': 'mine',
      'other.json.set-aside-20261106T170000Z': 'not a registry file'
    })
    const listed = setAsideFilesIn(userData, new Map())
    expect(listed).toEqual([
      { file: 'grants.json', name: 'grants.json.set-aside-20261107T080000Z-2' },
      { file: 'installed.json', name: 'installed.json.set-aside-20261106T170000Z', copy: 'installed.json.corrupt-1' }
    ])
  })

  it('lists nothing from a folder that is not there, and compares a file once', () => {
    expect(setAsideFilesIn(join(tmpdir(), 'orivon-no-such-profile'), new Map())).toEqual([])
    const { userData } = profile({ 'installed.json.corrupt': NEWER, 'installed.json.set-aside-20261106T170000Z': NEWER })
    const known = new Map<string, string | null>()
    setAsideFilesIn(userData, known)
    const reads = seen.reads.length
    setAsideFilesIn(userData, known)
    expect(seen.reads.length).toBe(reads)
  })
})
