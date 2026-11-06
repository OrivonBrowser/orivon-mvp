import { fsyncSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { copyBeside, mustLeave, readStoredFile } from '../stored-file.js'

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return { ...actual, fsyncSync: vi.fn(actual.fsyncSync), writeFileSync: vi.fn(actual.writeFileSync) }
})

/** The flushes of one copy: its bytes, and its entry in the folder, where a folder can be opened (Windows cannot). */
const FLUSHES = process.platform === 'win32' ? 1 : 2

const folder = (): string => mkdtempSync(join(tmpdir(), 'orivon-stored-copy-'))
beforeEach(() => { vi.mocked(fsyncSync).mockClear() })

describe('the one copier of the stores', () => {
  it('counts a copy only once it is read back with the bytes of the file: a copy that differs is none and is taken away, and the store leaves the file as it is', async () => {
    const real = await vi.importActual<typeof import('node:fs')>('node:fs')
    const dir = folder()
    const path = join(dir, 'things.json')
    writeFileSync(path, '{ not json at all')
    vi.mocked(writeFileSync).mockImplementationOnce((target) => { real.writeFileSync(target, '{ not') })
    const lines: string[] = []
    const read = readStoredFile(path, 1, (line) => { lines.push(line) })
    expect(read).toEqual({ kind: 'unreadable', kept: false, cause: 'not-json' })
    expect(mustLeave(read)).toBe(true)
    expect(lines.join('\n')).toContain('no copy could be kept')
    expect(readdirSync(dir)).toEqual(['things.json'])
    const again = readStoredFile(path, 1, () => {})
    expect(again).toEqual({ kind: 'unreadable', kept: true, cause: 'not-json' })
    expect(mustLeave(again)).toBe(false)
    expect(readdirSync(dir).sort()).toEqual(['things.json', 'things.json.corrupt'])
  })

  it('writes the copy to the disk before it counts, for the set-aside of a store and for a copy kept beside a file alike', () => {
    const dir = folder()
    const path = join(dir, 'things.json')
    writeFileSync(path, '{ not json at all')
    readStoredFile(path, 1, () => {})
    expect(fsyncSync).toHaveBeenCalledTimes(FLUSHES)
    writeFileSync(join(dir, 'keys.json'), 'bytes')
    copyBeside(join(dir, 'keys.json'), 'keys.json.unreadable-', '7')
    expect(fsyncSync).toHaveBeenCalledTimes(2 * FLUSHES)
    expect(readFileSync(join(dir, 'keys.json.unreadable-7'), 'utf8')).toBe('bytes')
  })

  it('does not write again when the bytes already stand beside the file', () => {
    const dir = folder()
    const path = join(dir, 'things.json')
    writeFileSync(path, '{ not json at all')
    readStoredFile(path, 1, () => {})
    vi.mocked(fsyncSync).mockClear()
    readStoredFile(path, 1, () => {})
    expect(fsyncSync).not.toHaveBeenCalled()
  })
})
