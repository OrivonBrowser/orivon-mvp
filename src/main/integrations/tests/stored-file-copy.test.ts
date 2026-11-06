import { copyFileSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { mustLeave, readStoredFile } from '../stored-file.js'

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return { ...actual, copyFileSync: vi.fn(actual.copyFileSync) }
})

describe('the copy of a file that is not JSON', () => {
  it('counts only once it is read back with the bytes of the file: a copy that differs is none, and the store leaves the file as it is', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-stored-copy-'))
    const path = join(dir, 'things.json')
    writeFileSync(path, '{ not json at all')
    vi.mocked(copyFileSync).mockImplementationOnce((_from, to) => { writeFileSync(String(to), '{ not') })
    const lines: string[] = []
    const read = readStoredFile(path, 1, (line) => { lines.push(line) })
    expect(read).toEqual({ kind: 'unreadable', kept: false, cause: 'not-json' })
    expect(mustLeave(read)).toBe(true)
    expect(lines.join('\n')).toContain('no copy could be kept')
    expect(readdirSync(dir).sort()).toEqual(['things.json', 'things.json.corrupt'])
    const again = readStoredFile(path, 1, () => {})
    expect(again).toEqual({ kind: 'unreadable', kept: true, cause: 'not-json' })
    expect(mustLeave(again)).toBe(false)
    expect(readdirSync(dir).sort()).toEqual(['things.json', 'things.json.corrupt', 'things.json.corrupt-1'])
  })
})
