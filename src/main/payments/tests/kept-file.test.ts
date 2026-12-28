import { existsSync, mkdtempSync, readFileSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAX_FILE_BYTES } from '../../integrations/stored-file.js'
import { asideCopiesOf, moveAsideKeeping } from '../kept-file.js'

const folder = (): string => mkdtempSync(join(tmpdir(), 'orivon-kept-file-'))
const PREFIX = 'file.json.unreadable-'

describe('setting a file aside onto a copy of the same bytes', () => {
  it('takes the place of the copy that holds its bytes, so one file keeps them', () => {
    const dir = folder()
    writeFileSync(join(dir, 'file.json'), 'same')
    writeFileSync(join(dir, `${PREFIX}1`), 'other')
    writeFileSync(join(dir, `${PREFIX}2`), 'same')
    expect(moveAsideKeeping(dir, 'file.json', PREFIX, [`${PREFIX}1`, `${PREFIX}2`], 7)).toBe(`${PREFIX}2`)
    expect(existsSync(join(dir, 'file.json'))).toBe(false)
    expect(readFileSync(join(dir, `${PREFIX}2`), 'utf8')).toBe('same')
  })

  it('is renamed to a name of its own, without being compared, when it is past what is compared: a file that large is never read into memory to ask', () => {
    const dir = folder()
    for (const name of ['file.json', `${PREFIX}1`]) {
      writeFileSync(join(dir, name), '')
      truncateSync(join(dir, name), MAX_FILE_BYTES + 1)
    }
    expect(moveAsideKeeping(dir, 'file.json', PREFIX, [`${PREFIX}1`], 7)).toBe(`${PREFIX}7`)
    expect(existsSync(join(dir, 'file.json'))).toBe(false)
    expect(existsSync(join(dir, `${PREFIX}1`))).toBe(true)
  })

  it('is still compared at the size it is read at', () => {
    const dir = folder()
    for (const name of ['file.json', `${PREFIX}1`]) {
      writeFileSync(join(dir, name), '')
      truncateSync(join(dir, name), MAX_FILE_BYTES)
    }
    expect(moveAsideKeeping(dir, 'file.json', PREFIX, [`${PREFIX}1`], 7)).toBe(`${PREFIX}1`)
  })
})

describe('the copies kept beside a file', () => {
  it('are listed oldest first by the time they were made, so the last is the latest whatever the name sorts as', () => {
    const dir = folder()
    const made: Array<[string, number]> = [[`${PREFIX}mine`, 1_000], [`${PREFIX}1800000000000`, 2_000], [`${PREFIX}1700000000000`, 3_000]]
    for (const [name, seconds] of made) {
      writeFileSync(join(dir, name), 'x')
      utimesSync(join(dir, name), seconds, seconds)
    }
    expect(asideCopiesOf(dir, PREFIX)).toEqual([`${PREFIX}mine`, `${PREFIX}1800000000000`, `${PREFIX}1700000000000`])
  })

  it('are listed by name when they were made in the same moment', () => {
    const dir = folder()
    for (const name of [`${PREFIX}b`, `${PREFIX}a`]) {
      writeFileSync(join(dir, name), 'x')
      utimesSync(join(dir, name), 5_000, 5_000)
    }
    expect(asideCopiesOf(dir, PREFIX)).toEqual([`${PREFIX}a`, `${PREFIX}b`])
  })
})
