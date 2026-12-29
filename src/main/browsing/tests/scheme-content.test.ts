import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import { base36 } from 'multiformats/bases/base36'
import * as Digest from 'multiformats/hashes/digest'
import { contentOfAddress, originOfContentId } from '../scheme-content.js'
import { spellingOfThePackages } from './scheme-spelling.test-helpers.js'
import { ADDRESSES } from '../../../protocols/address.js'
import type { SchemeClaim } from '../../../protocols/scheme-claims.js'
import { claimIpfsAndSwarm, releaseSchemes } from '../../../protocols/tests/package-schemes.test-helpers.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { referenceCid } from '../../../packages/swarm/library/reference.js'
import { canonicalKey } from '../../../packages/ipfs/library/names.js'

const PAGE = 'https://asking.example'
const CID_V1 = 'bafybeieqer67ojhi6q3eiatmrcu3r3mqjehn7hwit2satqjfnljo65fb4q'
const CID_V0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
const REFERENCE = 'ab'.repeat(32)
const POINTER = `0x${'0a1b2c3d4e'.repeat(4)}`
/** A libp2p key written as a CIDv1 in base32: it has the shape of a content id, and the IPFS package spells it as a key in base36. */
const KEY_AS_CID = CID.createV1(0x72, Digest.create(0x12, new Uint8Array(32).fill(7))).toString()

const by = (row: string): SchemeClaim['by'] => ({ row, name: 'Fixture' })
/** The claim of an Ethereum files integration: its addresses name a file by its pointer, an identity that is no content id. */
const ETH: SchemeClaim = { scheme: 'eth', followsNames: false, identity: 'ethfs', by: by('ptheth01') }
/** An integration held for one site's pages, naming the same kind of content as the IPFS one. */
const SCOPED: SchemeClaim = { scheme: 'scoped', followsNames: false, identity: 'ipfs', onlyFrom: 'site.example', by: by('ptscoped1') }
/** An integration whose addresses name no record type: nothing about what they serve is fixed. */
const OPEN: SchemeClaim = { scheme: 'open', followsNames: false, by: by('ptopen001') }

beforeEach(() => { claimIpfsAndSwarm(ETH, SCOPED, OPEN) })
afterEach(() => { releaseSchemes(); routeNothing() })

describe('contentOfAddress -- a spelling that is a content id\'s own', () => {
  it('names the content of ipfs://<cid> and bzz://<cid> without asking anybody', async () => {
    const spelling = spellingOfThePackages()
    const swarm = referenceCid(REFERENCE)
    expect(await contentOfAddress('ipfs', CID_V1, PAGE, spelling.spell)).toEqual({ scheme: 'ipfs', name: CID_V1, kind: 'cid', identity: `cid:${CID_V1}`, origin: `https://${CID_V1}.ipfs.orivon` })
    expect(await contentOfAddress('bzz', swarm, PAGE, spelling.spell)).toEqual({ scheme: 'bzz', name: swarm, kind: 'cid', identity: `cid:${swarm}`, origin: `https://${swarm}.bzz.orivon` })
    expect(spelling.asked).toEqual([])
  })
})

describe('contentOfAddress -- any other spelling is asked of the integration, once, for the page that asks', () => {
  it('reads ipfs://Qm... and ipfs://<base36> as the integration spells them', async () => {
    const spelling = spellingOfThePackages()
    const v1 = 'bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34'
    expect(await contentOfAddress('ipfs', CID_V0, PAGE, spelling.spell)).toMatchObject({ name: v1, identity: `cid:${v1}`, origin: `https://${v1}.ipfs.orivon` })
    const base36Form = CID.parse(CID_V1).toString(base36)
    expect(base36Form).not.toBe(CID_V1)
    expect(await contentOfAddress('ipfs', base36Form, PAGE, spelling.spell)).toMatchObject({ name: CID_V1 })
    expect(spelling.asked).toEqual([{ scheme: 'ipfs', name: CID_V0, partition: PAGE }, { scheme: 'ipfs', name: base36Form, partition: PAGE }])
  })

  it('reads bzz://<64 hex> as the content id of its reference', async () => {
    const spelling = spellingOfThePackages()
    const swarm = referenceCid(REFERENCE)
    expect(await contentOfAddress('bzz', REFERENCE, PAGE, spelling.spell)).toMatchObject({ scheme: 'bzz', name: swarm, kind: 'cid', identity: `cid:${swarm}`, origin: `https://${swarm}.bzz.orivon` })
    expect(spelling.asked).toEqual([{ scheme: 'bzz', name: REFERENCE, partition: PAGE }])
  })

  it('reads an eth:// pointer as the file it names, filed under its pointer without the 0x', async () => {
    const spelling = spellingOfThePackages()
    const lower = POINTER.replace('0x', '')
    expect(await contentOfAddress('eth', POINTER, PAGE, spelling.spell)).toEqual({ scheme: 'eth', name: POINTER, kind: 'ethfs', identity: `ethfs:${lower}`, origin: `https://${POINTER}.eth.orivon` })
    expect(await contentOfAddress('eth', `0x${lower.toUpperCase()}`, PAGE, spelling.spell)).toMatchObject({ name: POINTER, identity: `ethfs:${lower}` })
    // The integration refuses a pointer without its 0x, so no spelling of it is taken for the file's own.
    expect(await contentOfAddress('eth', lower, PAGE, spelling.spell)).toBeUndefined()
    expect(spelling.asked.map((asked) => asked.name)).toEqual([POINTER, `0x${lower.toUpperCase()}`, lower])
  })

  it('names nothing when the integration refuses or does not answer', async () => {
    const silent = async (): Promise<undefined> => undefined
    expect(await contentOfAddress('ipfs', CID_V0, PAGE, silent)).toBeUndefined()
    expect(await contentOfAddress('bzz', REFERENCE, PAGE, silent)).toBeUndefined()
    expect(await contentOfAddress('eth', POINTER, PAGE, silent)).toBeUndefined()
  })

  it('holds the answer to the form the record type fixes, however the integration answers', async () => {
    for (const answer of ['not-a-cid', 'bah5acgza', `${CID_V1}.extra`, CID_V0, '', 'ETH:1']) {
      expect(await contentOfAddress('ipfs', CID_V0, PAGE, async () => answer), answer).toBeUndefined()
    }
    // A Swarm content id is no IPFS one, whoever answers it.
    expect(await contentOfAddress('ipfs', CID_V0, PAGE, async () => referenceCid(REFERENCE))).toBeUndefined()
  })
})

describe('contentOfAddress -- only the first scheme that shares an identity is taken at its word', () => {
  it('asks the second scheme, whose spelling of a key in the shape of a content id is its own base36 one, and takes the first at its word (a divergence from its row)', async () => {
    const spelling = spellingOfThePackages()
    expect(KEY_AS_CID).toMatch(/^baf[a-z2-7]{56}$/)
    expect(await contentOfAddress('ipns', KEY_AS_CID, PAGE, spelling.spell)).toBeUndefined()
    expect(spelling.asked).toEqual([{ scheme: 'ipns', name: KEY_AS_CID, partition: PAGE }])
    expect(canonicalKey(KEY_AS_CID)).toMatch(/^k[a-z0-9]+$/)
    // The same bytes under ipfs:// have the shape of a content id's own spelling, so the fast path takes them as content and asks nobody. The IPFS row would spell them as the key (the helper does: asked, it
    // answers the base36 key), so this is a known divergence of the fast path from the row, not a promise: the mount refuses such an origin, and an install of it fails then, the press given back.
    const asked = spelling.asked.length
    expect(await contentOfAddress('ipfs', KEY_AS_CID, PAGE, spelling.spell)).toMatchObject({ scheme: 'ipfs', name: KEY_AS_CID })
    expect(spelling.asked).toHaveLength(asked)
    expect(await spelling.spell('ipfs', KEY_AS_CID, PAGE)).toBe(canonicalKey(KEY_AS_CID))
  })

  it('names nothing for ipns://<key> and ipns://<name>: what they name is not content spelled by its own identifier', async () => {
    const spelling = spellingOfThePackages()
    expect(await contentOfAddress('ipns', canonicalKey(KEY_AS_CID)!, PAGE, spelling.spell)).toBeUndefined()
    expect(await contentOfAddress('ipns', 'docs.ipfs.tech', PAGE, spelling.spell)).toBeUndefined()
  })
})

describe('contentOfAddress -- nothing widens what an address may name', () => {
  it('reads no scheme that no integration serves, no claim that names no identity, and none held for one site', async () => {
    const spelling = spellingOfThePackages()
    expect(await contentOfAddress('https', CID_V1, PAGE, spelling.spell)).toBeUndefined()
    expect(await contentOfAddress('nothing', CID_V1, PAGE, spelling.spell)).toBeUndefined()
    expect(await contentOfAddress('open', CID_V1, PAGE, spelling.spell)).toBeUndefined()
    // Held for one site: even its own site's lookup reads nothing, since a lookup carries no token of that site's scope.
    expect(await contentOfAddress('scoped', CID_V1, 'https://site.example', spelling.spell)).toBeUndefined()
    expect(spelling.asked).toEqual([])
  })

  it('asks nothing for a name that is not in the shape an integration is asked about', async () => {
    const spelling = spellingOfThePackages()
    for (const name of ['', 'not%20a%20cid', 'a/b', 'x'.repeat(254), 'a b', 'ipfs://x']) expect(await contentOfAddress('ipfs', name, PAGE, spelling.spell), name).toBeUndefined()
    expect(spelling.asked).toEqual([])
  })

  it('reads a name under a top-level domain the browser serves as that name, never as content', async () => {
    routeDomains('eth')
    const spelling = spellingOfThePackages()
    expect(ADDRESSES.nameOrigin('vitalik.eth')).toBeDefined()
    expect(await contentOfAddress('ipfs', 'vitalik.eth', PAGE, spelling.spell)).toBeUndefined()
    expect(await contentOfAddress('ipfs', 'Vitalik.ETH', PAGE, spelling.spell)).toBeUndefined()
    expect(spelling.asked).toEqual([])
  })

  it('asks the integration about such a name with a number after it, which opens no site of the name', async () => {
    routeDomains('eth')
    const spelling = spellingOfThePackages()
    await contentOfAddress('ipfs', 'vitalik.eth:1', PAGE, spelling.spell)
    expect(spelling.asked).toEqual([{ scheme: 'ipfs', name: 'vitalik.eth:1', partition: PAGE }])
  })
})

describe('originOfContentId', () => {
  it('is the origin of the first scheme that reads the id as its own: an IPFS id at ipfs, a Swarm id at bzz', () => {
    expect(originOfContentId(CID_V1)).toBe(`https://${CID_V1}.ipfs.orivon`)
    expect(originOfContentId(referenceCid(REFERENCE))).toBe(`https://${referenceCid(REFERENCE)}.bzz.orivon`)
  })

  it('is none for an id no scheme reads as its own, and for one when the scheme that would is not served', () => {
    expect(originOfContentId(CID_V0)).toBeUndefined()
    expect(originOfContentId(POINTER)).toBeUndefined()
    ADDRESSES.claimSchemes([SCOPED])
    expect(originOfContentId(CID_V1)).toBeUndefined()
    releaseSchemes()
    expect(originOfContentId(CID_V1)).toBeUndefined()
  })
})
