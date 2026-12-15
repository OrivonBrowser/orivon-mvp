import { describe, expect, it } from 'vitest'
import { isHostReplyValue } from '../host-messages.js'
import { ipfsContent } from '../../../protocols/resolution/tests/content-pointers.test-helpers.js'

// The nodes a resolver's reads went through are main's own handles, so a reply carries them only in the form main gives one, and no more than a list may hold.
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const mount = (provedBy: unknown) => ({
  host: 'site.eth', resolver: 'name-resolver', ddoc: { status: 'unchecked', refusals: [] }, mountedAt: 1,
  pointers: [{ step: 'contenthash', name: 'site.eth', pointer: ipfsContent(CID), provenance: { via: 'integration', provider: 'ENS names', proven: true, block: 9, ...(provedBy === undefined ? {} : { provedBy }) } }]
})

describe('isHostReplyValue, for the nodes a resolver\'s record was read through', () => {
  it.each(['mount', 'provenance'] as const)('accepts a %s whose record names none, one and several nodes by handle', (kind) => {
    expect(isHostReplyValue(kind, mount(undefined))).toBe(true)
    expect(isHostReplyValue(kind, mount(['n0123456789ab']))).toBe(true)
    expect(isHostReplyValue(kind, mount(['na', 'nb', 'nunnamed']))).toBe(true)
    expect(isHostReplyValue(kind, mount([]))).toBe(true)
  })

  it.each([
    ['a string', 'n0123456789ab'],
    ['an object', { handle: 'na' }],
    ['null', null],
    ['an upper case handle', ['NA']],
    ['a name', ['Added node']],
    ['a url', ['https://node.example#node']],
    ['a number', [1]],
    ['a handle longer than one', [`n${'a'.repeat(32)}`]],
    ['more nodes than a list may hold', Array.from({ length: 17 }, (_, at) => `n${String(at)}`)]
  ])('refuses a record that names its nodes as %s', (_what, provedBy) => {
    expect(isHostReplyValue('mount', mount(provedBy))).toBe(false)
    expect(isHostReplyValue('provenance', mount(provedBy))).toBe(false)
  })
})
