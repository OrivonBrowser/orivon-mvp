import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readStoredFile } from '../stored-file.js'

const BOM = '﻿'
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function written (text: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'stored-file-bom-'))
  dirs.push(dir)
  const path = join(dir, 'file.json')
  writeFileSync(path, text)
  return path
}

describe('a stored file saved with a byte-order mark', () => {
  it('is the file: it is read, its text is the text without the mark, and nothing is set aside', () => {
    const path = written(`${BOM}{"version":1,"rows":[1]}`)
    const read = readStoredFile(path, 1, () => {}, { list: 'rows' })
    expect(read).toEqual({ kind: 'read', file: { version: 1, rows: [1] }, text: '{"version":1,"rows":[1]}' })
    expect(readdirSync(join(path, '..'))).toEqual(['file.json'])
  })

  it('is still refused when what follows the mark is not a file of this version, and then a copy is kept', () => {
    const path = written(`${BOM}{"version":2}`)
    expect(readStoredFile(path, 1, () => {})).toEqual({ kind: 'unreadable', kept: true, cause: 'form' })
  })
})
