import { describe, expect, it } from 'vitest'
import type { ContentPointer } from '../../../protocols/resolution/records.js'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import type { DdocVerdict } from '../../../trust/ddoc.js'
import { websiteLevel } from '../../../trust/website-level.js'
import type { ContentEvidence } from '../../../trust/website-level.js'
import { liveNameEvidence, withoutReadersCheck } from '../name-evidence.js'
import { protocolNameEvidence, provenanceOfDocument } from '../protocol-evidence.js'
import { ipfsContent, ipnsKey } from '../../../protocols/resolution/tests/content-pointers.test-helpers.js'

// A page any of whose files failed its check is never shown above Level 1, whichever reader read it and however the page is known: by its CID, by an identity a source reported, by a contract an integration
// read, or by its typed address. The mount says so in `ddoc` (`failed`, with the path), and every kind of evidence made from it carries that.
const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const KEY = 'k51qzi5uqu5dipklqpo2uq7advlajxx5wxob0mwyqbxb5zu4htblc4bjipy834'
const NOW = 1_790_000_000_000
const READER = { id: 'ipfs', name: 'IPFS' }
const CLAIM = 'pclaim000001'
const FAILED: SiteProvenance['ddoc'] = { status: 'failed', resource: '/app.js', refusals: [{ source: 'ipfs', resource: '/app.js' }] }
const MET: SiteProvenance['ddoc'] = { status: 'met', refusals: [] }
const UNCHECKED: SiteProvenance['ddoc'] = { status: 'unchecked', refusals: [] }
const helios = { via: 'chain' as const, block: 1, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } }
const none = { status: 'not-published' } as DdocVerdict
const levelOf = (content: ContentEvidence | undefined): number | undefined => content === undefined ? undefined : websiteLevel(content, none, undefined, false).level

const read = (pointer: ContentPointer, identity: string, served: SiteProvenance['servedFrom'], ddoc: SiteProvenance['ddoc']): SiteProvenance => ({
  host: 'site.eth', resolver: 'ens', root: { identity }, ddoc, mountedAt: NOW - 60_000, ...(served === undefined ? {} : { servedFrom: served }),
  pointers: [{ step: 'contenthash', name: 'site.eth', pointer, provenance: helios, record: 'ipfs' }]
})
const checked = { source: 'ipfs', record: 'ipfs' as const, checks: 'verified' as const, checkedBy: READER }

describe('the level of a name whose reader refused a file as failing its check', () => {
  it('is Level 1 for the CID a reader checked, and says which file failed, where the same mount that failed nothing is Level 2', () => {
    const fine = liveNameEvidence(read(ipfsContent(CID), `cid:${CID}`, checked, MET), NOW).content
    expect(fine).toMatchObject({ cid: CID })
    expect(levelOf(fine)).toBe(2)
    const failed = liveNameEvidence(read(ipfsContent(CID), `cid:${CID}`, checked, FAILED), NOW).content
    expect(failed).toMatchObject({ source: 'live', cid: CID, failedResource: '/app.js' })
    expect(websiteLevel(failed as ContentEvidence, none, undefined, false)).toMatchObject({ level: 1, because: expect.stringContaining('/app.js') })
  })

  it('is Level 1 when the reader\'s word does not count, and for a key\'s CID', () => {
    const held = withoutReadersCheck(read(ipfsContent(CID), `cid:${CID}`, checked, FAILED))
    expect(liveNameEvidence(held, NOW).content).toMatchObject({ identity: `cid:${CID}`, failedResource: '/app.js' })
    expect(levelOf(liveNameEvidence(held, NOW).content)).toBe(1)
    const keyed = read(ipnsKey(KEY), `cid:${CID}`, { source: 'ipfs', record: 'ipfs', checks: 'unchecked', keyedBy: READER }, FAILED)
    expect(liveNameEvidence(keyed, NOW).content).toMatchObject({ cid: CID, keyedBy: 'IPFS', failedResource: '/app.js' })
    expect(levelOf(liveNameEvidence(keyed, NOW).content)).toBe(1)
  })

  it('is Level 1 for a contract an integration read', () => {
    const address = '0x00000000000000000000000000000000000A1101'
    const via = { id: 'p0123456789ab', name: 'web3:// on Ethereum', scheme: 'web3', spelling: address.toLowerCase() }
    const contract = (ddoc: SiteProvenance['ddoc']): SiteProvenance => ({
      host: 'x.example', resolver: 'integration', root: { identity: `eip155:1:${address.toLowerCase()}@19000000` }, ddoc, mountedAt: NOW - 60_000,
      pointers: [{ step: 'contenthash', name: 'x.example', pointer: { kind: 'web3', address, chain: 'eth' }, provenance: { via: 'integration', provider: 'Names', proven: false }, record: 'web3' }],
      servedFrom: { source: 'web3', record: 'web3', checks: 'unchecked', via }
    })
    expect(levelOf(liveNameEvidence(contract(UNCHECKED), NOW).content)).toBe(2)
    expect(liveNameEvidence(contract(FAILED), NOW).content).toMatchObject({ address: `web3://${address.toLowerCase()}`, failedResource: '/app.js' })
    expect(levelOf(liveNameEvidence(contract(FAILED), NOW).content)).toBe(1)
  })
})

describe('the level of a typed address whose reader refused a file as failing its check', () => {
  const page = { scheme: 'ipfs', name: CID, integration: 'Mynet reader' }
  const hop = { step: 'contenthash', name: CID, pointer: ipfsContent(CID), provenance: { via: 'address' } } as const
  const mount = (served: SiteProvenance['servedFrom'], ddoc: SiteProvenance['ddoc'], pointers: SiteProvenance['pointers'] = []): SiteProvenance =>
    ({ host: `${CID}.ipfs.orivon`, resolver: CLAIM, source: { id: CLAIM, name: 'Mynet reader' }, root: { identity: `cid:${CID}` }, pointers, ddoc, mountedAt: NOW - 60_000, ...(served === undefined ? {} : { servedFrom: served }) })
  const verified = { source: CLAIM, record: 'ipfs', checks: 'verified', checkedBy: { id: 'https://reader.example#reader@ipfs', name: 'IPFS Mynet reader' } } as const

  it('is Level 1 for a page known by its address, and its words are the danger a failed check is', () => {
    const fine = protocolNameEvidence(mount({ source: CLAIM, checks: 'unchecked' }, UNCHECKED), page, NOW, false)
    expect(levelOf(fine.content)).toBe(2)
    expect(fine.loadedFrom?.tone).toBe('warn')
    const failed = protocolNameEvidence(mount({ source: CLAIM, checks: 'unchecked' }, FAILED), page, NOW, false)
    expect(failed.content).toMatchObject({ address: `ipfs://${CID}`, failedResource: '/app.js' })
    expect(levelOf(failed.content)).toBe(1)
    expect(failed.loadedFrom?.tone).toBe('danger')
  })

  it('is Level 1 for a page a reader checked and the address names outright, whose CID is still the one a provider is asked about', () => {
    const failed = protocolNameEvidence(mount(verified, FAILED, [hop]), page, NOW, false)
    expect(failed.content).toMatchObject({ cid: CID, failedResource: '/app.js' })
    expect(levelOf(failed.content)).toBe(1)
    expect(failed.loadedFrom).toMatchObject({ tone: 'danger', checkedBy: { name: 'IPFS Mynet reader' } })
    expect(levelOf(protocolNameEvidence(mount(verified, MET, [hop]), page, NOW, false).content)).toBe(2)
  })

  it('keeps the failed check of a mount for a document another row served, since the page\'s other files may still come from the mount', () => {
    const other = provenanceOfDocument(mount(verified, FAILED), { row: 'pold000000001', name: 'Mynet reader from https://old.example' })
    expect(other.ddoc).toEqual(FAILED)
    expect(other.servedFrom).toEqual({ source: 'pold000000001', checks: 'unchecked' })
    expect(levelOf(protocolNameEvidence(other, page, NOW, false).content)).toBe(1)
  })

  it('names the integration whose responses failed their check, the mount\'s, not the one that served the document', () => {
    const other = provenanceOfDocument(mount(verified, FAILED), { row: 'pold000000001', name: 'Mynet reader from https://old.example' })
    const evidence = protocolNameEvidence(other, { ...page, integration: 'Mynet reader from https://old.example', mountedBy: 'Mynet reader' }, NOW, false)
    expect(evidence.rows.find(row => row.term === 'Refused')?.value).toBe('1 response(s) from Mynet reader failed their check and were not used')
    expect(evidence.rows.find(row => row.term === 'Served by')?.value).toBe('Mynet reader from https://old.example')
  })

  it('carries no word of a verified or met check of a mount to a document another row served', () => {
    for (const ddoc of [MET, UNCHECKED]) {
      const other = provenanceOfDocument(mount(verified, ddoc), { row: 'pold000000001', name: 'Mynet reader from https://old.example' })
      expect(other.ddoc).toEqual(UNCHECKED)
      expect(levelOf(protocolNameEvidence(other, page, NOW, false).content)).toBe(2)
    }
  })
})
