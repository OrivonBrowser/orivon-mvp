import { describe, expect, it } from 'vitest'
import type { InstalledRows } from '../../../protocols/resolution/load-order.js'
import type { PointerStep, SourceFailure } from '../../../protocols/resolution/records.js'
import { shortDnslinkValue } from '../../../protocols/resolution/pointer-text.js'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import { protocolNameEvidence, provenanceOfDocument } from '../protocol-evidence.js'
import { dnslinkName } from '../../../protocols/resolution/tests/content-pointers.test-helpers.js'

// A typed DNS name loads as one of the DNSLink values it publishes, so its evidence says which value loaded and which were passed over first, in the words a name's evidence uses (`Record`, `Tried first`).
// A typed address that is no DNS name keeps the evidence it had.
const NOW = 1_790_000_000_000
const ROW = 'https://reader.example#reader@ipfs'
const INSTALLED: InstalledRows = { [ROW]: { type: 'ipfs', name: 'Mynet reader', integration: 'Mynet reader' } }
const FIRST = `/ipfs/${'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'}`
const SECOND = `/ipns/${'k51qzi5uqu5dgtwmsgn9hnlo4oj2zkg6dealewvsaq9h9gwd454si59i0vpl0s'}`
const page = { scheme: 'ipns', name: 'docs.example', integration: 'Mynet reader' }

const valueStep = (target: string, record?: 'ipfs'): PointerStep => ({
  step: 'contenthash', name: 'docs.example', pointer: dnslinkName('docs.example', target), provenance: { via: 'address' }, ...(record === undefined ? {} : { record })
})
const passedOver: SourceFailure = { source: ROW, record: 'contenthash', failure: 'unavailable', sourceFault: false, message: `no source served the root of its DNSLink value ${shortDnslinkValue(FIRST)} (offline)` }
const mount = (pointers: readonly PointerStep[], servedFrom: SiteProvenance['servedFrom'] = { source: ROW, checks: 'unchecked' }): SiteProvenance => ({
  host: 'docs.example.ipns.orivon', resolver: ROW, source: { id: ROW, name: 'Mynet reader' }, root: { identity: 'cid:bafy' }, pointers,
  ddoc: { status: 'unchecked', refusals: [] }, mountedAt: NOW - 60_000, servedFrom
})
const row = (evidence: ReturnType<typeof protocolNameEvidence>, term: string): string | undefined => evidence.rows.find((candidate) => candidate.term === term)?.value

describe('the evidence of a typed DNS name', () => {
  it('names the DNSLink value that loaded when it is not the first', () => {
    const evidence = protocolNameEvidence(mount([valueStep(SECOND, 'ipfs')], { source: ROW, checks: 'unchecked', record: 'ipfs' }), page, NOW, false, true, INSTALLED)
    expect(evidence.loadedFrom?.record).toBe(`its DNSLink value ${shortDnslinkValue(SECOND)}`)
    expect(row(evidence, 'Record')).toBe(`its DNSLink value ${shortDnslinkValue(SECOND)}`)
    expect(row(evidence, 'Loaded from')).toBe('Mynet reader · not checked')
    expect(row(evidence, 'Tried first')).toBeUndefined()
  })

  it('names the first value as the Site Owner Default record', () => {
    const evidence = protocolNameEvidence(mount([valueStep(FIRST)]), page, NOW, false, true, INSTALLED)
    expect(row(evidence, 'Record')).toBe('Site Owner Default record (the first DNSLink value)')
  })

  it('says the value tried first was not served, and why', () => {
    const evidence = protocolNameEvidence(mount([valueStep(SECOND, 'ipfs')], { source: ROW, checks: 'unchecked', record: 'ipfs', failed: [passedOver] }), page, NOW, false, true, INSTALLED)
    expect(row(evidence, 'Tried first')).toBe(`IPFS Mynet reader could not load it: ${passedOver.message}`)
    expect(evidence.loadedFrom?.failed).toEqual([row(evidence, 'Tried first')])
    expect(evidence.loadedFrom?.faulty).toEqual([])
  })

  it('marks a value whose source sent data that failed its check as a fault of the source', () => {
    const evidence = protocolNameEvidence(mount([valueStep(SECOND, 'ipfs')], { source: ROW, checks: 'unchecked', failed: [{ ...passedOver, failure: 'unverifiable', sourceFault: true }] }), page, NOW, false, true, INSTALLED)
    expect(row(evidence, 'Tried first')).toBe('IPFS Mynet reader sent data that failed its check')
    expect(evidence.loadedFrom?.faulty).toEqual(evidence.loadedFrom?.failed)
  })

  it('says it as well when the integration that served the document is not the row that read the values', () => {
    const read = mount([valueStep(SECOND, 'ipfs')], { source: 'https://gateways.example#ipfs@ipfs', checks: 'unchecked', record: 'ipfs', failed: [passedOver] })
    const shown = provenanceOfDocument(read, { row: 'pclaim000001', name: 'Mynet reader' })
    expect(shown.servedFrom).toEqual({ source: 'pclaim000001', checks: 'unchecked', failed: [passedOver] })
    expect(row(protocolNameEvidence(shown, page, NOW, false, true, INSTALLED), 'Tried first')).toContain(passedOver.message)
    expect(row(protocolNameEvidence(shown, page, NOW, false, true, INSTALLED), 'Loaded from')).toBe('Mynet reader · not checked')
  })

  it('shows no level for the address, as any typed address shows none', () => {
    const evidence = protocolNameEvidence(mount([valueStep(SECOND, 'ipfs')]), page, NOW, false, true, INSTALLED)
    expect(evidence.content).toEqual({ source: 'live', address: 'ipns://docs.example', integration: 'Mynet reader', identity: 'cid:bafy' })
  })
})

describe('the evidence of a typed address that is no DNS name\'s value', () => {
  const failures = { source: ROW, checks: 'unchecked', failed: [passedOver] } as const

  it('keeps its words and rows when the address has no hop', () => {
    const evidence = protocolNameEvidence(mount([], failures), page, NOW, false, true, INSTALLED)
    expect(evidence.loadedFrom).toMatchObject({ record: 'the address ipns://docs.example, which it says reads cid:bafy', failed: [], faulty: [] })
    expect(evidence.rows.map((each) => each.term)).toEqual(['Served by', 'Address', 'Mount reads', 'Checked'])
  })

  it('keeps them when its first hop is a name\'s record that holds no value', () => {
    const open: PointerStep = { step: 'contenthash', name: 'docs.example', pointer: dnslinkName('docs.example'), provenance: { via: 'dns', domain: 'docs.example' } }
    const evidence = protocolNameEvidence(mount([open, valueStep(SECOND)], failures), page, NOW, false, true, INSTALLED)
    expect(evidence.loadedFrom?.failed).toEqual([])
    expect(evidence.rows.map((each) => each.term)).toEqual(['Served by', 'Address', 'Mount reads', 'Checked'])
  })
})
