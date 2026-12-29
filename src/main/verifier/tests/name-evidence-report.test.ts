import { describe, expect, it } from 'vitest'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import { buildSiteTrust, providerIdFor } from '../../browsing/site-trust.js'
import { liveNameEvidence, loadedUnder } from '../name-evidence.js'
import { IPFS_INSTALLED_ROWS, IPFS_WORDS, NODE_ROW_ID as IPFS_NODE } from '../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { checkedByReader } from './reader-checked.test-helpers.js'
import { arweaveContent, ipfsContent } from '../../../protocols/resolution/tests/content-pointers.test-helpers.js'

// What a source reports it loaded is read again here, as the host read it (`../../../standards/record-identity.ts`): the host is the process that
// parses what sources send, so a page's evidence never rests on its word alone.
const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const OTHER_CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const ARWEAVE_ID = 'bNbA3TEQVL60xlgCcqdz4ZPHFZ711cZ3hmkpGttDt_U'
const HEX_64 = 'ab'.repeat(32)
const NOW = 1_790_000_000_000
const ROW = 'https://arweave.example#mirror'
const helios = { id: 'helios', provider: 'Helios', proven: true }
const unproven = { id: 'drpc', provider: 'dRPC', proven: false }

const chain = (answeredBy = helios) => ({ via: 'chain', block: 26_047_527, offchain: false, answeredBy }) as const

function provenance (overrides: Partial<SiteProvenance>): SiteProvenance {
  return {
    host: 'site.eth',
    resolver: 'ens',
    root: { identity: `cid:${CID}` },
    pointers: [{ step: 'contenthash', name: 'site.eth', pointer: ipfsContent(CID), provenance: chain() }],
    ddoc: { status: 'met', refusals: [] },
    mountedAt: NOW - 60_000,
    ...overrides
  }
}

const arweave = (identity: string, extra: Partial<SiteProvenance> = {}): SiteProvenance => provenance({
  root: { identity },
  pointers: [{ step: 'contenthash', name: 'site.eth', pointer: arweaveContent(ARWEAVE_ID), provenance: chain(), record: 'arw' }],
  servedFrom: { source: ROW, record: 'arw', checks: 'verified' },
  ...extra
})

describe('a source that reported the identity its record names', () => {
  it('gives the identity as the content, which a score provider files under its prefix', () => {
    const evidence = liveNameEvidence(arweave(`arw:${ARWEAVE_ID}`), NOW, {}, false, { [ROW]: { type: 'arw', name: 'Arweave mirror' } })
    expect(evidence.content).toEqual({ source: 'live', identity: `arw:${ARWEAVE_ID}`, pointersVerified: true })
    const trust = buildSiteTrust('https://site.eth', null, false, undefined, undefined, NOW, evidence)
    expect(trust.level).toMatchObject({ level: 2, assessable: { kind: 'arw', value: ARWEAVE_ID } })
    expect(providerIdFor(trust)).toBe(`arw:${ARWEAVE_ID}`)
  })

  it('gives a CID a reader reported as cid:<cid> to a score provider as the CID only when the walk marked it verified and named the reader', () => {
    const reported = (served: NonNullable<SiteProvenance['servedFrom']>) => provenance({ root: { identity: `cid:${CID}` }, servedFrom: served })
    const verified = { source: IPFS_NODE, record: 'ipfs' as const, checks: 'verified' as const, checkedBy: { id: IPFS_NODE, name: 'IPFS' } }
    const evidence = liveNameEvidence(reported(verified), NOW, {}, false, IPFS_INSTALLED_ROWS)
    expect(evidence.content).toEqual({ source: 'live', cid: CID, pointersVerified: true })
    const trust = buildSiteTrust('https://site.eth', null, false, undefined, undefined, NOW, evidence)
    expect(trust.level).toMatchObject({ level: 2, assessable: { kind: 'cid', value: CID } })
    expect(providerIdFor(trust)).toBe(`cid:${CID}`)
    for (const served of [{ ...verified, checks: 'unchecked' as const }, { source: IPFS_NODE, record: 'ipfs' as const, checks: 'verified' as const }]) {
      expect(providerIdFor(buildSiteTrust('https://site.eth', null, false, undefined, undefined, NOW, liveNameEvidence(reported(served), NOW, {}, false, IPFS_INSTALLED_ROWS)))).toBeUndefined()
    }
  })

  it('carries a node that cannot prove its answers on to the evidence, like a CID', () => {
    const unprovenFirst = arweave(`arw:${ARWEAVE_ID}`, { pointers: [{ step: 'contenthash', name: 'site.eth', pointer: arweaveContent(ARWEAVE_ID), provenance: chain(unproven), record: 'arw' }] })
    expect(liveNameEvidence(unprovenFirst, NOW).content).toMatchObject({ identity: `arw:${ARWEAVE_ID}`, pointersVerified: false, unprovenBy: 'dRPC' })
  })
})

describe('a source that reported what its record does not allow', () => {
  const refused = (provenanceOf: SiteProvenance) => {
    const evidence = liveNameEvidence(provenanceOf, NOW)
    return { content: evidence.content, row: evidence.rows.find((row) => row.term === 'Report refused')?.value }
  }

  it('gives no content and says why, for an identity other than the one the record names', () => {
    const result = refused(arweave(`arw:${ARWEAVE_ID.toLowerCase()}`))
    expect(result.content).toBeUndefined()
    expect(result.row).toContain(`the record names arw:${ARWEAVE_ID}`)
  })

  it('gives no content for a CID another site is rated under', () => {
    expect(refused(provenance({ root: { identity: `cid:${OTHER_CID}` } })).content).toBeUndefined()
    expect(refused(arweave(`cid:${OTHER_CID}`)).content).toBeUndefined()
  })

  it('does not shorten the page to a server it never named', () => {
    expect(refused(provenance({ root: { kind: 'ddoc', bundleHash: `sha256:${HEX_64}` } })).content).toBeUndefined()
  })

  it('gives a web server only server evidence when it reports an identity the record did not fix', () => {
    const url = 'https://files.example/site'
    const served = provenance({
      root: { identity: `sha256:${HEX_64}` },
      pointers: [{ step: 'contenthash', name: 'site.eth', pointer: { kind: 'url', scheme: 'https', url }, provenance: chain(), record: 'https' }],
      servedFrom: { source: 'https', record: 'https', checks: 'unchecked' }
    })
    expect(refused(served).content).toEqual({ source: 'live', server: 'files.example', protected: true })
  })

  it('accepts what the record names, and says nothing', () => {
    expect(refused(provenance({})).row).toBeUndefined()
    expect(refused(provenance({ servedFrom: checkedByReader('ipfs') })).content).toMatchObject({ cid: CID })
  })
})

describe('loadedUnder, whether a load was one Orivon checked', () => {
  it('is checked for bytes checked against hashes, whichever source sent them', () => {
    expect(loadedUnder(provenance({ servedFrom: { source: IPFS_NODE, record: 'ipfs', checks: 'verified' } }))).toBe('checked')
    expect(loadedUnder(provenance({ servedFrom: { source: 'https', record: 'https', checks: 'ddoc' } }))).toBe('checked')
    expect(loadedUnder(arweave(`arw:${ARWEAVE_ID}`))).toBe('checked')
  })

  it('is unchecked for a web server nothing anchors, and says over which transport: HTTPS, or plain HTTP', () => {
    expect(loadedUnder(provenance({ servedFrom: { source: 'https', record: 'https', checks: 'unchecked' } }))).toBe('unchecked-https')
    expect(loadedUnder(provenance({ servedFrom: { source: 'http', record: 'http', checks: 'unprotected' } }))).toBe('unchecked-http')
  })

  it('is unchecked when the name was answered by a node that cannot prove it, whatever the bytes check against', () => {
    const viaNode = provenance({ pointers: [{ step: 'contenthash', name: 'site.eth', pointer: ipfsContent(CID), provenance: chain(unproven) }], servedFrom: { source: IPFS_NODE, record: 'ipfs', checks: 'verified' } })
    expect(loadedUnder(viaNode)).toBe('unchecked-https')
  })

  it('is checked for a name Helios proved, and for an address that names its own content', () => {
    expect(loadedUnder(provenance({ servedFrom: { source: IPFS_NODE, record: 'ipfs', checks: 'verified' } }))).toBe('checked')
    expect(loadedUnder(provenance({ pointers: [{ step: 'contenthash', name: CID, pointer: ipfsContent(CID), provenance: { via: 'address' } }], servedFrom: { source: IPFS_NODE, record: 'ipfs', checks: 'verified' } }))).toBe('checked')
  })
})

describe('the source that loaded a page, as the popover names it', () => {
  it('names the row and the source as the person reads it, for a row Orivon ships and for one an installed integration brought alike', () => {
    const installed = { ...IPFS_INSTALLED_ROWS, [ROW]: { type: 'arw', name: 'Arweave mirror' } } as const
    expect(liveNameEvidence(arweave(`arw:${ARWEAVE_ID}`), NOW, {}, false, installed).loadedFrom).toMatchObject({ row: ROW, name: 'Arweave mirror' })
    expect(liveNameEvidence(provenance({ servedFrom: { source: IPFS_NODE, record: 'ipfs', checks: 'verified' } }), NOW, {}, false, installed).loadedFrom).toMatchObject({ row: IPFS_NODE, name: IPFS_WORDS.node.name })
  })
})
