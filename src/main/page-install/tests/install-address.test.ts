import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CID as Cid } from 'multiformats/cid'
import * as Digest from 'multiformats/hashes/digest'
import { claimIpfsAndSwarm, releaseSchemes } from '../../../protocols/tests/package-schemes.test-helpers.js'
import type { SchemeClaim } from '../../../protocols/scheme-claims.js'
import { spellingOfThePackages } from '../../browsing/tests/scheme-spelling.test-helpers.js'
import { contentName, isBundleHash } from '../install-address.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const CID_V0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
const CID_V0_AS_V1 = 'bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34'
const REFERENCE = 'ab'.repeat(32)
const PAGE = 'https://store.example'
/** A libp2p key written as a CIDv1 in base32: it has the shape of a content id. */
const KEY_AS_CID = Cid.createV1(0x72, Digest.create(0x12, new Uint8Array(32).fill(7))).toString()
const ETH: SchemeClaim = { scheme: 'eth', followsNames: false, identity: 'ethfs', by: { row: 'ptetheth1', name: 'EthFS' } }
const SCOPED: SchemeClaim = { scheme: 'scoped', followsNames: false, identity: 'ipfs', onlyFrom: 'site.example', by: { row: 'ptscoped1', name: 'Scoped' } }

describe('the address a page names a bundle by', () => {
  beforeEach(() => { claimIpfsAndSwarm(ETH, SCOPED) })
  afterEach(() => { releaseSchemes() })

  it('is a content identifier of an address an integration serves, at the origin of that content, with nobody asked for its own spelling', async () => {
    const spelling = spellingOfThePackages()
    expect(await contentName(`ipfs://${CID}`, PAGE, spelling.spell)).toEqual({ origin: `https://${CID}.ipfs.orivon`, cid: CID })
    expect(spelling.asked).toEqual([])
  })

  it('is a Swarm reference, served at the origin of that content, the integration asked once for its spelling', async () => {
    const spelling = spellingOfThePackages()
    const name = await contentName(`bzz://${REFERENCE}`, PAGE, spelling.spell)
    expect(name?.origin).toMatch(/^https:\/\/[a-z0-9]+\.bzz\.orivon$/)
    // The origin carries the reference's own content identifier: that is the root the manifest must be read from.
    expect(name?.origin).toBe(`https://${name?.cid ?? ''}.bzz.orivon`)
    expect(spelling.asked).toEqual([{ scheme: 'bzz', name: REFERENCE, partition: PAGE }])
  })

  it('is read as its integration spells it: a CIDv0 pins its CIDv1', async () => {
    const spelling = spellingOfThePackages()
    expect(await contentName(`ipfs://${CID_V0}`, PAGE, spelling.spell)).toEqual({ origin: `https://${CID_V0_AS_V1}.ipfs.orivon`, cid: CID_V0_AS_V1 })
    expect(spelling.asked).toEqual([{ scheme: 'ipfs', name: CID_V0, partition: PAGE }])
  })

  it('is nothing that a name, a key, a path or another scheme can stand for', async () => {
    for (const address of ['', 'ipfs://', `ipfs://${CID}/index.html`, `ipfs://${CID}/`, `ipfs://${CID}?x=1`, 'ipfs://vitalik.eth', 'ipns://k51qzi5uqu5dieergd022quytrbuyeiig2craxag5q94mlwa4q4u0kvmdkf39j', 'bzz://swarm.eth', `bzz://${REFERENCE.slice(1)}`, 'https://example.com', `https://${CID}.ipfs.orivon`, `http://${CID}.ipfs.orivon`, `IPFS://${CID}`, ` ipfs://${CID}`, `ipfs://${CID} `, 'ipfs://not a cid']) {
      expect(await contentName(address, PAGE, spellingOfThePackages().spell), JSON.stringify(address)).toBeUndefined()
    }
  })

  it('is nothing when the integration does not give a spelling', async () => {
    expect(await contentName(`ipfs://${CID_V0}`, PAGE, async () => undefined)).toBeUndefined()
    expect(await contentName(`bzz://${REFERENCE}`, PAGE, async () => undefined)).toBeUndefined()
  })

  it('is no key an integration names in the shape of a content identifier, since its integration spells it as a key', async () => {
    const spelling = spellingOfThePackages()
    // A libp2p key written as a CIDv1 in base32 has the shape of a content id; ipns:// spells it in base36, which is no content id.
    expect(await contentName(`ipns://${KEY_AS_CID}`, PAGE, spelling.spell)).toBeUndefined()
    expect(spelling.asked.map((asked) => asked.scheme)).toEqual(['ipns'])
  })

  it('is nothing an install may not pin: a file of a chain, and an address held for one site, which is not asked at all', async () => {
    const spelling = spellingOfThePackages()
    expect(await contentName(`eth://0x${'0a1b2c3d4e'.repeat(4)}`, PAGE, spelling.spell)).toBeUndefined()
    expect(await contentName(`scoped://${CID}`, 'https://site.example', spelling.spell)).toBeUndefined()
    expect(spelling.asked.map((asked) => asked.scheme)).toEqual(['eth'])
  })
})

describe('the hash a page names', () => {
  it('is `sha256:` and 64 lower-case hex digits, as the install computes a bundle\'s root', () => {
    expect(isBundleHash(`sha256:${'a1'.repeat(32)}`)).toBe(true)
  })

  it('is nothing else', () => {
    for (const text of ['', 'sha256:', `sha256:${'a'.repeat(63)}`, `sha256:${'a'.repeat(65)}`, `sha256:${'A'.repeat(64)}`, `SHA256:${'a'.repeat(64)}`, 'a'.repeat(64), `sha256:${'g'.repeat(64)}`, `sha256:${'a'.repeat(64)}\n`]) {
      expect(isBundleHash(text), JSON.stringify(text)).toBe(false)
    }
  })
})
