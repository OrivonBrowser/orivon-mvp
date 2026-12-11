import { describe, expect, it } from 'vitest'
import type { ContentPointer, NameRecord, PointerStep, RecordType } from '../../protocols/resolution/records.js'
import { referenceCid } from '../../protocols/swarm/reference.js'
import { checkAddressReport, checkReport, recordIdentity, reportedIdentity } from '../record-identity.js'

const IPFS_CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const OTHER_CID = 'bafybeihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku'
const SWARM_CID = referenceCid('ca6357a08e317d15ec560fef34e4c45f8f19f01c372aa70f169edb7a2c9e5d5e')
const OTHER_SWARM = referenceCid('bb6357a08e317d15ec560fef34e4c45f8f19f01c372aa70f169edb7a2c9e5d5e')
const ARWEAVE_ID = 'bNbA3TEQVL60xlgCcqdz4ZPHFZ711cZ3hmkpGttDt_U'
const OTHER_ARWEAVE = 'cNbA3TEQVL60xlgCcqdz4ZPHFZ711cZ3hmkpGttDt_U'
const HEX_64 = 'ab'.repeat(32)
const HEX_40 = 'cd'.repeat(20)

const record = (pointer: ContentPointer): Pick<NameRecord, 'pointer'> => ({ pointer })
/** What a reader of IPFS or Swarm content reports for `cid`. */
const cidReport = (cid: string) => ({ identity: `cid:${cid}` })
const named = (type: RecordType, pointer: ContentPointer, report: Parameters<typeof checkReport>[2], followed: readonly PointerStep[] = []) => checkReport(type, record(pointer), report, followed)

describe('a record that names content by its hash fixes the identity', () => {
  it('accepts exactly the identity each kind of record names', () => {
    expect(named('ipfs', { kind: 'ipfs', cid: IPFS_CID }, cidReport(IPFS_CID))).toEqual({ ok: true, fixed: true })
    expect(named('bzz', { kind: 'swarm', cid: SWARM_CID }, cidReport(SWARM_CID))).toEqual({ ok: true, fixed: true })
    expect(named('arw', { kind: 'arweave', id: ARWEAVE_ID }, { identity: `arw:${ARWEAVE_ID}` })).toEqual({ ok: true, fixed: true })
    expect(named('magnet', { kind: 'magnet', infohash: HEX_64, version: 2 }, { identity: `btmh:1220${HEX_64}` })).toEqual({ ok: true, fixed: true })
    expect(named('magnet', { kind: 'magnet', infohash: HEX_40, version: 1 }, { identity: `btih:${HEX_40}` })).toEqual({ ok: true, fixed: true })
    expect(named('ethfs', { kind: 'ethfs', pointer: `0x${HEX_40}` }, { identity: `ethfs:${HEX_40}` })).toEqual({ ok: true, fixed: true })
  })

  it('refuses another identity of the same kind, even one a provider rated', () => {
    const refused = named('ipfs', { kind: 'ipfs', cid: IPFS_CID }, cidReport(OTHER_CID))
    expect(refused).toEqual({ ok: false, reason: `the record names cid:${IPFS_CID}, and the source reported cid:${OTHER_CID}` })
    expect(named('bzz', { kind: 'swarm', cid: SWARM_CID }, cidReport(OTHER_SWARM)).ok).toBe(false)
    expect(named('arw', { kind: 'arweave', id: ARWEAVE_ID }, { identity: `arw:${OTHER_ARWEAVE}` }).ok).toBe(false)
    expect(named('magnet', { kind: 'magnet', infohash: HEX_64, version: 2 }, { identity: `btmh:1220${'cd'.repeat(32)}` }).ok).toBe(false)
    expect(named('ethfs', { kind: 'ethfs', pointer: `0x${HEX_40}` }, { identity: `ethfs:${'ef'.repeat(20)}` }).ok).toBe(false)
    expect(named('ethfs', { kind: 'ethfs', pointer: `0x${HEX_40}` }, { identity: `ethfs:0x${HEX_40}` }).ok).toBe(false)
  })

  it('refuses a report of another kind than the record names, whatever the form', () => {
    expect(named('ipfs', { kind: 'ipfs', cid: IPFS_CID }, { identity: `arw:${ARWEAVE_ID}` }).ok).toBe(false)
    expect(named('arw', { kind: 'arweave', id: ARWEAVE_ID }, cidReport(IPFS_CID)).ok).toBe(false)
    expect(named('magnet', { kind: 'magnet', infohash: HEX_64, version: 2 }, { identity: `btih:${HEX_40}` }).ok).toBe(false)
  })

  it('compares in the canonical spelling: hashes in lower case, an Arweave id exactly', () => {
    expect(named('ipfs', { kind: 'ipfs', cid: IPFS_CID.toUpperCase() }, cidReport(IPFS_CID)).ok).toBe(true)
    expect(named('arw', { kind: 'arweave', id: ARWEAVE_ID }, { identity: `arw:${ARWEAVE_ID.toLowerCase()}` }).ok).toBe(false)
  })
})

describe('a mutable pointer leaves the choice to the source, which reports its own kind of identity', () => {
  const pointers: Array<[string, ContentPointer, readonly PointerStep[]]> = [
    ['an IPNS key', { kind: 'ipns-key', key: 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8' }, []],
    ['a DNSLink', { kind: 'dnslink', domain: 'example.org' }, []],
    ['a Swarm feed', { kind: 'swarm', cid: SWARM_CID }, [{ step: 'swarm-feed', owner: '0x' + '11'.repeat(20), topic: 'a'.repeat(64), index: 3n, target: OTHER_SWARM }]]
  ]

  it('accepts any identifier of the record type, and does not say the record fixed it', () => {
    expect(named('ipfs', pointers[0]![1], cidReport(OTHER_CID), pointers[0]![2])).toEqual({ ok: true, fixed: false })
    expect(named('ipfs', pointers[1]![1], cidReport(OTHER_CID), pointers[1]![2])).toEqual({ ok: true, fixed: false })
    expect(named('bzz', pointers[2]![1], cidReport(OTHER_SWARM), pointers[2]![2])).toEqual({ ok: true, fixed: false })
  })

  it('still refuses an identifier of another kind', () => {
    for (const [, pointer, followed] of pointers.slice(0, 2)) expect(named('ipfs', pointer, { identity: `arw:${ARWEAVE_ID}` }, followed).ok).toBe(false)
    expect(named('bzz', pointers[2]![1], cidReport(IPFS_CID), pointers[2]![2]).ok).toBe(false)
  })

  it('does not treat an IPNS record the source followed as the record naming the content', () => {
    expect(recordIdentity({ kind: 'ipfs', cid: IPFS_CID }, [{ step: 'ipns-record', key: 'k', sequence: 1n, target: OTHER_CID }])).toBeUndefined()
    expect(recordIdentity({ kind: 'ipfs', cid: IPFS_CID })).toBe(`cid:${IPFS_CID}`)
  })
})

describe('a source reports only the kind of identity of its own record type', () => {
  it('refuses an IPFS identifier from an Arweave or torrent source, and a Swarm one from an IPFS source', () => {
    expect(named('arw', { kind: 'arweave', id: ARWEAVE_ID }, cidReport(IPFS_CID)).ok).toBe(false)
    expect(named('magnet', { kind: 'ipns-key', key: 'k' }, cidReport(IPFS_CID)).ok).toBe(false)
    expect(named('ipfs', { kind: 'dnslink', domain: 'example.org' }, cidReport(SWARM_CID)).ok).toBe(false)
  })

  it('lets a web server report a hash of its files or the DDOC tree its name anchors, and nothing else', () => {
    const url: ContentPointer = { kind: 'url', scheme: 'https', url: 'https://example.org/' }
    expect(named('https', url, { identity: `sha256:${HEX_64}` })).toEqual({ ok: true, fixed: false })
    expect(named('http', url, { kind: 'ddoc', bundleHash: HEX_64 })).toEqual({ ok: true, fixed: false })
    expect(named('https', url, cidReport(IPFS_CID)).ok).toBe(false)
    expect(named('https', url, { identity: `arw:${ARWEAVE_ID}` }).ok).toBe(false)
  })

  it('refuses a DDOC bundle from a source that is not a web server', () => {
    expect(named('ipfs', { kind: 'ipfs', cid: IPFS_CID }, { kind: 'ddoc', bundleHash: HEX_64 }).ok).toBe(false)
    expect(named('arw', { kind: 'arweave', id: ARWEAVE_ID }, { kind: 'ddoc', bundleHash: HEX_64 }).ok).toBe(false)
  })

  it('refuses an identifier longer than the formats allow, quoting only its start', () => {
    const refused = named('arw', { kind: 'ipns-key', key: 'k' }, { identity: `arw:${'x'.repeat(500)}` })
    expect(refused.ok).toBe(false)
    expect(refused.ok ? '' : refused.reason.length).toBeLessThan(200)
  })
})

describe('what a source need not report', () => {
  it('accepts a source that vouches for no identity, whatever the record names', () => {
    expect(named('ipfs', { kind: 'ipfs', cid: IPFS_CID }, undefined)).toEqual({ ok: true, fixed: false })
    expect(named('https', { kind: 'url', scheme: 'https', url: 'https://example.org/' }, undefined)).toEqual({ ok: true, fixed: false })
  })

  it('refuses any identity from a record type nothing defines', () => {
    expect(named('ddoc', { kind: 'ddoc-root', bundleHash: HEX_64 }, cidReport(IPFS_CID)).ok).toBe(false)
  })

  it('names a report the way a score provider files it', () => {
    expect(reportedIdentity({ identity: `cid:${IPFS_CID}` })).toBe(`cid:${IPFS_CID}`)
    expect(reportedIdentity({ identity: `arw:${ARWEAVE_ID}` })).toBe(`arw:${ARWEAVE_ID}`)
    expect(reportedIdentity({ kind: 'ddoc', bundleHash: HEX_64 })).toBeUndefined()
  })
})

describe('an address that is the identity itself', () => {
  it('fixes the identity a source reports, when the address is the value of a form the record type fixes by the record', () => {
    expect(checkAddressReport('ipfs', IPFS_CID, { identity: `cid:${IPFS_CID}` })).toEqual({ ok: true, fixed: true })
    expect(checkAddressReport('ipfs', IPFS_CID, { kind: 'ddoc', bundleHash: HEX_64 })).toEqual({ ok: true, fixed: false })
  })

  it('refuses the identity of other content than the address names', () => {
    const refused = checkAddressReport('ipfs', IPFS_CID, { identity: `cid:${OTHER_CID}` })
    expect(refused.ok).toBe(false)
    expect(checkAddressReport('ipfs', IPFS_CID, { identity: 'arw:something' }).ok).toBe(false)
  })

  it('fixes nothing when the source reports none, or the address is not an identifier of the type', () => {
    expect(checkAddressReport('ipfs', IPFS_CID, undefined)).toEqual({ ok: true, fixed: false })
    expect(checkAddressReport('ipfs', 'hello', { identity: `cid:${IPFS_CID}` })).toEqual({ ok: true, fixed: false })
    expect(checkAddressReport('https', IPFS_CID, { identity: `cid:${IPFS_CID}` }).ok).toBe(false)
  })
})
