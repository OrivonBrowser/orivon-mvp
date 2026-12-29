import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import type { PathLike } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CONNECTIONS_FILE, createConnections } from '../connections.js'
import { createTriageStore } from '../triage-store.js'

/** What the copy of a set-aside meets on its way to the disk: every flush of a file or a folder, with the names the folder held at that moment. */
const flushed = vi.hoisted(() => ({ fds: new Map<number, string>(), syncs: [] as Array<{ path: string, names: string[] }> }))

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    writeFileSync: vi.fn(actual.writeFileSync),
    openSync: ((path: PathLike, ...rest: unknown[]) => {
      const fd = (actual.openSync as (...args: unknown[]) => number)(path, ...rest)
      flushed.fds.set(fd, String(path))
      return fd
    }) as typeof actual.openSync,
    fsyncSync: (fd: number) => {
      const path = flushed.fds.get(fd) ?? ''
      try {
        flushed.syncs.push({ path, names: actual.readdirSync(actual.statSync(path).isDirectory() ? path : dirname(path)) })
      } catch {
        flushed.syncs.push({ path, names: [] })
      }
      actual.fsyncSync(fd)
    }
  }
})

const SITE = 'https://shop.example'
const ETH = 'ETH_0_1'
const canRefuseAccess = process.platform !== 'win32' && process.getuid?.() !== 0

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  flushed.syncs.length = 0
})

/** A folder with a connections file that holds one record this build cannot read, so there is something to set aside. */
function filed (): string {
  const dir = mkdtempSync(join(tmpdir(), 'connections-copy-'))
  dirs.push(dir)
  writeFileSync(join(dir, CONNECTIONS_FILE), JSON.stringify({ version: 1, records: [{ principal: SITE, code: ETH, connectedAt: 1, how: 'trusted', switchedOff: [] }] }))
  return dir
}

function opened (dir: string, maxFileBytes?: number) {
  const logged: string[] = []
  const connections = createConnections({ dir, triage: createTriageStore({ log: () => {} }), now: () => 1_000, log: (message) => { logged.push(message) }, ...maxFileBytes === undefined ? {} : { maxFileBytes } })
  return { connections, logged }
}

const text = (dir: string): string => readFileSync(join(dir, CONNECTIONS_FILE), 'utf8')
const names = (dir: string): string[] => readdirSync(dir).sort()

describe('the copy a set-aside relies on', () => {
  it('is read back, and a copy that is not the file is taken away and nothing is written', async () => {
    const real = await vi.importActual<typeof import('node:fs')>('node:fs')
    const dir = filed()
    const before = text(dir)
    const { connections, logged } = opened(dir)
    vi.mocked(writeFileSync).mockImplementationOnce((target) => { real.writeFileSync(target, before.slice(0, 12)) })

    expect(connections.setAside()).toEqual({ ok: false, reason: 'copy-failed' })

    expect(names(dir)).toEqual([CONNECTIONS_FILE])
    expect(text(dir)).toBe(before)
    expect(connections.unread()).toMatchObject({ count: 1 })
    expect(connections.marksUnknown(SITE)).toBe(true)
    expect(logged.join('\n')).toMatch(/does not hold the bytes/)
  })

  it('leaves no partial copy when the write stops half-way, and a name that stands is never taken away or written over: the copy takes the next one', async () => {
    const real = await vi.importActual<typeof import('node:fs')>('node:fs')
    const dir = filed()
    vi.mocked(writeFileSync).mockImplementationOnce((target) => {
      real.writeFileSync(target, text(dir).slice(0, 4))
      throw Object.assign(new Error('the disk is full'), { code: 'ENOSPC' })
    })
    expect(opened(dir).connections.setAside()).toEqual({ ok: false, reason: 'copy-failed' })
    expect(names(dir)).toEqual([CONNECTIONS_FILE])

    writeFileSync(join(dir, 'connections.set-aside-1000.json'), 'an earlier copy')
    expect(opened(dir).connections.setAside()).toMatchObject({ ok: true, copy: 'connections.set-aside-1000-1.json' })
    expect(readFileSync(join(dir, 'connections.set-aside-1000.json'), 'utf8')).toBe('an earlier copy')
  })

  it('is not at its name until all of it is on the disk, and the folder is flushed once it is: a stop in the middle leaves no copy', () => {
    const dir = filed()
    const before = text(dir)

    expect(opened(dir).connections.setAside()).toMatchObject({ ok: true, copy: 'connections.set-aside-1000.json' })

    const copy = flushed.syncs.find((sync) => sync.path.includes('connections.set-aside-1000.json'))
    expect(copy?.names, 'the flush of the copy').toContain('connections.set-aside-1000.json.partial')
    expect(copy?.names, 'the flush of the copy').not.toContain('connections.set-aside-1000.json')
    // The folder is flushed for the copy before the file is written over: the flush after that write is the write's own.
    const folderAt = flushed.syncs.findIndex((sync) => sync.path === dir && sync.names.includes('connections.set-aside-1000.json'))
    const writeAt = flushed.syncs.findIndex((sync) => sync.path.endsWith('.tmp'))
    expect(folderAt, 'a flush of the folder once the copy has its name').toBeGreaterThanOrEqual(0)
    expect(folderAt).toBeLessThan(writeAt)
    expect(flushed.syncs[folderAt]?.names).not.toContain('connections.set-aside-1000.json.partial')
    expect(readFileSync(join(dir, 'connections.set-aside-1000.json'), 'utf8')).toBe(before)
  })

  it('is not listed, counted or in the way when an earlier stop left a partial: the next copy is made and takes it away', () => {
    const dir = filed()
    writeFileSync(join(dir, 'connections.set-aside-1000.json.partial'), text(dir).slice(0, 4))
    writeFileSync(join(dir, 'connections.set-aside-900.json.partial'), 'older')
    const { connections } = opened(dir)
    expect(connections.copies()).toEqual([])

    expect(connections.setAside()).toMatchObject({ ok: true, copy: 'connections.set-aside-1000.json' })

    expect(connections.copies()).toEqual(['connections.set-aside-1000.json'])
    expect(names(dir).filter((name) => name.endsWith('.partial'))).toEqual([])
  })

  it.skipIf(!canRefuseAccess)('is made of a connections file the person made read-only', () => {
    const dir = filed()
    const before = text(dir)
    chmodSync(join(dir, CONNECTIONS_FILE), 0o444)

    expect(opened(dir).connections.setAside()).toMatchObject({ ok: true, copy: 'connections.set-aside-1000.json' })

    expect(readFileSync(join(dir, 'connections.set-aside-1000.json'), 'utf8')).toBe(before)
    expect(text(dir)).not.toBe(before)
  })

  it('is the copy again for a set-aside that was refused, so pressing it again does not make another', () => {
    const dir = filed()
    const { connections } = opened(dir, 10)

    expect(connections.setAside()).toEqual({ ok: false, reason: 'not-saved' })
    expect(connections.setAside()).toEqual({ ok: false, reason: 'not-saved' })

    expect(names(dir)).toEqual([CONNECTIONS_FILE, 'connections.set-aside-1000.json'])
    expect(statSync(join(dir, 'connections.set-aside-1000.json')).size).toBe(Buffer.byteLength(text(dir)))
  })
})

describe('the copies listed beside the connections file', () => {
  it('are the names the copier counts: a file of the person in the family is listed, and a copy of the same bytes under such a name is the copy', () => {
    const dir = filed()
    writeFileSync(join(dir, 'connections.set-aside-mine.json'), text(dir))
    const { connections } = opened(dir)
    expect(connections.copies()).toEqual(['connections.set-aside-mine.json'])

    expect(connections.setAside()).toMatchObject({ ok: true, copy: 'connections.set-aside-mine.json' })

    expect(connections.copies()).toEqual(['connections.set-aside-mine.json'])
  })

  it('are listed by the time and the number in the name, a name with neither first, and a name of another ending or a partial is no copy', () => {
    const dir = filed()
    for (const name of ['connections.set-aside-200-1.json', 'connections.set-aside-mine.json', 'connections.set-aside-100.json', 'connections.set-aside-200.json', 'connections.json.corrupt', 'connections.json.corrupt-2', 'connections.set-aside-300.json.bak', 'connections.set-aside-300.json.partial', 'connections.set-aside-300.txt', 'connections.json.corrupt-mine']) writeFileSync(join(dir, name), 'a copy')

    expect(opened(dir).connections.copies()).toEqual(['connections.json.corrupt', 'connections.json.corrupt-2', 'connections.set-aside-mine.json', 'connections.set-aside-100.json', 'connections.set-aside-200.json', 'connections.set-aside-200-1.json'])
  })
})
