import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { identifierOfName, shownAt } from '../shown-name.js'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { claimIpfsAndSwarm, ipfsAndSwarmClaims } from '../../../protocols/tests/package-schemes.test-helpers.js'
import { referenceCid } from '../../../packages/swarm/library/reference.js'
import { canonicalKey } from '../../../packages/ipfs/library/names.js'
import { canonicalContentId } from '../../../standards/content-id.js'
import { CID as Cid } from 'multiformats/cid'
import { base36 } from 'multiformats/bases/base36'
import * as Digest from 'multiformats/hashes/digest'
import { canonicalScoreName, nameBinding } from '../../../trust/name-binding.js'

const CID = 'bafybeieqer67ojhi6q3eiatmrcu3r3mqjehn7hwit2satqjfnljo65fb4q'
const CID_V0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
const PEER_ID = '12D3KooWD3bfmNbuuuVCYwZjnqcSUvkgu4KmtXu8X3Go5GULdqMj'
const REFERENCE = 'ab'.repeat(32)

describe('shownAt', () => {
  // `ipfs://`, `ipns://` and `bzz://` are served while the packages' claims are in the table.
  beforeEach(() => { claimIpfsAndSwarm() })
  afterEach(() => { BUILTIN_ADDRESSES.claimSchemes([]) })

  it('names a top-level-domain name as itself', () => {
    expect(shownAt('https://bisq.eth', undefined, false)).toEqual({ kind: 'name', name: 'bisq.eth' })
    expect(shownAt('https://Sub.Bisq.ETH', undefined, false)).toEqual({ kind: 'name', name: 'sub.bisq.eth' })
  })

  it('names an ipns origin by the ipns:// form a provider lists', () => {
    const key = canonicalKey(PEER_ID)!
    expect(shownAt(`https://${key}.ipns.orivon`, undefined, false)).toEqual({ kind: 'name', name: `ipns://${key}` })
    expect(shownAt('https://docs-ipfs-tech.ipns.orivon', undefined, false)).toEqual({ kind: 'name', name: 'ipns://docs.ipfs.tech' })
  })

  it('names a key in the k51 form, and a key of another shape in no form a provider lists', () => {
    const rsa = Cid.createV1(0x72, Digest.create(0x12, new Uint8Array(32).fill(7))).toString(base36)
    expect(rsa.startsWith('k51')).toBe(false)
    const at = shownAt(`https://${rsa}.ipns.orivon`, undefined, false)
    expect(at).toEqual({ kind: 'unnamed' })
    expect(nameBinding([`ipns://${rsa}`], at)).toBe('unlisted')
    const key = canonicalKey(PEER_ID)!
    expect(nameBinding([`ipns://${key}`], shownAt(`https://${key}.ipns.orivon`, undefined, false))).toBe('listed')
  })

  it('names an ipns host as the lower case name an evaluation lists', () => {
    const at = shownAt('https://docs-ipfs-tech.ipns.orivon', undefined, false)
    expect(at.kind === 'name' ? canonicalScoreName(at.name) : undefined).toBe('ipns://docs.ipfs.tech')
    expect(nameBinding(['ipns://docs.ipfs.tech'], at)).toBe('listed')
    expect(nameBinding(['ipns://other.ipfs.tech'], at)).toBe('unlisted')
  })

  it('is unnamed for an ipns origin whose name is neither a key nor a host', () => {
    expect(shownAt('https://notakey.ipns.orivon', undefined, false)).toEqual({ kind: 'unnamed' })
  })

  it('is the own address for an ipfs origin whose cid is the one judged', () => {
    expect(shownAt(`https://${CID}.ipfs.orivon`, `cid:${CID}`, false)).toEqual({ kind: 'own-address' })
  })

  it('is unnamed for an ipfs origin when the judged id is another content, or none', () => {
    expect(shownAt(`https://${CID}.ipfs.orivon`, 'cid:bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi', false)).toEqual({ kind: 'unnamed' })
    expect(shownAt(`https://${CID}.ipfs.orivon`, undefined, false)).toEqual({ kind: 'unnamed' })
    expect(shownAt(`https://${CID}.ipfs.orivon`, `sha256:${'a'.repeat(64)}`, false)).toEqual({ kind: 'unnamed' })
  })

  it('compares a CIDv0 by its CIDv1 form', () => {
    const v1 = canonicalContentId(CID_V0)!
    expect(shownAt(`https://${v1}.ipfs.orivon`, `cid:${v1}`, false)).toEqual({ kind: 'own-address' })
  })

  it('is the own address for a swarm origin whose reference is the one judged', () => {
    const cid = referenceCid(REFERENCE)
    expect(shownAt(`https://${cid}.bzz.orivon`, `cid:${cid}`, false)).toEqual({ kind: 'own-address' })
    expect(shownAt(`https://${cid}.bzz.orivon`, `cid:${CID}`, false)).toEqual({ kind: 'unnamed' })
  })

  it('is unnamed for a label the record type\'s form does not hold, whatever is judged: a canonical content id shorter than that form (an identity-hash one) and a cut one', () => {
    const other = 'bafkqaaa'
    expect(canonicalContentId(other)).toBe(other)
    expect(shownAt(`https://${other}.ipfs.orivon`, `cid:${other}`, false)).toEqual({ kind: 'unnamed' })
    expect(shownAt(`https://${CID.slice(0, -1)}.ipfs.orivon`, `cid:${CID.slice(0, -1)}`, false)).toEqual({ kind: 'unnamed' })
  })

  it('names no web3 address, which a provider cannot list, and no address of a scheme nobody claims', () => {
    BUILTIN_ADDRESSES.claimSchemes([...ipfsAndSwarmClaims(), { scheme: 'web3', followsNames: false, by: { row: 'p0123456789ab', name: 'Fixture protocol' } }])
    expect(shownAt('https://bisq-eth.web3.orivon', undefined, false)).toEqual({ kind: 'unnamed' })
    expect(shownAt('https://bisq-eth.web3.orivon', 'address:web3://bisq.eth', false)).toEqual({ kind: 'own-address' })
    expect(shownAt('https://bisq-eth.nobody.orivon', 'address:nobody://bisq.eth', false)).toEqual({ kind: 'unnamed' })
  })

  it('names a plain https host as itself', () => {
    expect(shownAt('https://Example.com', undefined, false)).toEqual({ kind: 'name', name: 'example.com' })
  })

  it('is unnamed for a plain http origin, a port, and anything that is no origin', () => {
    expect(shownAt('http://example.com', undefined, false)).toEqual({ kind: 'unnamed' })
    expect(shownAt('https://example.com:8443', undefined, false)).toEqual({ kind: 'unnamed' })
    expect(shownAt('not an origin', undefined, false)).toEqual({ kind: 'unnamed' })
    expect(shownAt('https://something.arweave.orivon', undefined, false)).toEqual({ kind: 'unnamed' })
  })

  it('is developer mode for any origin a local developer hash is set for', () => {
    expect(shownAt('http://127.0.0.1:8875', 'sha256:x', true)).toEqual({ kind: 'developer-mode' })
    expect(shownAt('http://127.0.0.1:8875', 'sha256:x', false)).toEqual({ kind: 'unnamed' })
  })
})

describe('shownAt, for a page an integration serves for a scheme it claims', () => {
  afterEach(() => { BUILTIN_ADDRESSES.claimSchemes([]) })
  const claim = (): void => { BUILTIN_ADDRESSES.claimSchemes([{ scheme: 'fixproto', followsNames: false, by: { row: 'p0123456789ab', name: 'Fixture protocol' } }]) }

  it('is the own address when the identifier judged is the one that address is filed under', () => {
    claim()
    expect(shownAt('https://hello.fixproto.orivon', 'address:fixproto://hello', false)).toEqual({ kind: 'own-address' })
    expect(shownAt('https://my-site-name.fixproto.orivon', 'address:fixproto://my.site.name', false)).toEqual({ kind: 'own-address' })
  })

  it('is the own address, for a scheme whose integration declares a content-id record type, when the identifier judged is the CID the address names', () => {
    BUILTIN_ADDRESSES.claimSchemes([{ scheme: 'fixproto', followsNames: false, identity: 'ipfs', by: { row: 'p0123456789ab', name: 'Fixture protocol' } }])
    const cid = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
    const other = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
    expect(shownAt(`https://${cid}.fixproto.orivon`, `cid:${cid}`, false)).toEqual({ kind: 'own-address' })
    expect(shownAt(`https://${cid}.fixproto.orivon`, `cid:${other}`, false)).toEqual({ kind: 'unnamed' })
    expect(shownAt(`https://${cid}.fixproto.orivon`, `address:fixproto://${cid}`, false)).toEqual({ kind: 'unnamed' })
  })

  it('is the own address, for a scheme whose integration declares an identity, when the identifier judged is the identity its mount reports for the name', () => {
    BUILTIN_ADDRESSES.claimSchemes([{ scheme: 'fixproto', followsNames: false, identity: 'ethfs', by: { row: 'p0123456789ab', name: 'Fixture protocol' } }])
    const pointer = 'ab'.repeat(20)
    expect(shownAt(`https://0x${pointer}.fixproto.orivon`, `ethfs:${pointer}`, false)).toEqual({ kind: 'own-address' })
    expect(shownAt(`https://0x${pointer}.fixproto.orivon`, `address:fixproto://0x${pointer}`, false)).toEqual({ kind: 'unnamed' })
    expect(shownAt(`https://0x${pointer}.fixproto.orivon`, `ethfs:${'cd'.repeat(20)}`, false)).toEqual({ kind: 'unnamed' })
  })

  it('is unnamed when another identifier was judged, or none', () => {
    claim()
    expect(shownAt('https://hello.fixproto.orivon', 'address:fixproto://other', false)).toEqual({ kind: 'unnamed' })
    expect(shownAt('https://hello.fixproto.orivon', `cid:${CID}`, false)).toEqual({ kind: 'unnamed' })
    expect(shownAt('https://hello.fixproto.orivon', undefined, false)).toEqual({ kind: 'unnamed' })
  })

  it('is unnamed once the scheme is no longer claimed', () => {
    expect(shownAt('https://hello.fixproto.orivon', 'address:fixproto://hello', false)).toEqual({ kind: 'unnamed' })
  })
})

describe('identifierOfName', () => {
  const pointer = 'ab'.repeat(20)

  it('is the cid: identifier of a name in the form its record type fixes for a content id', () => {
    expect(identifierOfName('ipfs', CID)).toBe(`cid:${CID}`)
    expect(identifierOfName('bzz', referenceCid(REFERENCE))).toBe(`cid:${referenceCid(REFERENCE)}`)
  })

  it('is the record type\'s own identifier for a name without its 0x, whichever way it is written', () => {
    expect(identifierOfName('ethfs', `0x${pointer}`)).toBe(`ethfs:${pointer}`)
    expect(identifierOfName('ethfs', pointer)).toBe(`ethfs:${pointer}`)
  })

  it('is undefined for a name that is no identifier of the record type, and for a record type that does not exist', () => {
    expect(identifierOfName('ipfs', CID_V0)).toBeUndefined()
    expect(identifierOfName('ipfs', CID.toUpperCase())).toBeUndefined()
    expect(identifierOfName('ipfs', referenceCid(REFERENCE))).toBeUndefined()
    expect(identifierOfName('bzz', CID)).toBeUndefined()
    expect(identifierOfName('ethfs', `0x${pointer.slice(1)}`)).toBeUndefined()
    expect(identifierOfName('nothing', CID)).toBeUndefined()
  })
})
