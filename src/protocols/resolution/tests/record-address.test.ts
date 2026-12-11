// What a record that names content by an id, a key or a DNS name's published value asks of the row that serves its scheme, and what that row's answer must say to be believed.

import { describe, expect, it } from 'vitest'
import { dnsNameOf, publishedPointerOf, readPointerOf, recordAddressOf } from '../record-address.js'
import type { NameRecord } from '../records.js'
import { parseReference, referenceCid } from '../../swarm/reference.js'
import { arweaveContent, ipfsContent, ipnsKey, swarmContent } from './content-pointers.test-helpers.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const KEY = 'k51qzi5uqu5dgtwmsgn9hnlo4oj2zkg6dealewvsaq9h9gwd454si59i0vpl0s'

describe('the address a record names', () => {
  it('is the content id of a pointer by id, spelled only as it is written, and confirmed by the identity form of its type', () => {
    const address = recordAddressOf({ type: 'contenthash', pointer: ipfsContent(CID) })
    expect(address).toMatchObject({ written: CID, noun: 'content' })
    expect(address?.spelledAs(CID)).toBe(true)
    expect(address?.spelledAs(CID.toUpperCase())).toBe(false)
    expect(address?.identifies(`cid:${CID}`)).toBe(true)
    expect(address?.identifies(`ipfs:${CID}`)).toBe(false)
    expect(address?.identifies(`cid:${CID.slice(0, -1)}a`)).toBe(false)
  })

  it('is the key of a pointer by key, spelled only as it is written', () => {
    const address = recordAddressOf({ type: 'contenthash', pointer: ipnsKey(KEY) })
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
    expect(dnsNameOf({ pointer: ipfsContent(CID) })).toBeUndefined()
  })
})

describe('the identity the content a DNS name published is read as', () => {
  const V0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
  const V1 = 'bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34'
  const named = (value: string) => recordAddressOf({ type: 'contenthash', pointer: { kind: 'dnslink', domain: 'example.org', target: value } })

  it('is the one its value names in the canonical form, so a report of another content is refused, and a value written in an older form is still the same content', () => {
    expect(named(`/ipfs/${CID}`)?.identifies(`cid:${CID}`)).toBe(true)
    expect(named(`/ipfs/${CID}`)?.identifies(`cid:${V1}`)).toBe(false)
    expect(named(`/ipfs/${V0}`)?.identifies(`cid:${V1}`)).toBe(true)
    expect(named(`/ipfs/${V0}`)?.identifies(`cid:${CID}`)).toBe(false)
  })

  it('is fixed by nothing when the value names a key, which the row follows itself, so the report need only be one the type allows', () => {
    expect(named(`/ipns/${KEY}`)?.identifies(`cid:${CID}`)).toBe(true)
  })

  it('is read as the pointer the value names, only for a DNS name whose value was read', () => {
    expect(publishedPointerOf('ipfs', { kind: 'dnslink', domain: 'example.org', target: `/ipfs/${V0}` })).toEqual(ipfsContent(V1))
    expect(publishedPointerOf('ipfs', { kind: 'dnslink', domain: 'example.org' })).toBeUndefined()
    expect(publishedPointerOf('ipfs', ipfsContent(CID))).toBeUndefined()
    expect(publishedPointerOf('contenthash', { kind: 'dnslink', domain: 'example.org', target: `/ipfs/${CID}` })).toBeUndefined()
  })

  it('is judged with the hop the browser read taken out of the chain, and with a hop a source followed left in it', () => {
    const pointer = { kind: 'dnslink' as const, domain: 'example.org' }
    const read = { step: 'dnslink' as const, domain: 'example.org', target: `/ipfs/${CID}` }
    expect(readPointerOf('ipfs', pointer, [read])).toEqual({ pointer: ipfsContent(CID), followed: [] })
    expect(readPointerOf('ipfs', pointer, [{ ...read, viaSource: 'p0123456789cd' }])).toEqual({ pointer, followed: [{ ...read, viaSource: 'p0123456789cd' }] })
    expect(readPointerOf('ipfs', pointer, [{ ...read, domain: 'other.example' }])).toMatchObject({ pointer })
    expect(readPointerOf('ipfs', ipfsContent(CID), [read])).toEqual({ pointer: ipfsContent(CID), followed: [read] })
  })
})

describe('the address a record that names Swarm content gives a row', () => {
  const REFERENCE = referenceCid(parseReference('ab'.repeat(32)) as NonNullable<ReturnType<typeof parseReference>>)
  const swarm = (cid: string): Pick<NameRecord, 'type' | 'pointer'> => ({ type: 'contenthash', pointer: swarmContent(cid) })

  it('is the id as the record writes it, and the content it names', () => {
    const address = recordAddressOf(swarm(REFERENCE))
    expect(address?.written).toBe(REFERENCE)
    expect(address?.noun).toBe('content')
    expect(address?.spelledAs(REFERENCE)).toBe(true)
    expect(address?.spelledAs(REFERENCE.toUpperCase())).toBe(false)
  })

  it('accepts only the identity the id names: a report of another content, or of no form of the record type, is refused', () => {
    const address = recordAddressOf(swarm(REFERENCE))
    expect(address?.identifies(`cid:${REFERENCE}`)).toBe(true)
    expect(address?.identifies(`cid:${referenceCid(parseReference('cd'.repeat(32)) as NonNullable<ReturnType<typeof parseReference>>)}`)).toBe(false)
    expect(address?.identifies('btih:00')).toBe(false)
  })
})

describe('the address a record that names Arweave content gives a row', () => {
  const ARWEAVE = 'a'.repeat(43)
  const arweave = (): Pick<NameRecord, 'type' | 'pointer'> => ({ type: 'arw', pointer: arweaveContent(ARWEAVE) })

  it('is the transaction id as the record writes it, and the content it names', () => {
    const address = recordAddressOf(arweave())
    expect(address?.written).toBe(ARWEAVE)
    expect(address?.noun).toBe('content')
    expect(address?.spelledAs(ARWEAVE)).toBe(true)
    expect(address?.spelledAs(ARWEAVE.toUpperCase())).toBe(false)
  })

  it('accepts only the identity the transaction id names: a report of another transaction, or of no form of the record type, is refused', () => {
    const address = recordAddressOf(arweave())
    expect(address?.identifies(`arw:${ARWEAVE}`)).toBe(true)
    expect(address?.identifies(`arw:${'b'.repeat(43)}`)).toBe(false)
    expect(address?.identifies('btih:00')).toBe(false)
  })
})
