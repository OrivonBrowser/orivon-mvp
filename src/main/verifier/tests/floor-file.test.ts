import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FloorFile } from '../floor-file.js'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function floorFile (): { file: FloorFile, path: string } {
  const dir = mkdtempSync(join(tmpdir(), 'floor-file-'))
  dirs.push(dir)
  const path = join(dir, 'floors.json')
  return { file: new FloorFile(dir, path, (key) => /^[a-z]+$/.test(key), 10, 'test floors'), path }
}

describe('FloorFile writes', () => {
  it('never overlap: concurrent flushes share one temporary file and all succeed', async () => {
    const { file, path } = floorFile()
    file.save('a', '1')
    await Promise.all([file.flush(), file.flush(), file.flush()])
    file.save('b', '2')
    await Promise.all([file.flush(), file.flush()])
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ a: '1', b: '2' })
  })
})

describe('FloorFile delete', () => {
  it('removes one key and reports whether it was there, and the file loses it at the next write', async () => {
    const { file, path } = floorFile()
    file.save('a', '1')
    file.save('b', '2')
    expect(file.delete('a')).toBe(true)
    expect(file.delete('a')).toBe(false)
    expect(file.get('a')).toBeUndefined()
    await file.flush()
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ b: '2' })
  })
})
