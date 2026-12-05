// With the person's node chosen for IPFS (a row that reads a program on this computer, On), a principal's code read of content reaches that node and no server of anyone else's choosing, the
// rows of the gateways among them, wherever the person placed them and whether they are On or on Ask: a read for code has no yes of the person's. A node that cannot serve is `unavailable`; it is
// never a reason to read a gateway. The reader here is the IPFS package's, over a fake network: `gw.requests` says which server was asked.

import { afterEach, describe, expect, it } from 'vitest'
import { buildDag, fakeGateways } from '../../ipfs/tests/dag.test-helpers.js'
import { GATEWAYS_ROW_ID, NODE_ROW_ID, ipfsOrder, ipfsWorld } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import type { LoadMode, LoadRow } from '../../resolution/load-order.js'
import type { FromHost, HostConfig, HostRequest } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'

const GATEWAY = 'https://a.gateway'
const NODE = 'http://127.0.0.1:20123'
const SALT = 'ab'.repeat(32)
const FAST = { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 500 }
const PARTITION = 'code:https://app.example'
const dag = await buildDag({ 'index.html': '<h1>typed</h1>' })
const CID = dag.root.toString()
const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

function config (overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, routePorts: { nym: 0, socks5: 0, integration: 0 }, lightClient: undefined, gateways: [GATEWAY], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: [], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, ...overrides }
}

/** The package's two rows, the node's reaching a node as main marks it, in `order`; main says every row's word counts. */
async function started (order: readonly LoadRow[]) {
  const gw = fakeGateways(dag.blocks)
  const reader = ipfsWorld({ fetch: gw.fetch, node: NODE, gateways: [GATEWAY], nameServices: [], limits: FAST }, order, true)
  const deps: HostDeps = {
    fetch: async () => { throw new Error('the host reads nothing itself in this test') },
    routedFetch: () => async () => { throw new Error('the host reads nothing itself in this test') },
    resolveHost: async () => { throw new Error('no name is resolved in this test') },
    post: reader.post((_message: FromHost) => {}),
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') },
    readerCounts: async () => true
  }
  const host = await startHost(config({ ...reader.config, protocolPartitionSalt: SALT }), deps)
  reader.attach(host)
  running.push(host)
  return { host, reader, gw }
}

const REQUESTS: ReadonlyArray<readonly [string, HostRequest]> = [
  ['get', { kind: 'ipfs-get', cid: CID, path: 'index.html', partition: PARTITION, maxBytes: 1_000_000 }],
  ['list', { kind: 'ipfs-folder', cid: CID, partition: PARTITION }],
  ['stat', { kind: 'ipfs-stat', cid: CID, path: 'index.html', partition: PARTITION }]
]
const toGateway = (gw: { readonly requests: readonly string[] }): string[] => gw.requests.filter((url) => url.startsWith(`${GATEWAY}/`))
const toNode = (gw: { readonly requests: readonly string[] }): string[] => gw.requests.filter((url) => url.startsWith(`${NODE}/`))
const mountedBy = (reader: { readonly calls: readonly string[] }): string[] => reader.calls.filter((call) => call.endsWith(':mount')).map((call) => call.split(':')[0] as string)

/** The person's order with the gateways' row placed first, then the node's, each in the mode given. */
const gatewaysFirst = (gateways: LoadMode, node: LoadMode): LoadRow[] => [{ id: GATEWAYS_ROW_ID, mode: gateways }, { id: NODE_ROW_ID, mode: node }, ...ipfsOrder('off', 'off').filter((row) => row.id !== GATEWAYS_ROW_ID && row.id !== NODE_ROW_ID)]

describe('a principal\'s code read, with the person\'s node chosen for IPFS', () => {
  for (const [name, request] of REQUESTS) {
    for (const [where, order] of [['the gateways On after it', ipfsOrder('on', 'on')], ['the gateways On before it', gatewaysFirst('on', 'on')], ['the gateways on Ask', ipfsOrder('on', 'ask')]] as const) {
      it(`${name}: reaches the node and no gateway, with ${where}`, async () => {
        const { host, reader, gw } = await started(order)
        expect(await host.answer(request)).toMatchObject({ ok: true })
        expect(mountedBy(reader)).toEqual(['node'])
        expect(toNode(gw).length).toBeGreaterThan(0)
        expect(toGateway(gw)).toEqual([])
      })

      it(`${name}: answers unavailable when the node cannot serve, and reads no gateway, with ${where}`, async () => {
        const { host, reader, gw } = await started(order)
        gw.missing.add(NODE)
        expect(await host.answer(request)).toMatchObject({ ok: false, failure: 'unavailable' })
        expect(mountedBy(reader)).toEqual(['node'])
        expect(toGateway(gw)).toEqual([])
      })
    }
  }
})
