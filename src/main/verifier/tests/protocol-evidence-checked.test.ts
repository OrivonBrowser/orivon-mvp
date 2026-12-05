import { describe, expect, it } from 'vitest'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import { protocolNameEvidence, provenanceOfDocument } from '../protocol-evidence.js'

// A page an integration served for a typed address of a scheme it claims is shown as checked only when the walk named the row that checked it (`ServedFrom.checkedBy`): that row's word is the check, so
// the surfaces carry the row and what it is rated at limits the page (`site-trust-reader.ts`). A page the walk named no row for says what it always said, and so does a document another row served.
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const NOW = 1_790_000_000_000
const CLAIM = 'pclaim000001'
const READER = { id: 'https://reader.example#reader@ipfs', name: 'IPFS Mynet reader' }
const page = { scheme: 'ipfs', name: CID, integration: 'Mynet reader' }
const mount = (servedFrom: SiteProvenance['servedFrom']): SiteProvenance => ({
  host: `${CID}.ipfs.orivon`, resolver: CLAIM, source: { id: CLAIM, name: 'Mynet reader' }, root: { identity: `cid:${CID}` }, pointers: [],
  ddoc: { status: 'unchecked', refusals: [] }, mountedAt: NOW - 60_000, ...(servedFrom === undefined ? {} : { servedFrom })
})

describe('the evidence of a typed address the walk says a row checked', () => {
  const checked = protocolNameEvidence(mount({ source: CLAIM, checks: 'verified', checkedBy: READER }), page, NOW, false)

  it('says the page is verified, and by whose word', () => {
    expect(checked.loadedFrom).toMatchObject({ row: CLAIM, tone: 'ok', text: 'Mynet reader · verified', checkedBy: { row: READER.id, name: READER.name }, protocol: { scheme: 'ipfs', address: `ipfs://${CID}` } })
  })

  it('no longer says nothing checks what it sent, and says the word it rests on', () => {
    expect(checked.line).not.toContain('nothing checks')
    expect(checked.rows.find((row) => row.term === 'Checked')?.value).toContain(READER.name)
  })

  it('still names the page by its address, judged as the page of an integration', () => {
    expect(checked.content).toEqual({ source: 'live', address: `ipfs://${CID}`, integration: 'Mynet reader', identity: `cid:${CID}` })
    expect(checked.nameProven).toBe(false)
  })
})

describe('the evidence of a typed address a reader checked whose word does not count (the person\'s providers rate it Level 1)', () => {
  const held = protocolNameEvidence(mount({ source: CLAIM, checks: 'verified', checkedBy: READER }), page, NOW, false, false)

  it('says the page was not checked, as a page nothing checked is, and not that the reader checked every byte', () => {
    expect(held.loadedFrom).toMatchObject({ tone: 'warn', text: 'Mynet reader · not checked' })
    expect(held.line).toContain('nothing checks what it sent')
    expect(held.line).not.toContain('says it checked every byte')
    expect(held.rows.find((row) => row.term === 'Checked')?.value).not.toContain(READER.name)
  })

  it('still names the reader, so that what it is rated at limits the page', () => {
    expect(held.loadedFrom?.checkedBy).toEqual({ row: READER.id, name: READER.name })
  })
})

describe('the evidence of a typed address nothing named a checking row for', () => {
  it('says not checked, with no row to limit it, when the walk said nothing', () => {
    const evidence = protocolNameEvidence(mount({ source: CLAIM, checks: 'unchecked' }), page, NOW, false)
    expect(evidence.loadedFrom).toMatchObject({ tone: 'warn', text: 'Mynet reader · not checked' })
    expect(evidence.loadedFrom?.checkedBy).toBeUndefined()
    expect(evidence.line).toContain('nothing checks what it sent')
  })

  it('is never shown as verified by a word that names no row, which nothing could then limit', () => {
    const evidence = protocolNameEvidence(mount({ source: CLAIM, checks: 'verified' }), page, NOW, false)
    expect(evidence.loadedFrom).toMatchObject({ tone: 'warn', text: 'Mynet reader · not checked' })
    expect(evidence.loadedFrom?.checkedBy).toBeUndefined()
  })

  it('names no checking row on an answer that is not verified, whatever it carries', () => {
    const evidence = protocolNameEvidence(mount({ source: CLAIM, checks: 'unchecked', checkedBy: READER }), page, NOW, false)
    expect(evidence.loadedFrom?.checkedBy).toBeUndefined()
    expect(evidence.loadedFrom?.text).toBe('Mynet reader · not checked')
  })
})

describe('a document another row served than the mount\'s', () => {
  const serving = { row: 'pold000000001', name: 'Mynet reader from https://old.example' }

  it('takes nothing of the check of the mount, which belongs to the row that made it', () => {
    const read = provenanceOfDocument(mount({ source: CLAIM, checks: 'verified', checkedBy: READER }), serving)
    expect(read.servedFrom).toEqual({ source: serving.row, checks: 'unchecked' })
    expect(protocolNameEvidence(read, page, NOW, false).loadedFrom?.checkedBy).toBeUndefined()
  })

  it('keeps the mount\'s own check for a document the same row served', () => {
    const own = mount({ source: CLAIM, checks: 'verified', checkedBy: READER })
    expect(provenanceOfDocument(own, { row: CLAIM, name: 'Mynet reader' })).toBe(own)
  })
})
