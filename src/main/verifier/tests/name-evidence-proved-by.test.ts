import { describe, expect, it } from 'vitest'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import { FORGOTTEN_NODE, chooseNameEvidence, liveNameEvidence, pinnedNameEvidence } from '../name-evidence.js'
import { nodeRowsOf } from '../resolver-rows.js'
import { ipfsContent } from '../../../protocols/resolution/tests/content-pointers.test-helpers.js'

// The Ethereum node whose answers a name was read from is named in the evidence by its registry row, so the page can be held to what that node is rated at.
const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const NOW = 1_790_000_000_000
const HANDLE = 'nabcdef012345'
const ROW = 'https://node.example#node'
const nodeRowOf = (handle: string): { row: string, name: string } | undefined => handle === HANDLE ? { row: ROW, name: 'Added node' } : undefined

const chain = (id: string, provider: string, proven = true) => ({ via: 'chain' as const, block: 9, offchain: false, answeredBy: { id, provider, proven } })
function provenance (answeredBy: { id: string, provider: string, proven?: boolean }[]): SiteProvenance {
  return {
    host: 'site.eth',
    resolver: 'ens',
    root: { identity: `cid:${CID}` },
    pointers: answeredBy.map((node) => ({ step: 'contenthash' as const, name: 'site.eth', pointer: ipfsContent(CID), provenance: chain(node.id, node.provider, node.proven) })),
    ddoc: { status: 'met', refusals: [] },
    mountedAt: NOW - 60_000
  }
}

describe('the Ethereum node rows the evidence of a mount names', () => {
  it('is the row of the node that answered, with the name the person reads it under', () => {
    expect(liveNameEvidence(provenance([{ id: HANDLE, provider: 'Added node' }]), NOW, {}, false, {}, undefined, nodeRowOf).provedBy).toEqual([{ row: ROW, name: 'Added node' }])
  })

  it('names each node once, and an unproven answer as much as a proven one', () => {
    const live = provenance([{ id: HANDLE, provider: 'Added node' }, { id: HANDLE, provider: 'Added node', proven: false }])
    expect(liveNameEvidence(live, NOW, {}, false, {}, undefined, nodeRowOf).provedBy).toEqual([{ row: ROW, name: 'Added node' }])
  })

  it('is a row nobody can name when the handle is none of the nodes main holds, so the page is not let through as if no node answered', () => {
    expect(liveNameEvidence(provenance([{ id: 'nffffffffffff', provider: 'Gone' }]), NOW, {}, false, {}, undefined, nodeRowOf).provedBy).toEqual([{ row: 'node:nffffffffffff', name: FORGOTTEN_NODE }])
    expect(liveNameEvidence(provenance([{ id: HANDLE, provider: 'Added node' }]), NOW).provedBy).toEqual([{ row: `node:${HANDLE}`, name: FORGOTTEN_NODE }])
  })

  it('is never a row of the load order or of the registry for a handle the host sent that spells one: `https`, `http` and `owner` take no rating from the row they spell', () => {
    for (const handle of ['https', 'http', 'owner', 'ipfs-node', 'builtin:x']) {
      expect(liveNameEvidence(provenance([{ id: handle, provider: 'Gone' }]), NOW, {}, false, {}, undefined, nodeRowOf).provedBy).toEqual([{ row: `node:${handle}`, name: FORGOTTEN_NODE }])
    }
  })

  it('is a row nobody can name for the handle `helios` as for any other no provider main holds: no handle is skipped', () => {
    expect(nodeRowsOf(['helios'], () => undefined)).toEqual([{ row: 'node:helios', name: FORGOTTEN_NODE }])
    expect(liveNameEvidence(provenance([{ id: 'helios', provider: 'Helios' }]), NOW, {}, false, {}, undefined, nodeRowOf).provedBy).toEqual([{ row: 'node:helios', name: FORGOTTEN_NODE }])
  })

  it('is the name main gives the node now, not the one the host recorded', () => {
    expect(liveNameEvidence(provenance([{ id: HANDLE, provider: 'Renamed since' }]), NOW, {}, false, {}, undefined, nodeRowOf).provedBy).toEqual([{ row: ROW, name: 'Added node' }])
  })

  it('is none for a name no node answered', () => {
    const none = { ...provenance([]), pointers: [{ step: 'contenthash' as const, name: 'site.eth', pointer: ipfsContent(CID), provenance: { via: 'address' as const } }] }
    expect(liveNameEvidence(none, NOW, {}, false, {}, undefined, nodeRowOf)).not.toHaveProperty('provedBy')
  })

  it('is the node a pin recorded, and none for a pin kept before its node was recorded', () => {
    const pinned = { identity: `cid:${CID}`, type: 'ipfs', via: 'content', pointersVerified: true, block: 5, answeredBy: { id: HANDLE, provider: 'Added node', proven: true } } as never
    expect(pinnedNameEvidence(pinned, false, nodeRowOf).provedBy).toEqual([{ row: ROW, name: 'Added node' }])
    expect(pinnedNameEvidence({ identity: `cid:${CID}`, type: 'ipfs', via: 'content', pointersVerified: true, block: 5 } as never, false, nodeRowOf)).not.toHaveProperty('provedBy')
  })

  it('is carried by the evidence chosen from a live mount and from a pin', () => {
    const pinned = { identity: `cid:${CID}`, type: 'ipfs', via: 'content', pointersVerified: true, block: 5, answeredBy: { id: HANDLE, provider: 'Added node', proven: true } } as never
    expect(chooseNameEvidence(undefined, false, provenance([{ id: HANDLE, provider: 'Added node' }]), 'x', NOW, false, {}, false, {}, undefined, nodeRowOf).provedBy).toEqual([{ row: ROW, name: 'Added node' }])
    expect(chooseNameEvidence(pinned, true, null, 'x', NOW, false, {}, false, {}, undefined, nodeRowOf).provedBy).toEqual([{ row: ROW, name: 'Added node' }])
  })
})

// A name resolver that proves its answer through its own reads names the nodes those reads went through on the record it answers with.
const resolverStep = (provedBy: readonly string[] | undefined, proven = true): SiteProvenance['pointers'][number] => ({ step: 'contenthash', name: 'site.eth', pointer: ipfsContent(CID), provenance: { via: 'integration', provider: 'ENS', proven, ...(provedBy === undefined ? {} : { provedBy }) } })
const throughResolver = (...steps: SiteProvenance['pointers']): SiteProvenance => ({ host: 'site.eth', resolver: 'name-resolver', nameRow: 'r1', root: { identity: `cid:${CID}` }, pointers: steps, ddoc: { status: 'met', refusals: [] }, mountedAt: NOW - 60_000 })

describe('the Ethereum node rows a resolver\'s record names', () => {
  it('is the row of each node the resolver\'s reads went through, beside the resolver\'s own row', () => {
    const evidence = liveNameEvidence(throughResolver(resolverStep([HANDLE])), NOW, {}, false, {}, () => ({ row: 'https://ens.example#ens', name: 'ENS' }), nodeRowOf)
    expect(evidence.provedBy).toEqual([{ row: ROW, name: 'Added node' }])
    expect(evidence.resolvedBy).toEqual({ row: 'https://ens.example#ens', name: 'ENS' })
  })

  it('holds a node that said the answer without proving it as much as one that proved it', () => {
    expect(liveNameEvidence(throughResolver(resolverStep([HANDLE], false)), NOW, {}, false, {}, undefined, nodeRowOf).provedBy).toEqual([{ row: ROW, name: 'Added node' }])
  })

  it('is a row nobody can name for a node main no longer holds, so the page is held as low as to a node nobody rated', () => {
    expect(liveNameEvidence(throughResolver(resolverStep(['nffffffffffff'])), NOW, {}, false, {}, undefined, nodeRowOf).provedBy).toEqual([{ row: 'node:nffffffffffff', name: FORGOTTEN_NODE }])
    expect(liveNameEvidence(throughResolver(resolverStep(['nunnamed'])), NOW, {}, false, {}, undefined, nodeRowOf).provedBy).toEqual([{ row: 'node:nunnamed', name: FORGOTTEN_NODE }])
    expect(liveNameEvidence(throughResolver(resolverStep([HANDLE])), NOW).provedBy).toEqual([{ row: `node:${HANDLE}`, name: FORGOTTEN_NODE }])
  })

  it('names each node once across the steps of a chain, the chain\'s own reads among them', () => {
    const live = throughResolver(resolverStep([HANDLE, 'nffffffffffff']), resolverStep([HANDLE]), { step: 'contenthash', name: 'site.eth', pointer: ipfsContent(CID), provenance: chain(HANDLE, 'Added node') })
    expect(liveNameEvidence(live, NOW, {}, false, {}, undefined, nodeRowOf).provedBy).toEqual([{ row: ROW, name: 'Added node' }, { row: 'node:nffffffffffff', name: FORGOTTEN_NODE }])
  })

  it('is none for a resolver whose record says no node it read through', () => {
    expect(liveNameEvidence(throughResolver(resolverStep(undefined)), NOW, {}, false, {}, undefined, nodeRowOf)).not.toHaveProperty('provedBy')
    expect(liveNameEvidence(throughResolver(resolverStep([])), NOW, {}, false, {}, undefined, nodeRowOf)).not.toHaveProperty('provedBy')
  })
})

describe('a record a name resolver gave that names no provider its reads went through', () => {
  it('is marked, for a record with no provedBy and for one with an empty list', () => {
    for (const provedBy of [undefined, []] as const) {
      expect(liveNameEvidence(throughResolver(resolverStep(provedBy)), NOW, {}, false, {}, undefined, nodeRowOf).readersUnnamed).toBe(true)
    }
  })

  it('is not marked when the record names a provider, nor for a record no resolver gave', () => {
    expect(liveNameEvidence(throughResolver(resolverStep([HANDLE])), NOW, {}, false, {}, undefined, nodeRowOf)).not.toHaveProperty('readersUnnamed')
    expect(liveNameEvidence(provenance([{ id: HANDLE, provider: 'Added node' }]), NOW, {}, false, {}, undefined, nodeRowOf)).not.toHaveProperty('readersUnnamed')
  })
})
