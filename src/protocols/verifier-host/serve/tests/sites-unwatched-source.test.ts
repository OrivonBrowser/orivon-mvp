import { describe, expect, it } from 'vitest'
import { DEFAULT_LOAD_ORDER } from '../../../resolution/load-order.js'
import type { LoadRow } from '../../../resolution/load-order.js'
import { LoadProgress } from '../../../resolution/progress.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { NameResolver } from '../../../resolution/providers.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../ens/descriptor.js'
import type { GatherAsk, GatherAsker } from '../../gather-asker.js'
import { createIntegrationSource } from '../../integration-source.js'
import { Sites } from '../sites.js'

const P = 'https://top.example'
const ID = 'a'.repeat(43)
const ROW = 'https://arweave.example#arw-source'
const record: NameRecord = { type: 'arw', pointer: { kind: 'arweave', id: ID }, provenance: { via: 'fixture' } }
const ORDER: LoadRow[] = [...DEFAULT_LOAD_ORDER.filter((row) => row.id !== ROW), { id: ROW, mode: 'on' }]

/** A table whose only way to load an Arweave record is an installed source that records what it is asked, with a `LoadProgress` for each watched load. */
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
  const sites = new Sites(registry, () => 0, undefined, undefined, undefined, undefined, ORDER, undefined, () => new LoadProgress())
  return { sites, asks }
}

const mounts = (asks: readonly GatherAsk[]): GatherAsk[] => asks.filter((ask) => ask.call.fn === 'mount')

describe('Sites: which mounts an installed source is asked for lines', () => {
  it('asks for them when the mount is a page load the person started, whose steps a screen may show', async () => {
    const { sites, asks } = table()
    await sites.get('a.eth', P, false, true)
    expect(mounts(asks)).toHaveLength(1)
    expect(mounts(asks)[0]?.report).toBeTypeOf('function')
  })

  it('never asks for them for a mount nobody can watch: a re-prove, an update check, a fixed load or a mount that is not a page load', async () => {
    const { sites, asks } = table()
    await sites.get('b.eth', P)
    await sites.latest('c.eth', P)
    await sites.proveNow('d.eth', P)
    await sites.getRecords('e', { names: { name: 'e', records: [record], resolver: 'fixed' } as never, party: 'someone' }, P)
    await sites.get('f.eth', undefined, false, true)
    expect(mounts(asks).length).toBeGreaterThanOrEqual(4)
    for (const ask of mounts(asks)) expect(Object.hasOwn(ask, 'report'), `${ask.onBehalfOf} was asked for lines`).toBe(false)
  })
})
