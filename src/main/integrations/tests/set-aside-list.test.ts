import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_FILE_BYTES } from '../stored-file.js'

// Every file touch of the move is recorded, to prove what is read and in which order the copy and the folder reach the disk.
const seen = vi.hoisted(() => ({ events: [] as string[], reads: [] as string[], afterRead: undefined as ((path: string) => void) | undefined, fail: undefined as string | undefined }))
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>()
  return {
    ...real,
    readFileSync: ((path: Parameters<typeof real.readFileSync>[0], options?: Parameters<typeof real.readFileSync>[1]) => { seen.reads.push(String(path)); const read = real.readFileSync(path, options); seen.afterRead?.(String(path)); return read }) as typeof real.readFileSync,
    renameSync: (from: string, to: string) => { seen.events.push(`rename ${basename(to)}`); if (basename(from) === seen.fail) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); real.renameSync(from, to) },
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
beforeEach(() => { seen.events.length = 0; seen.reads.length = 0; seen.afterRead = undefined; seen.fail = undefined })
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

describe('moving a file aside', () => {
  it('writes the new copy and its folder to disk before the rename, and the folder after it', () => {
    const { userData } = profile()
    const done = setAsideList(userData, 'installed.json', AT)
    expect(done).toEqual({ ok: true, movedTo: 'installed.json.set-aside-20261106T170000Z' })
    const rename = seen.events.indexOf('rename installed.json.set-aside-20261106T170000Z')
    const copy = seen.events.indexOf('open installed.json.corrupt.partial wx')
    expect(copy).toBeGreaterThanOrEqual(0)
    // The copy's own bytes under its partial name, then its entry in the folder, both before the file is renamed; then the folder again for the rename.
    expect(seen.events.slice(copy, rename)).toEqual(['open installed.json.corrupt.partial wx', 'fsync', 'open integrations r', 'fsync'])
    expect(seen.events.slice(rename)).toEqual(['rename installed.json.set-aside-20261106T170000Z', 'open integrations r', 'fsync'])
  })

  it('sets the record of the packages this browser added aside before the list, so they are added again at the next start; no other file takes it', () => {
    const record = JSON.stringify({ version: 1, entries: ['https://packet.example installed 1'] })
    const { userData, folder } = profile({ 'installed.json': NEWER, 'preinstalled-sites.json': record, 'grants.json': NEWER })
    expect(setAsideList(userData, 'installed.json', AT)).toEqual({ ok: true, movedTo: 'installed.json.set-aside-20261106T170000Z' })
    expect(seen.events.filter((event) => event.startsWith('rename'))).toEqual(['rename preinstalled-sites.json.set-aside-20261106T170000Z', 'rename installed.json.set-aside-20261106T170000Z'])
    expect(existsSync(join(folder, 'preinstalled-sites.json'))).toBe(false)
    expect(readFileSync(join(folder, 'preinstalled-sites.json.set-aside-20261106T170000Z'), 'utf8')).toBe(record)
    seen.events.length = 0
    expect(setAsideList(userData, 'grants.json', AT)).toMatchObject({ ok: true })
    expect(seen.events.filter((event) => event.startsWith('rename'))).toEqual(['rename grants.json.set-aside-20261106T170000Z'])
  })

  it('leaves the list where it is, and the record put back, when the record cannot be moved', () => {
    const { userData, folder } = profile({ 'installed.json': NEWER, 'preinstalled-sites.json': '{}' })
    seen.fail = 'preinstalled-sites.json'
    expect(setAsideList(userData, 'installed.json', AT)).toMatchObject({ ok: false, reason: 'failed' })
    expect(existsSync(join(folder, 'installed.json')), 'the list stays').toBe(true)
    expect(existsSync(join(folder, 'preinstalled-sites.json')), 'the record stays').toBe(true)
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

  it('leaves a file that changed while it was copied where it is and answers failed, which a press again can mend, not that no copy can be made', () => {
    const { userData, folder } = profile()
    const path = join(folder, 'installed.json')
    seen.afterRead = (read) => {
      seen.afterRead = undefined
      if (read === path) writeFileSync(path, `${NEWER} `)
    }
    const first = setAsideList(userData, 'installed.json', AT)
    expect(first).toMatchObject({ ok: false, reason: 'failed' })
    expect(seen.events.filter((event) => event.startsWith('rename'))).toEqual([])
    expect(setAsideList(userData, 'installed.json', AT)).toEqual({ ok: true, movedTo: 'installed.json.set-aside-20261106T170000Z' })
  })

  it('does not move a file that is gone', () => {
    const { userData } = profile({})
    expect(setAsideList(userData, 'grants.json', AT)).toMatchObject({ ok: false, reason: 'no-copy', cause: 'gone' })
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

  it('does not list a link to the file, or a name the person made, as its copy', () => {
    const { userData, folder } = profile({ 'installed.json.set-aside-20261106T170000Z': NEWER, 'installed.json.corrupt-mine': NEWER })
    linkSync(join(folder, 'installed.json.set-aside-20261106T170000Z'), join(folder, 'installed.json.corrupt'))
    symlinkSync(join(folder, 'installed.json.set-aside-20261106T170000Z'), join(folder, 'installed.json.corrupt-1'))
    expect(setAsideFilesIn(userData, new Map())).toEqual([{ file: 'installed.json', name: 'installed.json.set-aside-20261106T170000Z' }])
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
