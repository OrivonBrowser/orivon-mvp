import { describe, expect, it } from 'vitest'
import { isHostReplyValue } from '../host-messages.js'

// The handle of the row that chose a mount's records is main's own word for a row, so a reply carries it only in the form main gives one.
describe('isHostReplyValue, for the row a mount names as the one that chose its records', () => {
  const base = { host: 'site.fixturens', resolver: 'name-resolver', pointers: [], ddoc: { status: 'unchecked', refusals: [] }, mountedAt: 1 }

  it.each(['mount', 'provenance'] as const)('accepts a %s that names a row by a handle, and one that names none', (kind) => {
    expect(isHostReplyValue(kind, { ...base, nameRow: 'r0123456789ab' })).toBe(true)
    expect(isHostReplyValue(kind, { ...base, nameRow: 'r1' })).toBe(true)
    expect(isHostReplyValue(kind, base)).toBe(true)
  })

  it.each([
    ['empty', ''],
    ['upper case', 'R1'],
    ['a name with a space', 'Fixture names'],
    ['a url', 'https://first.example#first'],
    ['longer than a handle', 'r'.repeat(33)],
    ['a number', 1],
    ['an object', { handle: 'r1' }],
    ['null', null]
  ])('refuses a mount that names a row by %s', (_what, nameRow) => {
    expect(isHostReplyValue('mount', { ...base, nameRow })).toBe(false)
    expect(isHostReplyValue('provenance', { ...base, nameRow })).toBe(false)
  })
})
