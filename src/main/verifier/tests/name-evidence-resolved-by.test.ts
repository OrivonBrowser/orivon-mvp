import { describe, expect, it } from 'vitest'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import { UNREPLIED_ROW } from '../../../protocols/verifier-host/protocol.js'
import { FORGOTTEN_RESOLVER, UNCHECKED_RESOLVER, chooseNameEvidence, liveNameEvidence, pinnedNameEvidence, recordedResolverName } from '../name-evidence.js'
import type { HeldRowOf } from '../name-evidence.js'
import { ipfsContent } from '../../../protocols/resolution/tests/content-pointers.test-helpers.js'

// The row of the person's name resolvers that chose a page's record is named in the evidence, so the page can be held to what that resolver is rated at.
const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const NOW = 1_790_000_000_000
const ROW = { row: 'https://first.example#first', name: 'First names' }
const rowOf = (handle: string): typeof ROW | undefined => handle === 'r1' ? ROW : undefined
const CARRIED = { row: 'https://ens.example#ens', name: 'ENS' }
const heldRowOf: HeldRowOf = (row) => row === ROW.row ? { ...ROW, carried: false } : row === CARRIED.row ? { ...CARRIED, carried: true } : undefined

function provenance (overrides: Partial<SiteProvenance> = {}): SiteProvenance {
  return {
    host: 'site.fixturens',
    resolver: 'name-resolver',
    root: { identity: `cid:${CID}` },
    pointers: [{ step: 'contenthash', name: 'site.fixturens', pointer: ipfsContent(CID), provenance: { via: 'integration', provider: 'First names', proven: false } }],
    ddoc: { status: 'met', refusals: [] },
    mountedAt: NOW - 60_000,
    ...overrides
  }
}

describe('the name resolver row the evidence of a mount names', () => {
  it('is the row the handle stands for, with the name the person reads it under', () => {
    expect(liveNameEvidence(provenance({ nameRow: 'r1' }), NOW, {}, false, {}, rowOf).resolvedBy).toEqual(ROW)
  })

  it('is none for a mount no row chose, and for a pin that records no resolver (a node or the light client said its name)', () => {
    expect(liveNameEvidence(provenance(), NOW, {}, false, {}, rowOf)).not.toHaveProperty('resolvedBy')
    expect(pinnedNameEvidence({ identity: `cid:${CID}`, type: 'ipfs', via: 'content', pointersVerified: true } as never, false)).not.toHaveProperty('resolvedBy')
    expect(pinnedNameEvidence({ identity: `cid:${CID}` as const, type: 'ipfs', via: 'content', block: 7, pointersVerified: false, answeredBy: { id: 'drpc', provider: 'dRPC', proven: false } }, false)).not.toHaveProperty('resolvedBy')
  })

  it('is a row nobody can name when the handle is none of the rows main holds, so the page is not let through as if no resolver chose it', () => {
    expect(liveNameEvidence(provenance({ nameRow: 'r9' }), NOW, {}, false, {}, rowOf).resolvedBy).toEqual({ row: 'r9', name: FORGOTTEN_RESOLVER })
    expect(liveNameEvidence(provenance({ nameRow: 'r1' }), NOW).resolvedBy).toEqual({ row: 'r1', name: FORGOTTEN_RESOLVER })
  })

  it('is the row nobody can check when the mount names the row main holds for a mount it could not tie to a reply, and no row of the list takes that name from it', () => {
    expect(liveNameEvidence(provenance({ nameRow: UNREPLIED_ROW }), NOW, {}, false, {}, () => ROW).resolvedBy).toEqual({ row: UNREPLIED_ROW, name: UNCHECKED_RESOLVER })
  })

  it('is carried by the evidence chosen from a live mount, and by the pin\'s when the page is served from the pin and the pin records a resolver', () => {
    const noResolver = { identity: `cid:${CID}` as const, type: 'ipfs', via: 'content', pointersVerified: true, block: 5 } as never
    const pinned = { identity: `cid:${CID}` as const, type: 'ipfs', via: 'content', pointersVerified: true, block: 5, resolver: { row: ROW.row, provider: 'First names', proven: true } } as never
    expect(chooseNameEvidence(undefined, false, provenance({ nameRow: 'r1' }), 'x', NOW, false, {}, false, {}, rowOf).resolvedBy).toEqual(ROW)
    expect(chooseNameEvidence(noResolver, true, provenance({ nameRow: 'r1' }), 'x', NOW, false, {}, false, {}, rowOf)).not.toHaveProperty('resolvedBy')
    expect(chooseNameEvidence(pinned, true, provenance({ nameRow: 'r1' }), 'x', NOW, false, {}, false, {}, rowOf, () => undefined, () => false, heldRowOf).resolvedBy).toEqual(ROW)
    expect(chooseNameEvidence(pinned, false, null, 'x', NOW, false, {}, false, {}, rowOf, () => undefined, () => false, heldRowOf).resolvedBy).toEqual(ROW)
    expect(chooseNameEvidence(pinned, false, provenance({ nameRow: 'r1' }), 'x', NOW, false, {}, false, {}, rowOf, () => undefined, () => false, heldRowOf).content).toMatchObject({ source: 'live' })
  })
})

// A pin records the row of the resolver that said its name by the registry id, and the page is held to that row's rating as the live mount of the name is.
describe('the name resolver row a pin records', () => {
  const pinOf = (resolver: { readonly row?: string, readonly provider?: string, readonly proven?: boolean, readonly provedBy?: readonly string[] }) =>
    ({ identity: `cid:${CID}` as const, type: 'ipfs', via: 'content' as const, block: 7, pointersVerified: true, resolver: { provider: 'First names', proven: true, ...resolver } })

  it('is the row the registry holds under the recorded id, by the name the person reads it under now, for an installed resolver and for one the build carries', () => {
    expect(pinnedNameEvidence(pinOf({ row: ROW.row }), false, () => undefined, heldRowOf).resolvedBy).toEqual(ROW)
    expect(pinnedNameEvidence(pinOf({ row: CARRIED.row, provider: 'ENS' }), false, () => undefined, heldRowOf).resolvedBy).toEqual(CARRIED)
  })

  it('is the row nobody can check when the browser no longer holds the row the pin records, or the pin records none, never a row nobody rated', () => {
    expect(pinnedNameEvidence(pinOf({ row: 'https://removed.example#names' }), false, () => undefined, heldRowOf).resolvedBy).toEqual({ row: UNREPLIED_ROW, name: FORGOTTEN_RESOLVER })
    expect(pinnedNameEvidence(pinOf({}), false, () => undefined, heldRowOf).resolvedBy).toEqual({ row: UNREPLIED_ROW, name: UNCHECKED_RESOLVER })
    expect(pinnedNameEvidence(pinOf({ row: ROW.row }), false).resolvedBy).toEqual({ row: UNREPLIED_ROW, name: FORGOTTEN_RESOLVER })
  })

  it('words an installed resolver by the name it was recorded under, never as one the build carries, whether its row is still held or not', () => {
    const nodeRowOf = (handle: string): typeof ROW | undefined => handle === 'nabc' ? { row: 'node-row', name: 'Chain node' } : undefined
    const said = { provider: 'Names (installed resolver)', proven: false, provedBy: ['nabc'] }
    for (const row of [ROW.row, 'https://removed.example#names', undefined]) {
      const evidence = pinnedNameEvidence(pinOf({ ...said, ...(row === undefined ? {} : { row }) }), false, nodeRowOf, heldRowOf)
      expect(evidence.content).toMatchObject({ unprovenBy: 'Names (installed resolver)' })
      expect(evidence.rows[1]?.value).toBe('As Names (installed resolver) said at block 7, not proven when it was kept offline')
    }
    expect(recordedResolverName({ row: ROW.row, ...said }, heldRowOf, nodeRowOf)).toBe('Names (installed resolver)')
  })
})

describe('a name resolver of a package the build carries', () => {
  const nodeRowOf = (handle: string): typeof ROW | undefined => handle === 'nabc' ? { row: 'node-row', name: 'Chain node' } : undefined
  const carriedRow = (handle: string): boolean => handle === 'r1'
  const said = (overrides: { readonly proven?: boolean, readonly provedBy?: readonly string[] } = {}): SiteProvenance => provenance({
    nameRow: 'r1',
    pointers: [{ step: 'contenthash', name: 'site.fixturens', pointer: ipfsContent(CID), provenance: { via: 'integration', provider: 'Names (installed resolver)', proven: overrides.proven ?? false, ...(overrides.provedBy === undefined ? {} : { provedBy: overrides.provedBy }) } }]
  })

  it('is worded as the nodes its reads went through when it did not prove the name, as a node that said so is', () => {
    const evidence = liveNameEvidence(said({ provedBy: ['nabc'] }), NOW, {}, false, {}, rowOf, nodeRowOf, carriedRow)
    expect(evidence.rows.find((row) => row.term === 'Name')?.value).toBe('As Chain node said, not proven')
    expect(evidence.line).toMatch(/^Name not verified: Chain node said so/)
    expect(evidence.content).toMatchObject({ unprovenBy: 'Chain node' })
    expect(evidence.provedBy).toEqual([{ row: 'node-row', name: 'Chain node' }])
  })

  it('is the resolver, by the name the build gives it, when no node is known or the name was proven', () => {
    expect(liveNameEvidence(said(), NOW, {}, false, {}, rowOf, nodeRowOf, carriedRow).content).toMatchObject({ unprovenBy: 'Names' })
    expect(liveNameEvidence(said({ provedBy: ['ngone'] }), NOW, {}, false, {}, rowOf, nodeRowOf, carriedRow).rows.find((row) => row.term === 'Name')?.value).toBe('As Names said, not proven')
    expect(liveNameEvidence(said({ proven: true, provedBy: ['nabc'] }), NOW, {}, false, {}, rowOf, nodeRowOf, carriedRow).rows.find((row) => row.term === 'Name')?.value).toBe('Names said, proven')
  })

  it('is the resolver by the name the build gives it, and no node, when it opens a connection of its own and did not prove the name, the page still held to the nodes it read through', () => {
    const evidence = liveNameEvidence(said({ provedBy: ['nabc'] }), NOW, {}, false, {}, rowOf, nodeRowOf, () => 'own-word')
    expect(evidence.rows.find((row) => row.term === 'Name')?.value).toBe('As Names said, not proven')
    expect(evidence.line).toMatch(/^Name not verified: Names said so/)
    expect(evidence.content).toMatchObject({ unprovenBy: 'Names' })
    expect(evidence.provedBy).toEqual([{ row: 'node-row', name: 'Chain node' }])
  })

  it('is worded as an installed resolver when the row is not one the build carries', () => {
    const evidence = liveNameEvidence(said({ provedBy: ['nabc'] }), NOW, {}, false, {}, rowOf, nodeRowOf, () => false)
    expect(evidence.rows.find((row) => row.term === 'Name')?.value).toBe('As Names (installed resolver) said, not proven')
  })

  it('is the resolver in a pin too, and in what a pin or an offer records it by, when the row it records opens a connection of its own', () => {
    const resolver = { row: CARRIED.row, provider: 'Names (installed resolver)', proven: false, provedBy: ['nabc'] }
    const own: HeldRowOf = () => ({ ...CARRIED, carried: 'own-word' })
    const pinned = pinnedNameEvidence({ identity: `cid:${CID}` as const, type: 'ipfs', via: 'content', block: 7, pointersVerified: false, resolver }, false, nodeRowOf, own)
    expect(pinned.rows[1]).toEqual({ term: 'Name', value: 'As Names said at block 7, not proven when it was kept offline' })
    expect(pinned.content).toMatchObject({ source: 'pinned', unprovenBy: 'Names' })
    expect(recordedResolverName(resolver, own, nodeRowOf)).toBe('Names')
    expect(recordedResolverName(resolver, heldRowOf, nodeRowOf)).toBe('Chain node')
  })

  it('is worded as the nodes in a pin too, when the pin records a row of a package the build carries', () => {
    const pinned = pinnedNameEvidence({ identity: `cid:${CID}` as const, type: 'ipfs', via: 'content', block: 7, pointersVerified: false, resolver: { row: CARRIED.row, provider: 'Names (installed resolver)', proven: false, provedBy: ['nabc'] } }, false, nodeRowOf, heldRowOf)
    expect(pinned.rows[1]).toEqual({ term: 'Name', value: 'As Chain node said at block 7, not proven when it was kept offline' })
    expect(pinned.content).toMatchObject({ source: 'pinned', unprovenBy: 'Chain node' })
  })
})
