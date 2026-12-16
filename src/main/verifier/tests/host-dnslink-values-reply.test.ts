// The DNSLink values of a domain come from the verifier host, and main takes them for no more than DNS could say: a few values, each
// in the form of one.

import { describe, expect, it } from 'vitest'
import { dnslinkValuesOf } from '../../../protocols/verifier-host/dnslink-values.js'
import { isHostReplyValue } from '../host-messages.js'

const KEY = 'k51qzi5uqu5dipklqpo2uq7advlajxx5wxob0mwyqbxb5zu4htblc4bjipy834'

describe('the reply to a read of a domain\'s DNSLink values', () => {
  it('is accepted in the shape the host makes, for an answer and for every way it fails', async () => {
    const request = { kind: 'dnslink-values', domain: 'example.com' } as const
    expect(isHostReplyValue('dnslink-values', await dnslinkValuesOf(request, async () => [[`dnslink=/ipns/${KEY}`]]))).toBe(true)
    expect(isHostReplyValue('dnslink-values', await dnslinkValuesOf(request, async () => []))).toBe(true)
    expect(isHostReplyValue('dnslink-values', await dnslinkValuesOf(request, async () => { throw new Error('y'.repeat(5000)) }))).toBe(true)
    expect(isHostReplyValue('dnslink-values', await dnslinkValuesOf({ ...request, domain: 'localhost' }, async () => []))).toBe(true)
  })

  it('is refused with more values than DNS is read for, a value of another form, or the shape of another request', () => {
    expect(isHostReplyValue('dnslink-values', { ok: true, values: [`/ipns/${KEY}`] })).toBe(true)
    expect(isHostReplyValue('dnslink-values', { ok: true, values: Array.from({ length: 9 }, (_, index) => `/ipns/${KEY}${String(index)}`) })).toBe(false)
    expect(isHostReplyValue('dnslink-values', { ok: true, values: ['not a value'] })).toBe(false)
    expect(isHostReplyValue('dnslink-values', { ok: true, values: [7] })).toBe(false)
    expect(isHostReplyValue('dnslink-values', { ok: true, key: KEY })).toBe(false)
    expect(isHostReplyValue('record-fetch', { ok: true, values: [] })).toBe(false)
  })
})

describe('the reply to a request to forget a name', () => {
  it('is a count of the mounts dropped, and nothing else', () => {
    expect(isHostReplyValue('name-forget', { forgotten: 0 })).toBe(true)
    expect(isHostReplyValue('name-forget', { forgotten: 3 })).toBe(true)
    expect(isHostReplyValue('name-forget', { forgotten: -1 })).toBe(false)
    expect(isHostReplyValue('name-forget', { forgotten: '3' })).toBe(false)
    expect(isHostReplyValue('name-forget', { removed: 3 })).toBe(false)
    expect(isHostReplyValue('name-forget', null)).toBe(false)
  })
})
