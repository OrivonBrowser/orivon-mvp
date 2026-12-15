import { afterEach, describe, expect, it, vi } from 'vitest'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import { swarmContent } from '../../../protocols/resolution/tests/content-pointers.test-helpers.js'
import type { HostSupervisor } from '../host-supervisor.js'
import { forgetKeptProvenance } from '../kept-provenance.js'
import { protocolNameEvidence, provenanceOfDocument } from '../protocol-evidence.js'
import { createSiteEvidence } from '../site-evidence.js'

// A typed address of a scheme an integration claims, with no pin, is worded by `protocolNameEvidence`. When the mount followed the content to a version of its own (a feed: `SiteProvenance.version`) the
// address names content its reader followed to the latest version it found, never the content's own hash, in the words a kept copy of a typed address uses, and the check is worded as one of the version it found, never of the address.
// A page a reader checked is known by that version, the hash of the content read now, and never by the address, so a score filed under one update is none of the next; a page no reader's check files stays known by its address.
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const SWARM = 'bah5acgza3ujh6kocl5rkvfvb2xsdbnf5izjsempqppvos36heebtnky2iqnq'
const UPDATE = 'bah5acgzak4cqwouzzalomy7vbw7stlnngd4gq4tuzag7giqm5ht67mffvv2q'
const NOW = 1_790_000_000_000
const CLAIM = 'pclaim000001'
const READER = { id: 'https://reader.example#reader@bzz', name: 'Swarm reader' }
const FOLLOWED = 'names content its reader followed to the latest version it found'
const ADDRESS = `bzz://${CID}`
const page = { scheme: 'bzz', name: CID, integration: 'Swarm reader' }
const hop = { step: 'contenthash', name: CID, pointer: swarmContent(CID), provenance: { via: 'address' } } as const
const feed = (overrides: Partial<SiteProvenance> = {}): SiteProvenance => ({
  host: `${CID}.bzz.orivon`, resolver: CLAIM, source: { id: CLAIM, name: 'Swarm reader' }, root: { identity: `cid:${CID}` }, pointers: [hop],
  ddoc: { status: 'unchecked', refusals: [] }, mountedAt: NOW - 60_000, servedFrom: { source: CLAIM, record: 'bzz', checks: 'verified', checkedBy: READER }, ...overrides
})
/** A typed address that is a Swarm reference, which the reader's check files; `CID` above is none, so a page of it is known by its address whoever read it. */
const swarmFeed = (overrides: Partial<SiteProvenance>): SiteProvenance => feed({ root: { identity: `cid:${SWARM}` }, pointers: [{ step: 'contenthash', name: SWARM, pointer: swarmContent(SWARM), provenance: { via: 'address' } }], ...overrides })
const swarmPage = { ...page, name: SWARM }
const mountReads = (evidence: ReturnType<typeof protocolNameEvidence>): string | undefined => evidence.rows.find((row) => row.term === 'Mount reads')?.value

describe('the evidence of a typed address whose mount followed the content to a version of its own', () => {
  it('says the address names content its reader followed to the latest version it found, on the row of what the mount reads and on the record of the Served by block', () => {
    const evidence = protocolNameEvidence(feed({ version: UPDATE }), page, NOW, false)
    expect(mountReads(evidence)).toBe(`cid:${CID}; the address ${FOLLOWED}`)
    expect(evidence.loadedFrom?.record).toBe(`the address ${ADDRESS}, which it says reads cid:${CID}; the address ${FOLLOWED}`)
    expect(JSON.stringify(evidence)).not.toContain('own hash')
  })

  it('keeps the words of an address that is no feed: no version, or the address\'s own content in either spelling', () => {
    for (const version of [undefined, CID, `cid:${CID}`]) {
      const evidence = protocolNameEvidence(feed(version === undefined ? {} : { version }), page, NOW, false)
      expect(mountReads(evidence), String(version)).toBe(`cid:${CID}`)
      expect(evidence.loadedFrom?.record, String(version)).toBe(`the address ${ADDRESS}, which it says reads cid:${CID}`)
      expect(JSON.stringify(evidence), String(version)).not.toContain('followed')
    }
  })

  it('says it whether or not a reader checked the page, and whether or not its word counts', () => {
    const unchecked = protocolNameEvidence(feed({ version: UPDATE, servedFrom: { source: CLAIM, checks: 'unchecked' } }), page, NOW, false)
    const held = protocolNameEvidence(feed({ version: UPDATE }), page, NOW, false, false)
    for (const evidence of [unchecked, held]) {
      expect(mountReads(evidence)).toBe(`cid:${CID}; the address ${FOLLOWED}`)
      expect(evidence.loadedFrom).toMatchObject({ tone: 'warn', text: 'Swarm reader · not checked' })
    }
  })

  it('is words only for an address that is no Swarm reference, which no reader\'s check files: both pages are known by the address, and the check, the reader that limits it and the rows are the same mount\'s without a version', () => {
    const followed = protocolNameEvidence(feed({ version: UPDATE }), page, NOW, false)
    const plain = protocolNameEvidence(feed(), page, NOW, false)
    expect(followed.content).toEqual(plain.content)
    expect(followed.nameProven).toBe(plain.nameProven)
    expect(followed.line).toBe('Swarm reader served bzz://' + CID + ', and Swarm reader says it checked every byte against the latest version of the address it found, 1 minute ago')
    expect(plain.line).toBe('Swarm reader served bzz://' + CID + ', and Swarm reader says it checked every byte against the address, 1 minute ago')
    expect(followed.rows.find((row) => row.term === 'Checked')?.value).toBe('1 minute ago: the shape and bounds of each answer, and every byte against the latest version of the address it found by the word of Swarm reader')
    expect(plain.rows.find((row) => row.term === 'Checked')?.value).toBe('1 minute ago: the shape and bounds of each answer, and every byte against the address by the word of Swarm reader')
    expect(followed.loadedFrom).toMatchObject({ row: CLAIM, tone: 'ok', text: 'Swarm reader · verified', checkedBy: { row: READER.id, name: READER.name }, protocol: { scheme: 'bzz', address: ADDRESS } })
    expect(followed.rows.filter((row) => !['Mount reads', 'Checked'].includes(row.term))).toEqual(plain.rows.filter((row) => !['Mount reads', 'Checked'].includes(row.term)))
  })

  it('changes only the words and what the page is known by for a Swarm reference a reader checked: the check, the reader that limits it and whether its pointers are proven stay the same mount\'s without a version', () => {
    const followed = protocolNameEvidence(swarmFeed({ version: UPDATE }), swarmPage, NOW, false)
    const plain = protocolNameEvidence(swarmFeed({}), swarmPage, NOW, false)
    expect(followed.content).toEqual({ source: 'live', cid: UPDATE, pointersVerified: true })
    expect(plain.content).toEqual({ source: 'live', cid: SWARM, pointersVerified: true })
    expect(followed.nameProven).toBe(plain.nameProven)
    expect(followed.loadedFrom).toMatchObject({ row: CLAIM, tone: 'ok', text: 'Swarm reader · verified', checkedBy: { row: READER.id, name: READER.name }, protocol: { scheme: 'bzz', address: `bzz://${SWARM}` } })
    expect(followed.loadedFrom?.checkedBy).toEqual(plain.loadedFrom?.checkedBy)
    expect(followed.rows.filter((row) => !['Mount reads', 'Checked'].includes(row.term))).toEqual(plain.rows.filter((row) => !['Mount reads', 'Checked'].includes(row.term)))
  })

  it('knows a page a reader checked by the version it found when the address is a Swarm reference, and by the address as before when it is not followed', () => {
    const followed = protocolNameEvidence(swarmFeed({ version: UPDATE }), swarmPage, NOW, false)
    expect(followed.content).toEqual({ source: 'live', cid: UPDATE, pointersVerified: true })
    expect(mountReads(followed)).toBe(`cid:${SWARM}; the address ${FOLLOWED}`)
    expect(protocolNameEvidence(swarmFeed({}), swarmPage, NOW, false).content).toEqual({ source: 'live', cid: SWARM, pointersVerified: true })
    // A reader whose word does not count checked nothing: the page is known by its address, which no update changes.
    expect(protocolNameEvidence(swarmFeed({ version: UPDATE }), swarmPage, NOW, false, false).content).toMatchObject({ address: `bzz://${SWARM}` })
  })

  it('says nothing of it for a document another row served, which takes nothing of the mount, its version included', () => {
    const read = provenanceOfDocument(feed({ version: UPDATE }), { row: 'pold000000001', name: 'Swarm reader from https://old.example' })
    const evidence = protocolNameEvidence(read, page, NOW, false)
    expect(mountReads(evidence)).toBeUndefined()
    expect(JSON.stringify(evidence)).not.toContain('followed')
  })

  it('names no identity, so says nothing of it, for a mount whose source vouched for none', () => {
    const { root: _none, ...rootless } = feed({ version: UPDATE })
    const evidence = protocolNameEvidence(rootless, page, NOW, false)
    expect(mountReads(evidence)).toBeUndefined()
    expect(evidence.loadedFrom?.record).toBe(`the address ${ADDRESS}`)
  })
})

describe('the site info of an uninstalled typed address the verifier mounted (no pin)', () => {
  const HOST = 'hello.fixproto.orivon'
  const ORIGIN = `https://${HOST}`
  const ROW = 'p0123456789ab'
  const mounted = (overrides: Partial<SiteProvenance>): SiteProvenance => ({
    host: HOST, resolver: ROW, source: { id: ROW, name: 'Judged row' }, root: { identity: `cid:${CID}` }, pointers: [], ddoc: { status: 'unchecked', refusals: [] },
    mountedAt: Date.now(), servedFrom: { source: ROW, checks: 'unchecked' }, ...overrides
  })
  const evidenceOf = (answer: SiteProvenance) => createSiteEvidence({
    supervisor: () => ({ request: vi.fn(async () => answer) }) as unknown as HostSupervisor, routesOf: () => undefined, choiceOf: () => ({}), summary: () => ''
  })
  const claim = (): void => { BUILTIN_ADDRESSES.claimSchemes([{ scheme: 'fixproto', followsNames: false, by: { row: ROW, name: 'Judged row' } }]) }
  afterEach(() => { BUILTIN_ADDRESSES.claimSchemes([]); forgetKeptProvenance() })

  it('says the content was followed to the latest version found when the mount carries one', async () => {
    claim()
    const found = await evidenceOf(mounted({ version: UPDATE })).verifierNameEvidence(ORIGIN, null, false)
    expect(found?.rows).toEqual(expect.arrayContaining([{ term: 'Mount reads', value: `cid:${CID}; the address ${FOLLOWED}` }]))
    expect(found?.loadedFrom?.record).toBe(`the address fixproto://hello, which it says reads cid:${CID}; the address ${FOLLOWED}`)
  })

  it('does not say it for a mount that carries none', async () => {
    claim()
    const found = await evidenceOf(mounted({})).verifierNameEvidence(ORIGIN, null, false)
    expect(found?.rows).toEqual(expect.arrayContaining([{ term: 'Mount reads', value: `cid:${CID}` }]))
    expect(JSON.stringify(found)).not.toContain('followed')
  })
})
