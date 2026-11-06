import { mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { corruptCopiesOf, readStoredFile } from '../stored-file.js'

const folder = (): string => mkdtempSync(join(tmpdir(), 'orivon-stored-file-'))

describe('a file that cannot be used', () => {
  it('is copied beside itself, and a second unusable file does not overwrite the first copy', () => {
    const dir = folder()
    const path = join(dir, 'grants.json')
    writeFileSync(path, '{ first')
    expect(readStoredFile(path, 1, () => {})).toEqual({ kind: 'unreadable', kept: true })
    writeFileSync(path, '{ second')
    expect(readStoredFile(path, 1, () => {})).toEqual({ kind: 'unreadable', kept: true })
    const copies = readdirSync(dir).filter((name) => name !== 'grants.json').sort()
    expect(copies).toEqual(['grants.json.corrupt', 'grants.json.corrupt-1'])
    expect(readFileSync(join(dir, 'grants.json.corrupt'), 'utf8')).toBe('{ first')
    expect(readFileSync(join(dir, 'grants.json.corrupt-1'), 'utf8')).toBe('{ second')
  })

  it('has its copies listed newest first, and none when there is none', () => {
    const dir = folder()
    const path = join(dir, 'grants.json')
    expect(corruptCopiesOf(path)).toEqual([])
    for (const text of ['{ first', '{ second', '{ third']) {
      writeFileSync(path, text)
      readStoredFile(path, 1, () => {})
    }
    const base = Date.now()
    ;[`${path}.corrupt`, `${path}.corrupt-1`, `${path}.corrupt-2`].forEach((copy, at) => { utimesSync(copy, new Date(base + at * 1000), new Date(base + at * 1000)) })
    expect(corruptCopiesOf(path)).toEqual([`${path}.corrupt-2`, `${path}.corrupt-1`, `${path}.corrupt`])
    expect(readFileSync(corruptCopiesOf(path)[0] ?? '', 'utf8')).toBe('{ third')
  })

  it('is not copied again when a copy of the same bytes is there', () => {
    const dir = folder()
    const path = join(dir, 'grants.json')
    writeFileSync(path, '{ same')
    readStoredFile(path, 1, () => {})
    expect(readStoredFile(path, 1, () => {})).toEqual({ kind: 'unreadable', kept: true })
    expect(readdirSync(dir).sort()).toEqual(['grants.json', 'grants.json.corrupt'])
  })

  it('is left alone, with no copy, when the room for copies is used up', () => {
    const dir = folder()
    const path = join(dir, 'grants.json')
    for (let n = 0; n < 64; n += 1) writeFileSync(`${path}.corrupt${n === 0 ? '' : `-${String(n)}`}`, `taken ${String(n)}`)
    writeFileSync(path, '{ new')
    expect(readStoredFile(path, 1, () => {})).toEqual({ kind: 'unreadable', kept: false })
    expect(readdirSync(dir)).toHaveLength(65)
  })

  it('says in the log that the file is not valid JSON and where, and quotes none of its text', () => {
    const dir = folder()
    mkdirSync(dir, { recursive: true })
    const path = join(dir, 'grants.json')
    writeFileSync(path, 'SECRET-LABEL-0123456789 not json')
    const lines: string[] = []
    readStoredFile(path, 1, (line) => { lines.push(line) })
    expect(lines.join('\n')).toMatch(/SyntaxError/)
    expect(lines.join('\n')).not.toContain('SECRET')
  })
})
