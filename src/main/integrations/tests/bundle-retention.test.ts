import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { mendShelved, shelve, unshelve } from '../bundle-retention.js'

const HASH = `sha256:${'ab'.repeat(32)}`
const NAME = 'ab'.repeat(32)
const folders: string[] = []
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })

function origin (): string {
  const folder = mkdtempSync(join(tmpdir(), 'retention-'))
  folders.push(folder)
  return folder
}

function write (folder: string, files: Record<string, string>): void {
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(folder, path, '..'), { recursive: true })
    writeFileSync(join(folder, path), body)
  }
}

describe('a tree kept beside the pinned one', () => {
  it('goes aside whole and comes back whole', async () => {
    const folder = origin()
    write(folder, { 'code/a.txt': 'old', 'pin.json': '{}' })

    expect(await shelve(folder, HASH)).toBe(true)
    expect(existsSync(join(folder, 'pin.json'))).toBe(false)
    expect(await unshelve(folder, HASH)).toBe(true)

    expect(readFileSync(join(folder, 'code', 'a.txt'), 'utf8')).toBe('old')
    expect(existsSync(join(folder, 'kept', NAME))).toBe(false)
  })

  it('is mended when a shelve stopped before the pin moved: the parts come back into the folder', async () => {
    const folder = origin()
    write(folder, { 'pin.json': '{}', [`kept/${NAME}/code/a.txt`]: 'old' })

    await mendShelved(folder, HASH)

    expect(readFileSync(join(folder, 'code', 'a.txt'), 'utf8')).toBe('old')
    expect(existsSync(join(folder, 'kept', NAME))).toBe(false)
  })

  it('is left alone by a mend when it is kept whole', async () => {
    const folder = origin()
    write(folder, { [`kept/${NAME}/code/a.txt`]: 'old', [`kept/${NAME}/pin.json`]: '{}' })

    await mendShelved(folder, HASH)

    expect(existsSync(join(folder, 'kept', NAME, 'pin.json'))).toBe(true)
  })

  it('keeps the code in the folder when an unshelve finds the pin aside and the code already back', async () => {
    const folder = origin()
    write(folder, { 'code/a.txt': 'only copy', [`kept/${NAME}/pin.json`]: '{}' })

    expect(await unshelve(folder, HASH)).toBe(true)

    expect(readFileSync(join(folder, 'code', 'a.txt'), 'utf8')).toBe('only copy')
    expect(existsSync(join(folder, 'pin.json'))).toBe(true)
  })
})
