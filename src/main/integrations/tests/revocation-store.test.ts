import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import bundledFile from '../../../../resources/integrations/revocations.json'
import { MAX_REVOCATION_BYTES, REVOCATION_FORMAT } from '../../../integrations/revocations.js'
import type { RevocationList } from '../../../integrations/revocations.js'
import { bundledRevocations } from '../bundled-revocations.js'
import { readAnsweredAt, readCachedRevocations, revocationsInForce, writeAnsweredAt, writeCachedRevocations } from '../revocation-store.js'
import { profile } from './support.js'

const HASH = 'ab'.repeat(32)
const listAt = (issued: number): RevocationList => ({ issued, entries: [{ kind: 'hash', value: HASH, reason: 'It sent keys away.' }] })
const file = (userData: string, name: string): string => join(userData, 'integrations', name)
const put = (userData: string, name: string, text: string): void => {
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  writeFileSync(file(userData, name), text)
}

describe('the list a profile keeps', () => {
  it('reads back what was written', () => {
    const userData = profile()
    expect(readCachedRevocations(userData)).toBeUndefined()
    writeCachedRevocations(userData, listAt(Date.parse('2026-10-01T00:00:00Z')))
    expect(readCachedRevocations(userData)).toEqual(listAt(Date.parse('2026-10-01T00:00:00Z')))
  })

  it.each([
    ['text that is not JSON', 'not json'],
    ['another format', JSON.stringify({ format: 'orivon-revocations/9', issued: '2026-10-01T00:00:00Z', entries: [] })],
    ['a file over the size a list may have', ' '.repeat(MAX_REVOCATION_BYTES + 1)]
  ])('is no list when the file holds %s, and says so', (_, text) => {
    const userData = profile()
    put(userData, 'revocations.json', text)
    const said: string[] = []
    expect(readCachedRevocations(userData, (message) => said.push(message))).toBeUndefined()
    expect(said).toHaveLength(1)
  })

  it('is read with a date ahead of this clock, since the list was checked when it was fetched', () => {
    const userData = profile()
    put(userData, 'revocations.json', JSON.stringify({ format: REVOCATION_FORMAT, issued: '2099-01-01T00:00:00Z', entries: [] }))
    expect(readCachedRevocations(userData)?.issued).toBe(Date.parse('2099-01-01T00:00:00Z'))
  })

  it('is, in force, the newer of the build\'s list and the profile\'s', () => {
    const userData = profile()
    expect(revocationsInForce(userData, listAt(10))).toEqual(listAt(10))
    writeCachedRevocations(userData, listAt(2000))
    expect(revocationsInForce(userData, listAt(1000)).issued).toBe(2000)
    expect(revocationsInForce(userData, listAt(3000)).issued).toBe(3000)
  })

  it('keeps the time of the last answer, and reads none as never', () => {
    const userData = profile()
    expect(readAnsweredAt(userData)).toBe(0)
    writeAnsweredAt(userData, 12345)
    expect(readAnsweredAt(userData)).toBe(12345)
    put(userData, 'revocations-checked.json', '{"answeredAt":"soon"}')
    expect(readAnsweredAt(userData)).toBe(0)
  })
})

describe('the list the build carries', () => {
  it('is a list that reads, and holds no entry until the first list is published', () => {
    const list = bundledRevocations()
    expect(list.entries).toEqual([])
    expect(list.issued).toBeGreaterThan(0)
    expect(list.issued).toBe(Date.parse((bundledFile as { issued: string }).issued))
  })

  it('is an empty list, said aloud, when the file does not read', () => {
    const error = console.error
    const said: string[] = []
    console.error = (message: string) => { said.push(message) }
    try {
      expect(bundledRevocations({ format: 'x' })).toEqual({ issued: 0, entries: [] })
    } finally {
      console.error = error
    }
    expect(said).toHaveLength(1)
  })
})
