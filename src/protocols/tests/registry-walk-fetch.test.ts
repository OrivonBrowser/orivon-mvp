// A walk made for a page's fetch rather than for a load of a name: the sources are told whom they load for, and a source that vouches for no
// identity of what it loaded is a failed row, since the page is told the identity of the content it gets.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_LOAD_ORDER, setMode } from '../resolution/load-order.js'
import { ResolutionError } from '../resolution/records.js'
import type { NameRecord } from '../resolution/records.js'
import type { DataGatherer, MountHints, MountedSite } from '../resolution/providers.js'
import { defineProtocol } from '../protocol.js'
import { ProtocolRegistry } from '../registry.js'
import type { WalkRequest } from '../registry.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const PARTY = 'fetch for app.example'
const ORDER = setMode(DEFAULT_LOAD_ORDER, 'ipfs-gateways', 'on')

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const record: NameRecord = { type: 'contenthash', key: 'contenthash', pointer: { kind: 'ipfs', cid: CID }, provenance: { via: 'address' } }

/** `root: null` is a source that vouches for no identity. */
const mountedBy = (row: string, root: MountedSite['root'] | null): MountedSite =>
  ({ gatherer: row, root: root ?? undefined, pointers: [], open: async () => { throw new Error('not used') }, ddoc: () => ({ status: 'met', refusals: [] }) })

function source (row: string, root: MountedSite['root'] | null = { kind: 'ipfs', cid: CID }): DataGatherer & { readonly hints: (MountHints | undefined)[] } {
  const hints: (MountHints | undefined)[] = []
  return { id: row, hints, supports: () => true, async mount (_name, _records, _signal, _partition, given) { hints.push(given); return mountedBy(row, root) } }
}

const walk = async (sources: Record<string, DataGatherer>, over: Partial<WalkRequest> = {}) =>
  await new ProtocolRegistry([defineProtocol({ id: 'test', schemes: [], topLevelDomains: ['eth'] }, { sources: Object.entries(sources).map(([row, gatherer]) => ({ row, gatherer })) })])
    .walk('record:ipfs', [record], { order: ORDER, signal: new AbortController().signal, deadlineAt: Date.now() + 10_000, ...over })

describe('a walk for a page', () => {
  it('tells every source whom it loads for, and says nothing of it for a load of a name', async () => {
    const node = source('ipfs-node', null)
    const gateways = source('ipfs-gateways')
    await walk({ 'ipfs-node': node, 'ipfs-gateways': gateways }, { party: PARTY, checkedOnly: true })
    expect([node.hints[0]?.party, gateways.hints[0]?.party]).toEqual([PARTY, PARTY])
    const named = source('ipfs-node')
    await walk({ 'ipfs-node': named })
    expect(named.hints[0]).not.toHaveProperty('party')
  })

  it('goes past a row that vouched for no identity, and serves from the next that did', async () => {
    const node = source('ipfs-node', null)
    const gateways = source('ipfs-gateways')
    const walked = await walk({ 'ipfs-node': node, 'ipfs-gateways': gateways }, { party: PARTY, checkedOnly: true })
    expect(walked.site.servedFrom).toMatchObject({ source: 'ipfs-gateways', checks: 'verified' })
    expect(walked.site.servedFrom?.failed).toMatchObject([{ source: 'ipfs-node', failure: 'unavailable' }])
  })

  it('fails when no row vouched for an identity, naming nothing a page is told', async () => {
    const error = await walk({ 'ipfs-node': source('ipfs-node', null), 'ipfs-gateways': source('ipfs-gateways', null) }, { checkedOnly: true }).catch((thrown: unknown) => thrown)
    expect(error).toBeInstanceOf(ResolutionError)
    expect(error).toMatchObject({ failure: 'unavailable' })
  })

  it('serves a source that vouched for no identity as unchecked when the walk is a load of a name', async () => {
    const walked = await walk({ 'ipfs-node': source('ipfs-node', null) })
    expect(walked.site.servedFrom).toMatchObject({ source: 'ipfs-node', checks: 'unchecked' })
  })
})
