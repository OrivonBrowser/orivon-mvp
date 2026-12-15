import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import type { HostLoadChoice } from '../../../protocols/verifier-host/protocol.js'
import type { RouteService } from '../../route/route-service.js'
import type { TabTunnelChoice } from '../../route/tab-tunnel.js'
import type { HostSupervisor } from '../host-supervisor.js'
import { protocolScopes } from '../protocol-scopes-store.js'
import { createSiteEvidence } from '../site-evidence.js'
import { useReaderWordRule } from '../reader-word.js'
import type { PinRecord } from '../../../broker/policy/pin.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { UNREPLIED_ROW } from '../../../protocols/verifier-host/protocol.js'
import { FORGOTTEN_RESOLVER } from '../name-evidence.js'
import { ipfsContent } from '../../../protocols/resolution/tests/content-pointers.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

function evidenceWith (choiceOf: (origin: string) => HostLoadChoice) {
  const request = vi.fn(async () => null)
  const evidence = createSiteEvidence({ supervisor: () => ({ request }) as unknown as HostSupervisor, routesOf: () => undefined, choiceOf, summary: () => '' })
  return { request, evidence }
}

describe('siteProvenance', () => {
  it("asks about the mount made under the site's own choice, so the popover shows the source the person picked", async () => {
    const { request, evidence } = evidenceWith((origin) => origin === 'https://pick.eth' ? { loadFrom: 'swarm-node' } : {})
    await evidence.siteProvenance('https://pick.eth')
    expect(request).toHaveBeenCalledWith({ kind: 'provenance', host: 'pick.eth', partition: 'https://pick.eth', loadFrom: 'swarm-node' })
  })

  it('sends no choice for a site that has none', async () => {
    const { request, evidence } = evidenceWith(() => ({}))
    await evidence.siteProvenance('https://plain.eth')
    expect(request).toHaveBeenCalledWith({ kind: 'provenance', host: 'plain.eth', partition: 'https://plain.eth' })
  })
})

describe('siteProvenance for a page a site serves its scheme for on the fly', () => {
  afterEach(() => { protocolScopes.endAll(); BUILTIN_ADDRESSES.claimSchemes([]) })

  it('names the scope of the scheme, so the mount the page\'s own tab made is the one read, and names none for a row the person added', async () => {
    const scope = protocolScopes.open({ origin: 'https://fixa.eth', declarationId: 'fix', name: 'Fixture protocol', scheme: 'fixproto', followsNames: false, site: 'fixa.eth' }, 7)
    BUILTIN_ADDRESSES.claimSchemes(protocolScopes.claims())
    const { request, evidence } = evidenceWith(() => ({}))
    await evidence.siteProvenance('https://hello.fixproto.orivon')
    expect(request).toHaveBeenCalledWith({ kind: 'provenance', host: 'hello.fixproto.orivon', partition: 'https://hello.fixproto.orivon', scope: scope?.token })
    BUILTIN_ADDRESSES.claimSchemes([{ scheme: 'fixproto', followsNames: false, by: { row: 'p0123456789ab', name: 'Fixture protocol' } }])
    request.mockClear()
    await evidence.siteProvenance('https://hello.fixproto.orivon')
    expect(request).toHaveBeenCalledWith({ kind: 'provenance', host: 'hello.fixproto.orivon', partition: 'https://hello.fixproto.orivon' })
  })
})

describe('the route and profile of a website a tab with a tunnel choice shows', () => {
  const routes = { hub: { profileFor: (origin: string) => origin === 'https://own.eth' ? 'socks5' : origin === 'https://off.eth' ? 'direct' : undefined } } as unknown as RouteService
  function inTab (choice: TabTunnelChoice | undefined) {
    const request = vi.fn(async () => null)
    const evidence = createSiteEvidence({ supervisor: () => ({ request }) as unknown as HostSupervisor, routesOf: () => routes, tabChoiceOf: () => choice, choiceOf: () => ({}), summary: () => '' })
    return { request, evidence }
  }

  it('is the tab\'s tunnel ahead of the website\'s own entry, off or the other tunnel included', () => {
    const { evidence } = inTab('nym')
    for (const origin of ['https://plain.eth', 'https://off.eth', 'https://own.eth']) {
      expect(evidence.profileOf(origin), origin).toBe('nym')
      expect(evidence.routeOf(origin), origin).toEqual({ route: 'nym' })
    }
  })

  it('is the website\'s own entry when a direct tab shows a website that has a tunnel, and the direct profile for any other', () => {
    const { evidence } = inTab('direct')
    expect(evidence.routeOf('https://own.eth')).toEqual({ route: 'socks5' })
    expect(evidence.profileOf('https://plain.eth')).toBe('direct')
    expect(evidence.routeOf('https://plain.eth')).toEqual({})
  })

  it('is the website\'s own entry when no tab has a choice', () => {
    const { evidence } = inTab(undefined)
    expect(evidence.profileOf('https://own.eth')).toBe('socks5')
    expect(evidence.profileOf('https://plain.eth')).toBeUndefined()
    expect(evidence.routeOf('https://plain.eth')).toEqual({})
  })

  it('asks about the mount in the tunnel the page was mounted in, so the popover finds what the tab loaded', async () => {
    const { request, evidence } = inTab('nym')
    await evidence.siteProvenance('https://plain.eth')
    expect(request).toHaveBeenCalledWith({ kind: 'provenance', host: 'plain.eth', partition: 'https://plain.eth', route: 'nym' })
  })
})

describe('two tabs that show one website with different tunnel choices', () => {
  const choices = new Map<number, TabTunnelChoice>([[1, 'direct'], [2, 'nym']])
  const routes = { hub: { profileFor: () => undefined } } as unknown as RouteService
  function evidence () {
    const request = vi.fn(async () => null)
    return { request, evidence: createSiteEvidence({ supervisor: () => ({ request }) as unknown as HostSupervisor, routesOf: () => routes, tabChoiceOf: () => 'nym', tabChoiceOfContents: (id) => choices.get(id), choiceOf: () => ({}), summary: () => '' }) }
  }

  it('reads the route of the tab that asked, and of the first tab showing the website when none did', () => {
    const { evidence: e } = evidence()
    expect(e.routeOf('https://plain.eth', 1)).toEqual({})
    expect(e.routeOf('https://plain.eth', 2)).toEqual({ route: 'nym' })
    expect(e.routeOf('https://plain.eth')).toEqual({ route: 'nym' })
  })

  it('asks the verifier about the mount in the route of the tab that asked', async () => {
    const { request, evidence: e } = evidence()
    await e.verifierNameEvidence('https://plain.eth', null, false, 1)
    await e.verifierNameEvidence('https://plain.eth', null, false, 2)
    expect(request.mock.calls.map((call) => (call as unknown as [{ route?: string }])[0].route)).toEqual([undefined, 'nym'])
  })
})

describe('verifierNameEvidence for a page an integration serves for its scheme', () => {
  afterEach(() => { BUILTIN_ADDRESSES.claimSchemes([]) })
  const mounted = { host: 'hello.fixproto.orivon', resolver: 'p0123456789ab', source: { id: 'p0123456789ab', name: 'Fixture protocol' }, root: { identity: 'fixproto:block-7' }, pointers: [], ddoc: { status: 'unchecked', refusals: [] }, mountedAt: Date.now(), servedFrom: { source: 'p0123456789ab', checks: 'unchecked' } }

  it('says which integration served it and the address, when the scheme is claimed', async () => {
    BUILTIN_ADDRESSES.claimSchemes([{ scheme: 'fixproto', followsNames: false, by: { row: 'p0123456789ab', name: 'Fixture protocol' } }])
    const evidence = createSiteEvidence({ supervisor: () => ({ request: async () => mounted }) as unknown as HostSupervisor, routesOf: () => undefined, choiceOf: () => ({}), summary: () => 'light client' })
    const found = await evidence.verifierNameEvidence('https://hello.fixproto.orivon', null, false)
    expect(found?.content).toEqual({ source: 'live', address: 'fixproto://hello', integration: 'Fixture protocol', identity: 'fixproto:block-7' })
    expect(found?.loadedFrom).toMatchObject({ name: 'Fixture protocol', protocol: { scheme: 'fixproto', address: 'fixproto://hello' } })
  })

  it('names an integration a site offered from that site on every line that names it, when the mount names none', async () => {
    BUILTIN_ADDRESSES.claimSchemes([{ scheme: 'fixproto', followsNames: false, by: { row: 'p0123456789ab', name: 'Orivon', site: 'evil.example' } }])
    const { source: _named, ...unnamed } = mounted
    const evidence = createSiteEvidence({ supervisor: () => ({ request: async () => unnamed }) as unknown as HostSupervisor, routesOf: () => undefined, choiceOf: () => ({}), summary: () => 'light client' })
    const found = await evidence.verifierNameEvidence('https://hello.fixproto.orivon', null, false)
    expect(found?.loadedFrom).toMatchObject({ name: 'Orivon from evil.example', text: expect.stringContaining('Orivon from evil.example') })
    expect(found?.rows).toContainEqual({ term: 'Served by', value: 'Orivon from evil.example' })
    expect(found?.line).toContain('Orivon from evil.example served fixproto://hello')
  })

  it('is the evidence of any other host when no integration claims the scheme', async () => {
    const evidence = createSiteEvidence({ supervisor: () => ({ request: async () => mounted }) as unknown as HostSupervisor, routesOf: () => undefined, choiceOf: () => ({}), summary: () => 'light client' })
    const found = await evidence.verifierNameEvidence('https://hello.fixproto.orivon', null, false)
    expect(found?.loadedFrom?.protocol).toBeUndefined()
    expect(found?.content).toBeUndefined()
  })
})

describe('verifierNameEvidence for a page whose bytes only a reader\'s word checked', () => {
  afterEach(() => { BUILTIN_ADDRESSES.claimSchemes([]); useReaderWordRule(async () => false) })
  const READER = 'https://reader.example#reader@ipfs'
  const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
  const checkedByReader = (host: string, source: string) => ({ host, resolver: 'address', root: { identity: `cid:${CID}` }, pointers: [{ step: 'contenthash', name: host, pointer: ipfsContent(CID), provenance: { via: 'address' } }], ddoc: { status: 'met', refusals: [] }, mountedAt: Date.now(), servedFrom: { source, checks: 'verified', checkedBy: { id: READER, name: 'Reader' } } })
  const evidenceOf = (provenance: unknown) => createSiteEvidence({ supervisor: () => ({ request: async () => provenance }) as unknown as HostSupervisor, routesOf: () => undefined, choiceOf: () => ({}), summary: () => 'light client' })
  /** A pin of the origin that records no content, so the live mount is what the evidence reads. */
  const pin = { schema: 1, origin: 'https://hello.fixproto.orivon', bundleHash: 'a'.repeat(64) } as unknown as PinRecord

  it('says a name\'s page was checked while the reader\'s word counts, and not checked once the providers rate the reader Level 1, naming the reader either way', async () => {
    const evidence = evidenceOf(checkedByReader('plain.eth', READER))
    useReaderWordRule(async () => true)
    const counted = await evidence.verifierNameEvidence('https://plain.eth', null, false)
    expect(counted?.loadedFrom).toMatchObject({ text: expect.stringContaining('verified'), checkedBy: { row: READER, name: 'Reader' } })
    useReaderWordRule(async (row) => row !== READER)
    const level1 = await evidence.verifierNameEvidence('https://plain.eth', null, false)
    expect(level1?.loadedFrom).toMatchObject({ text: expect.stringContaining('not checked'), tone: 'warn', checkedBy: { row: READER, name: 'Reader' } })
    expect(level1?.loadedFrom?.text).not.toContain('verified')
  })

  it('follows the rating in both directions, asked at each question: the words come back once the reader is rated above Level 1 again', async () => {
    const evidence = evidenceOf(checkedByReader('plain.eth', READER))
    useReaderWordRule(async (row) => row !== READER)
    expect((await evidence.verifierNameEvidence('https://plain.eth', null, false))?.loadedFrom?.text).toContain('not checked')
    useReaderWordRule(async () => true)
    expect((await evidence.verifierNameEvidence('https://plain.eth', null, false))?.loadedFrom?.text).toContain('verified')
  })

  it('says the same of a page an integration serves for its scheme that has a pin, which the words of the live mount are still read for', async () => {
    BUILTIN_ADDRESSES.claimSchemes([{ scheme: 'fixproto', followsNames: false, by: { row: 'p0123456789ab', name: 'Fixture protocol' } }])
    const evidence = evidenceOf(checkedByReader('hello.fixproto.orivon', 'p0123456789ab'))
    useReaderWordRule(async () => true)
    expect((await evidence.verifierNameEvidence('https://hello.fixproto.orivon', pin, false))?.loadedFrom?.text).toContain('verified')
    useReaderWordRule(async (row) => row !== READER)
    const level1 = await evidence.verifierNameEvidence('https://hello.fixproto.orivon', pin, false)
    expect(level1?.loadedFrom?.text).toContain('not checked')
    expect(level1?.loadedFrom?.text).not.toContain('verified')
  })

  it('leaves the words of a page no reader\'s word checked as they were, whatever the rule says', async () => {
    useReaderWordRule(async () => false)
    const hashed = { ...checkedByReader('plain.eth', 'ipfs-node'), servedFrom: { source: 'ipfs-node', checks: 'verified' } }
    expect((await evidenceOf(hashed).verifierNameEvidence('https://plain.eth', null, false))?.loadedFrom?.text).toContain('verified')
  })
})

describe('verifierNameEvidence for a page kept offline from a name resolver\'s answer', () => {
  const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
  const ROW = { row: 'https://names.example#names', name: 'Names', carried: false }
  const pinnedFrom = (row: string): PinRecord => ({ schema: 1, origin: 'https://kept.eth', bundleHash: 'a'.repeat(64), content: { identity: `cid:${CID}`, type: 'ipfs', via: 'content', pointersVerified: true, block: 9, resolver: { row, provider: 'Names', proven: true } } }) as unknown as PinRecord
  const evidenceHolding = (heldRowOf?: (row: string) => typeof ROW | undefined) =>
    createSiteEvidence({ supervisor: () => ({ request: async () => null }) as unknown as HostSupervisor, routesOf: () => undefined, choiceOf: () => ({}), summary: () => 'light client', ...(heldRowOf === undefined ? {} : { heldRowOf }) })

  it('names the row the pin records by the registry as it holds it now, which is what holds the page', async () => {
    const found = await evidenceHolding((row) => row === ROW.row ? ROW : undefined).verifierNameEvidence('https://kept.eth', pinnedFrom(ROW.row), true)
    expect(found?.resolvedBy).toEqual({ row: ROW.row, name: 'Names' })
  })

  it('holds the page as one whose resolver nobody can check when the registry holds no such row now, and when it is not asked', async () => {
    const gone = { row: UNREPLIED_ROW, name: FORGOTTEN_RESOLVER }
    expect((await evidenceHolding(() => undefined).verifierNameEvidence('https://kept.eth', pinnedFrom(ROW.row), true))?.resolvedBy).toEqual(gone)
    expect((await evidenceHolding().verifierNameEvidence('https://kept.eth', pinnedFrom(ROW.row), true))?.resolvedBy).toEqual(gone)
  })
})
