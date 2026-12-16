// What the host answers for a name's records and what main accepts of it: the bounds are the module's, and a reply past them is
// refused whole, so the host's own answer must always sit inside them.

import { describe, expect, it } from 'vitest'
import { ENS } from '../../../protocols/tests/ens-descriptor.js'
import { defineProtocol } from '../../../protocols/protocol.js'
import { ProtocolRegistry } from '../../../protocols/registry.js'
import { createFixtureResolver } from '../../../protocols/verifier-host/fixture-resolver.js'
import { nameRecords } from '../../../protocols/verifier-host/name-records.js'
import { MAX_NAME_RECORDS } from '../../../protocols/verifier-host/protocol.js'
import { isHostReplyValue } from '../host-messages.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const answer = { ok: true, ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [{ type: 'https', value: 'https://example.com/' }], provenance: { by: 'Helios', proven: true, block: 12 } }
const valid = (reply: unknown): boolean => isHostReplyValue('name-records', reply)

describe('isHostReplyValue for a name\'s records', () => {
  it('accepts an answer with a default, with none, and with records of every listed type', () => {
    expect(valid(answer)).toBe(true)
    expect(valid({ ...answer, ownerDefault: null, records: [], provenance: { by: 'Orivon', proven: false } })).toBe(true)
    const types = ['ipfs', 'bzz', 'arw', 'magnet', 'ethfs', 'https', 'http', 'ddoc']
    expect(valid({ ...answer, records: types.map((type) => ({ type, value: 'x' })) })).toBe(true)
  })

  it('accepts a failure of a known kind and refuses an unknown kind or a reason past the limit', () => {
    for (const failure of ['refused', 'unavailable', 'unverifiable']) expect(valid({ ok: false, failure, reason: 'why' })).toBe(true)
    expect(valid({ ok: false, failure: 'weird', reason: 'why' })).toBe(false)
    expect(valid({ ok: false, failure: 'refused', reason: 'x'.repeat(1025) })).toBe(false)
    expect(valid(null)).toBe(false)
  })

  it('refuses a record type that is not listed, and the contenthash or a link among the records', () => {
    for (const type of ['contenthash', 'contentHash', 'link', 'weird']) expect(valid({ ...answer, records: [{ type, value: 'x' }] }), type).toBe(false)
  })

  it('refuses records and values past the bounds the module declares', () => {
    expect(valid({ ...answer, records: Array.from({ length: MAX_NAME_RECORDS }, () => ({ type: 'https', value: 'x' })) })).toBe(true)
    expect(valid({ ...answer, records: Array.from({ length: MAX_NAME_RECORDS + 1 }, () => ({ type: 'https', value: 'x' })) })).toBe(false)
    expect(valid({ ...answer, records: [{ type: 'https', value: 'x'.repeat(2049) }] })).toBe(false)
    expect(valid({ ...answer, ownerDefault: { type: 'ipfs', value: 'x'.repeat(2049) } })).toBe(false)
    expect(valid({ ...answer, ownerDefault: { type: 'p'.repeat(33), value: 'x' } })).toBe(false)
    expect(valid({ ...answer, ownerDefault: { type: 'ipfs', value: '' } })).toBe(false)
    expect(valid({ ...answer, provenance: { by: 'N'.repeat(81), proven: true } })).toBe(false)
  })

  it('refuses a source that cannot be told to the person, and a missing or odd shape', () => {
    expect(valid({ ...answer, provenance: { by: 'Hel‮ios', proven: true } })).toBe(false)
    expect(valid({ ...answer, provenance: { by: '', proven: true } })).toBe(false)
    expect(valid({ ...answer, provenance: { by: 'Helios', proven: 'yes' } })).toBe(false)
    expect(valid({ ...answer, provenance: { by: 'Helios', proven: true, block: -1 } })).toBe(false)
    expect(valid({ ...answer, provenance: { by: 'Helios', proven: true, block: 1.5 } })).toBe(false)
    expect(valid({ ...answer, provenance: null })).toBe(false)
    expect(valid({ ...answer, records: 'all' })).toBe(false)
    expect(valid({ ok: true })).toBe(false)
    expect(valid({ ...answer, ownerDefault: undefined })).toBe(false)
  })

  it('does not take a reply of another request for this one, nor this one for another', () => {
    expect(isHostReplyValue('name-forget', answer)).toBe(false)
    expect(isHostReplyValue('record-fetch', answer)).toBe(false)
    expect(isHostReplyValue('name-records', { ok: true, bytes: new Uint8Array(1) })).toBe(false)
  })
})

describe('the host\'s own answers', () => {
  const registry = new ProtocolRegistry([defineProtocol(ENS, {
    resolvers: [createFixtureResolver({
      'full.eth': { contenthash: `ipfs://${CID}`, 'content.https': 'https://example.com/app', 'content.ipfs': `ipfs://${CID}`, url: 'https://example.com/about' },
      'bare.eth': `ipfs://${CID}`
    })]
  })])

  it.each(['full.eth', 'bare.eth', 'missing.eth', 'not a name!', 'example.com'])('are replies main accepts, for %s', async (name) => {
    expect(valid(await nameRecords({ kind: 'name-records', name }, registry))).toBe(true)
  })
})
