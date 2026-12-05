// A mount says which row of its group chose the record it loaded, by the handle main gave the row: the one fact that lets main hold a page to the rating of the
// name resolver behind it. A mount no row chose (the host's own resolvers asked with no row in the group) names none.

import { afterEach, describe, expect, it } from 'vitest'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import { ipfsWorld } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import type { FromHost, HostConfig, NameChainEntry, NameResolverEntry } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'

const dag = await buildDag({ 'index.html': '<h1>from a resolver</h1>' })
const CID = dag.root.toString()
const SAID = { ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [] }
const NOTHING = { ownerDefault: null, records: [] }
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

const row = (handle: string, name: string, extra: Partial<NameResolverEntry> = {}): NameResolverEntry => ({ namespace: '.fixturens', handle, name, reaches: false, ...extra })

const NODE = 'http://127.0.0.1:20123'

/** A host whose rows answer as `answers` says by handle, and whose `.eth` names are the fixture's, loaded through the IPFS package's rows. */
async function hostOver (rows: readonly NameChainEntry[], answers: Readonly<Record<string, unknown>>): Promise<RunningHost> {
  const gateways = fakeGateways(dag.blocks)
  const serve = async (url: string, init?: RequestInit): Promise<Response> => await gateways.fetch(url, { headers: (init?.headers ?? {}) as Record<string, string>, signal: init?.signal ?? new AbortController().signal })
  const reader = ipfsWorld({ fetch: gateways.fetch, node: NODE, gateways: ['https://a.gateway'], nameServices: [] })
  let started: RunningHost | undefined
  const deps: HostDeps = {
    fetch: serve,
    routedFetch: () => serve,
    resolveHost: async () => { throw new Error('no name is resolved in this test') },
    post: reader.post((message: FromHost) => {
      if (message.type !== 'code-call' || !message.code.startsWith('NAMES_')) return
      setTimeout(() => { started?.codeReply({ type: 'code-reply', id: message.id, ok: true, value: answers[message.provider] ?? NOTHING }) }, 0)
    }),
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') }
  }
  const config: HostConfig = { port: 0, lightClient: undefined, gateways: ['https://a.gateway'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {}, namePaths: { integration: ['fixturens', 'eth'], engine: [], other: 'engine', found: [] }, nameResolvers: rows, fixtures: { 'named.eth': `ipfs://${CID}` }, ...reader.config }
  const host = await startHost(config, deps)
  reader.attach(host)
  started = host
  running.push(host)
  return host
}

const mount = async (host: RunningHost, name: string): Promise<unknown> => await host.answer({ kind: 'mount', host: name, partition: `https://${name}` })

describe('the row a mount names as the one that chose its record', () => {
  it('is the installed row that said where the name points', async () => {
    const host = await hostOver([row('r1', 'Fixture names')], { r1: SAID })
    expect(await mount(host, 'site.fixturens')).toMatchObject({ host: 'site.fixturens', nameRow: 'r1' })
  })

  it('is the row below the ones that found nothing, and the handle of that row alone', async () => {
    const host = await hostOver([row('r1', 'First names'), row('r2', 'Second names'), row('r3', 'Third names')], { r1: NOTHING, r2: SAID, r3: SAID })
    expect(await mount(host, 'site.fixturens')).toMatchObject({ nameRow: 'r2' })
  })

  it('is the host\'s own row when its resolvers answered the name, by the handle main gave that row', async () => {
    const own: NameResolverEntry = { namespace: '.eth', handle: 'r0', name: "Orivon's ENS resolver", reaches: false, own: true }
    const host = await hostOver([own, row('r1', 'Fixture names')], {})
    expect(await mount(host, 'named.eth')).toMatchObject({ host: 'named.eth', nameRow: 'r0' })
  })

  it('is none for a name a test build\'s fixtures answered ahead of a row that is not the host\'s own', async () => {
    const host = await hostOver([row('r1', 'Fixture names'), row('r2', 'Eth names', { namespace: '.eth' })], {})
    const found = await mount(host, 'named.eth')
    expect(found).toMatchObject({ host: 'named.eth' })
    expect(found).not.toHaveProperty('nameRow')
  })
})
