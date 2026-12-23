import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { REQUIRED_MODULES } from '../vectors.mjs'
import { FLOORS, MINIMUM, verify } from '../vectors/nostr-vectors.mjs'
import table from '../../../src/standards/coins/nostr-0-1.vectors.json'

type Table = typeof table
const nip44 = readFileSync(new URL('../../../src/packages/coin-lib/nostr/nip44.vectors.json', import.meta.url))
const copy = (): Table => structuredClone(table)
const lastDigit = (value: string): string => `${value.slice(0, -1)}${value.endsWith('1') ? '2' : '1'}`

describe('nostr-vectors.mjs', () => {
  it('reproduces every published row independently', () => {
    const result = verify()
    expect(result.failures).toEqual([])
    expect(result.rows).toBe(MINIMUM)
  })

  it('is on the list of modules that must exist, at no less than its own minimum', () => {
    expect(REQUIRED_MODULES.find(([name]) => name === 'nostr-vectors.mjs')?.[1]).toBeGreaterThanOrEqual(MINIMUM)
    expect(MINIMUM).toBe(Object.values(FLOORS).reduce((total, floor) => total + floor, 0))
  })

  it('fails on a changed field of a signed event, of an NIP-06 row and of an NIP-19 row', () => {
    const fields = ['id', 'sig', 'serialized', 'pubkey', 'auxRand'] as const
    for (const field of fields) {
      const changed = copy()
      const row = changed.events[0]
      if (row === undefined) throw new Error('no event row')
      row[field] = lastDigit(row[field])
      expect(verify(changed).failures.length, field).toBeGreaterThan(0)
    }
    const content = copy()
    const event = content.events[1]
    if (event === undefined) throw new Error('no event row')
    event.content = `${event.content} `
    expect(verify(content).failures.length).toBeGreaterThan(0)
    for (const field of ['privateKey', 'xOnlyPublicKey', 'npub'] as const) {
      const changed = copy()
      const row = changed.nip06[0]
      if (row === undefined) throw new Error('no key row')
      row[field] = lastDigit(row[field])
      expect(verify(changed).failures.length, field).toBeGreaterThan(0)
    }
    const npub = copy()
    const entry = npub.nip19[0]
    if (entry === undefined) throw new Error('no npub row')
    entry.npub = lastDigit(entry.npub)
    expect(verify(npub).failures.length).toBeGreaterThan(0)
  })

  it('fails on a changed byte of the NIP-44 file, by its checksum and by the row it changes', () => {
    const bytes = Buffer.from(nip44)
    const at = bytes.indexOf('"conversation_key": "') + 25
    bytes[at] = bytes[at] === 0x61 ? 0x62 : 0x61
    const failures = verify(table, bytes).failures.join('\n')
    expect(failures).toMatch(/checksum/)
    expect(failures).toMatch(/conversation key/)
  })

  it('fails when a row is deleted, whatever else it reproduces', () => {
    for (const section of ['nip06', 'nip19', 'events'] as const) {
      const changed = copy()
      changed[section].pop()
      expect(verify(changed).failures.join('\n'), section).toMatch(/below the floor/)
    }
  })

  it('fails when the NIP-44 file loses a row', () => {
    const parsed = JSON.parse(nip44.toString('utf8')) as { v2: { valid: { get_conversation_key: unknown[] } } }
    parsed.v2.valid.get_conversation_key.pop()
    const failures = verify(table, Buffer.from(JSON.stringify(parsed))).failures.join('\n')
    expect(failures).toMatch(/checksum/)
    expect(failures).toMatch(/conversationKeys: 34 rows, below the floor/)
  })
})
