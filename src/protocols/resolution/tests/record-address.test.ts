// What a record that names content by an id, a key or a DNS name's published value asks of the row that serves its scheme, and what that row's answer must say to be believed.

import { describe, expect, it } from 'vitest'
import { dnsNameOf, recordAddressOf } from '../record-address.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const KEY = 'k51qzi5uqu5dgtwmsgn9hnlo4oj2zkg6dealewvsaq9h9gwd454si59i0vpl0s'

describe('the address a record names', () => {
  it('is the content id of a pointer by id, spelled only as it is written, and confirmed by the identity form of its type', () => {
    const address = recordAddressOf({ type: 'contenthash', pointer: { kind: 'ipfs', cid: CID } })
    expect(address).toMatchObject({ written: CID, noun: 'content' })
    expect(address?.spelledAs(CID)).toBe(true)
    expect(address?.spelledAs(CID.toUpperCase())).toBe(false)
    expect(address?.identifies(`cid:${CID}`)).toBe(true)
    expect(address?.identifies(`ipfs:${CID}`)).toBe(false)
    expect(address?.identifies(`cid:${CID.slice(0, -1)}a`)).toBe(false)
  })

  it('is the key of a pointer by key, spelled only as it is written', () => {
    const address = recordAddressOf({ type: 'contenthash', pointer: { kind: 'ipns-key', key: KEY } })
    expect(address).toMatchObject({ written: KEY, noun: 'content' })
    expect(address?.spelledAs(KEY)).toBe(true)
    expect(address?.spelledAs('other')).toBe(false)
  })

  it('is what a DNS name published, once it is looked up, and any spelling the row gives for it; no value, no address', () => {
    const named = { type: 'contenthash' as const, pointer: { kind: 'dnslink' as const, domain: 'example.org', target: `/ipfs/${CID}` } }
    expect(recordAddressOf(named)).toMatchObject({ written: CID, noun: 'content' })
    expect(recordAddressOf(named)?.spelledAs(CID)).toBe(true)
    expect(recordAddressOf({ type: 'contenthash', pointer: { kind: 'dnslink', domain: 'example.org' } })).toBeUndefined()
    expect(dnsNameOf({ pointer: { kind: 'dnslink', domain: 'example.org' } })).toBe('example.org')
    expect(dnsNameOf({ pointer: { kind: 'ipfs', cid: CID } })).toBeUndefined()
  })
})
