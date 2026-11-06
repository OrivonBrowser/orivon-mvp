import { mkdirSync, mkdtempSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { corruptCopiesOf, mustLeave, readStoredFile, startsEmpty } from '../stored-file.js'

const folder = (): string => mkdtempSync(join(tmpdir(), 'orivon-stored-file-'))

describe('a file that cannot be used', () => {
  it('is copied beside itself, and a second unusable file does not overwrite the first copy', () => {
    const dir = folder()
    const path = join(dir, 'grants.json')
    writeFileSync(path, '{ first')
    expect(readStoredFile(path, 1, () => {})).toEqual({ kind: 'unreadable', kept: true, cause: 'not-json' })
    writeFileSync(path, '{ second')
    expect(readStoredFile(path, 1, () => {})).toEqual({ kind: 'unreadable', kept: true, cause: 'not-json' })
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
    expect(readStoredFile(path, 1, () => {})).toEqual({ kind: 'unreadable', kept: true, cause: 'not-json' })
    expect(readdirSync(dir).sort()).toEqual(['grants.json', 'grants.json.corrupt'])
  })

  it('is left alone, with no copy, when the room for copies is used up', () => {
    const dir = folder()
    const path = join(dir, 'grants.json')
    for (let n = 0; n < 64; n += 1) writeFileSync(`${path}.corrupt${n === 0 ? '' : `-${String(n)}`}`, `taken ${String(n)}`)
    writeFileSync(path, '{ new')
    expect(readStoredFile(path, 1, () => {})).toEqual({ kind: 'unreadable', kept: false, cause: 'not-json' })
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

describe('what a store may do over a file it cannot use', () => {
  const at = (text: string): string => {
    const path = join(folder(), 'things.json')
    writeFileSync(path, text)
    return path
  }

  it('starts empty over bytes that are not JSON once their copy is there, and over nothing else', () => {
    const notJson = readStoredFile(at('{ not json'), 1, () => {})
    expect(notJson).toEqual({ kind: 'unreadable', kept: true, cause: 'not-json' })
    expect(startsEmpty(notJson)).toBe(true)
    expect(mustLeave(notJson)).toBe(false)
    for (const text of ['{"version":2}', '["x"]', '{"version":1,"list":3}']) {
      const read = readStoredFile(at(text), 1, () => {}, { list: 'list' })
      expect(read).toEqual({ kind: 'unreadable', kept: true, cause: 'form' })
      expect(startsEmpty(read)).toBe(false)
      expect(mustLeave(read)).toBe(true)
    }
    const object = readStoredFile(at('{"version":1,"things":[]}'), 1, () => {}, { object: 'things' })
    expect(object).toEqual({ kind: 'unreadable', kept: true, cause: 'form' })
  })

  it('does not start empty over bytes whose copy could not be made, nor over a file it could not read or that is too large', () => {
    const dir = folder()
    const path = join(dir, 'things.json')
    writeFileSync(path, '{ not json')
    mkdirSync(`${path}.corrupt`)
    const noCopy = readStoredFile(path, 1, () => {})
    expect(noCopy).toEqual({ kind: 'unreadable', kept: false, cause: 'not-json' })
    expect(mustLeave(noCopy)).toBe(true)
    const big = at(JSON.stringify({ version: 1, pad: 'x'.repeat(9 * 1024 * 1024) }))
    expect(readStoredFile(big, 1, () => {})).toEqual({ kind: 'unreadable', kept: false, cause: 'too-large' })
    const folderAsFile = join(dir, 'a-folder')
    mkdirSync(folderAsFile)
    expect(readStoredFile(folderAsFile, 1, () => {})).toEqual({ kind: 'unreadable', kept: false, cause: 'unread' })
  })

  it('does not copy a file it is told to leave alone, and says it is unusable all the same', () => {
    const dir = folder()
    const path = join(dir, 'things.json')
    writeFileSync(path, '{ not json')
    expect(readStoredFile(path, 1, () => {}, { setAside: false })).toEqual({ kind: 'unreadable', kept: false, cause: 'not-json' })
    expect(readdirSync(dir)).toEqual(['things.json'])
  })

  it('reads a file after a byte order mark as the file it is, with no copy', () => {
    const dir = folder()
    const path = join(dir, 'things.json')
    writeFileSync(path, '\uFEFF{"version":1,"a":2}')
    const read = readStoredFile(path, 1, () => {})
    expect(read).toEqual({ kind: 'read', file: { version: 1, a: 2 }, text: '{"version":1,"a":2}' })
    expect(readdirSync(dir)).toEqual(['things.json'])
  })
})
