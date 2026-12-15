import { describe, expect, it } from 'vitest'
import type { LoadRow } from '../../../resolution/load-order.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import type { GatherAsk, GatherAsker } from '../../gather-asker.js'
import { createIntegrationSource } from '../../integration-source.js'
import type { Sites } from '../sites.js'
import { DEFAULT_WITH_IPFS } from '../../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { sitesOf } from './ipfs-row.test-helpers.js'
import { arweaveContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

const P = 'https://top.example'
const ID = 'a'.repeat(43)
const ROW = 'https://arweave.example#arw-source'
const record: NameRecord = { type: 'arw', pointer: arweaveContent(ID), provenance: { via: 'fixture' } }
const ORDER: LoadRow[] = [...DEFAULT_WITH_IPFS.filter((row) => row.id !== ROW), { id: ROW, mode: 'on' }]

/** A table that tells main of the loads a page claims, whose only way to load an Arweave record is an installed source that records what it is asked. */
function table (): { sites: Sites, asks: GatherAsk[] } {
  const asks: GatherAsk[] = []
  const asker: GatherAsker = {
    ask: async (ask) => {
      asks.push(ask)
      return { mountId: 'm1', identity: `arw:${ID}`, pointers: [], ddoc: { status: 'met', refusals: [] } }
    },
    reply: () => {},
    progress: () => {}
  }
  const resolver: NameResolver = { id: 'stub', title: 'ENS', namespaces: ['.eth'], resolve: async () => [record] }
  const gatherer = createIntegrationSource({ source: { row: ROW, record: 'arw', name: 'Arweave example' }, asker, salt: 'aabbccdd' })
  const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [{ row: ROW, gatherer, installed: { type: 'arw', name: 'Arweave example' } }] })])
  const sites = sitesOf(registry, () => 0, undefined, undefined, undefined, undefined, ORDER, undefined, () => {})
  return { sites, asks }
}

const mounts = (asks: readonly GatherAsk[]): GatherAsk[] => asks.filter((ask) => ask.call.fn === 'mount')

describe('Sites: which mounts an installed source is asked for lines', () => {
  it('asks for them when a page may show the mount: the page load that starts it, and a mount kept in a partition that a page load may join', async () => {
    const { sites, asks } = table()
    await sites.get('a.eth', P, false, true)
    await sites.get('b.eth', P)
    await sites.latest('c.eth', P)
    expect(mounts(asks)).toHaveLength(3)
    for (const ask of mounts(asks)) expect(ask.report, `${ask.onBehalfOf} was not asked for lines`).toBeTypeOf('function')
  })

  it('never asks for them when no page can show the mount: a re-prove, a fixed load, or a mount that is kept in no partition', async () => {
    const { sites, asks } = table()
    await sites.get('b.eth', P)
    asks.length = 0
    await sites.proveNow('b.eth', P)
    // A fixed load is answered only with content that was checked, and an installed reader's word counts as the check only where `readerCounts` says the person's providers rate it enough.
    await sites.getRecords('e', { names: { name: 'e', records: [record], resolver: 'fixed' } as never, party: 'someone', readerCounts: async () => true }, P)
    await sites.get('f.eth', undefined, false, true)
    await sites.latest('g.eth', undefined)
    expect(mounts(asks)).toHaveLength(4)
    for (const ask of mounts(asks)) expect(Object.hasOwn(ask, 'report'), `${ask.onBehalfOf} was asked for lines`).toBe(false)
  })
})
