import { afterEach, describe, expect, it, vi } from 'vitest'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import type { HostSupervisor } from '../host-supervisor.js'
import { protocolScopes } from '../protocol-scopes-store.js'
import { forgetKeptProvenance } from '../kept-provenance.js'
import { createSiteEvidence } from '../site-evidence.js'

// What the site info says of a page an integration served is read for the tab it is shown in: the scope the tab is in, and the integration that served
// the document the tab shows, whatever mount the site holds now.
const HOST = 'hello.fixproto.orivon'
const ORIGIN = `https://${HOST}`
const SCOPED_TAB = 7
const OTHER_TAB = 8
const JUDGED = 'p0123456789ab'
const UNJUDGED = 'p0123456789ac'
const mount = (row: string, name: string): SiteProvenance => ({
  host: HOST, resolver: row, source: { id: row, name }, root: { identity: `fixproto:${name}` }, pointers: [], ddoc: { status: 'unchecked', refusals: [] },
  mountedAt: Date.now(), servedFrom: { source: row, checks: 'unchecked' }
}) as unknown as SiteProvenance

function evidenceOf (answer: SiteProvenance | null, documentServedBy?: (tab: number, origin: string) => { row: string, name: string } | undefined) {
  const request = vi.fn(async () => answer)
  const evidence = createSiteEvidence({ supervisor: () => ({ request }) as unknown as HostSupervisor, routesOf: () => undefined, choiceOf: () => ({}), summary: () => '', ...(documentServedBy === undefined ? {} : { documentServedBy }) })
  return { request, evidence }
}

afterEach(() => { protocolScopes.endAll(); BUILTIN_ADDRESSES.claimSchemes([]); forgetKeptProvenance() })

describe('the provenance of a page whose scheme a site serves on the fly', () => {
  function scoped () {
    const scope = protocolScopes.open({ origin: 'https://fixa.eth', declarationId: 'fix', name: 'Fixture protocol', scheme: 'fixproto', followsNames: false, site: 'fixa.eth' }, SCOPED_TAB)
    BUILTIN_ADDRESSES.claimSchemes(protocolScopes.claims())
    return scope?.token
  }

  it('names the scope of the tab that shows it, and none for a tab outside the scope', async () => {
    const token = scoped()
    const { request, evidence } = evidenceOf(null)
    await evidence.siteProvenance(ORIGIN, undefined, SCOPED_TAB)
    await evidence.siteProvenance(ORIGIN, undefined, OTHER_TAB)
    expect(request.mock.calls.map((call) => (call as unknown as [{ scope?: string }])[0].scope)).toEqual([token, undefined])
  })

  it('reads no scoped mount for the site info of a tab outside the scope', async () => {
    const token = scoped()
    const { request, evidence } = evidenceOf(null)
    await evidence.verifierNameEvidence(ORIGIN, null, false, undefined, OTHER_TAB)
    await evidence.verifierNameEvidence(ORIGIN, null, false, undefined, SCOPED_TAB)
    expect(request.mock.calls.map((call) => (call as unknown as [{ scope?: string }])[0].scope)).toEqual([undefined, token])
  })

  it('keeps what it last proved for the scoped tab apart from a tab outside the scope', async () => {
    scoped()
    const { request, evidence } = evidenceOf(mount(JUDGED, 'Scoped row'))
    expect((await evidence.verifierNameEvidence(ORIGIN, null, false, undefined, SCOPED_TAB))?.loadedFrom?.name).toBe('Scoped row')
    request.mockResolvedValue(null as never)
    const outside = await evidence.verifierNameEvidence(ORIGIN, null, false, undefined, OTHER_TAB)
    expect(outside?.loadedFrom?.name, 'the scoped tab\'s last answer is not the other tab\'s').not.toBe('Scoped row')
  })
})

describe('the integration a tab\'s document was served by', () => {
  const claim = (row: string, name: string): void => { BUILTIN_ADDRESSES.claimSchemes([{ scheme: 'fixproto', followsNames: false, by: { row, name } }]) }

  it('is named by the site info of that tab, though the mount the site holds was made by the integration serving the scheme now', async () => {
    claim(JUDGED, 'Judged row')
    const { evidence } = evidenceOf(mount(JUDGED, 'Judged row'), (tab) => tab === SCOPED_TAB ? { row: UNJUDGED, name: 'Unjudged row' } : undefined)
    const own = await evidence.verifierNameEvidence(ORIGIN, null, false, undefined, SCOPED_TAB)
    expect(own?.loadedFrom).toMatchObject({ row: UNJUDGED, name: 'Unjudged row', protocol: { scheme: 'fixproto', address: 'fixproto://hello' } })
    expect(own?.content).toMatchObject({ integration: 'Unjudged row' })
    expect(own?.rows).toEqual(expect.arrayContaining([{ term: 'Served by', value: 'Unjudged row' }]))
    expect(own?.rows.map((row) => row.term), 'what the other integration\'s mount reads is not this document\'s').not.toContain('Mount reads')
  })

  it('is the mount\'s own when the tab\'s document came from the integration that made it, and when nothing is known of the document', async () => {
    claim(JUDGED, 'Judged row')
    const { evidence } = evidenceOf(mount(JUDGED, 'Judged row'), (tab) => tab === SCOPED_TAB ? { row: JUDGED, name: 'Judged row' } : undefined)
    for (const tab of [SCOPED_TAB, OTHER_TAB, undefined]) {
      const found = await evidence.verifierNameEvidence(ORIGIN, null, false, undefined, tab)
      expect(found?.loadedFrom, String(tab)).toMatchObject({ row: JUDGED, name: 'Judged row' })
      expect(found?.rows.map((row) => row.term), String(tab)).toContain('Mount reads')
    }
  })

  it('is still named from the document when the verifier cannot be asked and the last answer stands', async () => {
    claim(JUDGED, 'Judged row')
    const { evidence, request } = evidenceOf(mount(JUDGED, 'Judged row'), () => ({ row: UNJUDGED, name: 'Unjudged row' }))
    await evidence.verifierNameEvidence(ORIGIN, null, false, undefined, SCOPED_TAB)
    request.mockResolvedValue(null as never)
    const kept = await evidence.verifierNameEvidence(ORIGIN, null, false, undefined, SCOPED_TAB)
    expect(kept?.loadedFrom).toMatchObject({ row: UNJUDGED, name: 'Unjudged row' })
    expect(kept?.rows.some((row) => row.term === 'Now')).toBe(true)
  })
})
