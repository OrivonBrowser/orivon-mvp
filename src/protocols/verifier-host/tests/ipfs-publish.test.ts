// What the code of a principal asks the IPFS node to announce and to name: a root the principal keeps, announced from this computer, and an IPNS
// name that points at one. The node is the end-to-end suite's fixture over real loopback HTTP, with a shared fixture network standing for the
// peers an announce reaches; a node without the features answers `unavailable`, and a root or key of another partition is as unknown as one never made.

import { afterEach, describe, expect, it } from 'vitest'
import { unmarshalIPNSRecord } from 'ipns'
import { createFixtureNetwork, startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import type { CodeReply, HostConfig } from '../protocol.js'
import type { IpfsPublishOp, IpfsPublished } from '../keep-protocol.js'
import { carOfDag } from '../../ipfs/tests/car.test-helpers.js'
import { buildDag } from '../../ipfs/tests/dag.test-helpers.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'

const SALT = 'ab'.repeat(32)
const PARTITION = 'code:app.example'
const OTHER = 'code:other.example'
const running: RunningHost[] = []
const nodes: Array<{ close: () => Promise<void> }> = []
afterEach(async () => {
  for (const host of running.splice(0)) host.server.close()
  for (const node of nodes.splice(0)) await node.close()
})

type Gateway = Awaited<ReturnType<typeof startFixtureGateway>>
type Network = ReturnType<typeof createFixtureNetwork>
type Reply = CodeReply<{ readonly published: IpfsPublished }>

async function started (options: { features?: string, network?: Network, intercept?: (url: URL) => Response | undefined } = {}): Promise<{ host: RunningHost, node: Gateway }> {
  const node = await startFixtureGateway({}, { features: options.features ?? 'add,pin,car,provide,ipns', ...(options.network !== undefined && { network: options.network }) })
  nodes.push(node)
  const deps: HostDeps = {
    fetch: async (url, init) => options.intercept?.(new URL(String(url))) ?? await fetch(url, init),
    resolveHost: async () => ['93.184.216.34'],
    post: () => {},
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') },
    routedFetch: () => async () => { throw new Error('no routed fetch in this test') }
  }
  const config: HostConfig = { port: 0, lightClient: undefined, gateways: ['https://a.gateway'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: [], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, ipfsNode: { endpoint: node.url, partitionSalt: SALT, lookupService: false } }
  const host = await startHost(config, deps)
  running.push(host)
  host.node({ type: 'node', node: 'ipfs-node', state: 'ready' })
  return { host, node }
}

/** Keeps a one-file folder in `partition` and answers its root. */
async function keeps (host: RunningHost, partition = PARTITION, text = 'tomatoes in May'): Promise<string> {
  const dag = await buildDag({ 'index.html': `<!doctype html><title>garden</title>${text}` })
  const imported = await host.answer({ kind: 'ipfs-import', partition, bytes: carOfDag(dag) }) as CodeReply<{ readonly imported: { readonly cid: string } }>
  if (!imported.ok) throw new Error(`the import failed: ${imported.reason}`)
  return dag.root.toString()
}

const ask = async (host: RunningHost, publish: IpfsPublishOp, partition = PARTITION, cancelled?: AbortSignal): Promise<Reply> =>
  await host.answer({ kind: 'ipfs-publish', partition, publish }, cancelled) as Reply

function failure (reply: Reply): { failure: string, reason: string } {
  if (reply.ok) throw new Error('expected a failure')
  return reply
}

function succeeded (reply: Reply): IpfsPublished {
  if (!reply.ok) throw new Error(`expected an answer, got ${reply.failure}: ${reply.reason}`)
  return reply.published
}

describe('announcing a root the principal keeps', () => {
  it('announces the root and its blocks to the network, and lists it as announced', async () => {
    const network = createFixtureNetwork()
    const { host } = await started({ network })
    const cid = await keeps(host)
    expect(network.announced.has(cid)).toBe(false)
    expect(succeeded(await ask(host, { op: 'provide', cid }))).toEqual({ op: 'provide', cid, blocks: expect.any(Number), bytes: expect.any(Number) })
    expect(network.announced.has(cid)).toBe(true)
    const listed = succeeded(await ask(host, { op: 'provided' }))
    expect(listed).toMatchObject({ op: 'provided', reachable: true, provided: [{ cid, announced: expect.any(Number) }] })
  })

  it('does not announce a root the principal does not keep, one another partition keeps, or text that is no content id', async () => {
    const network = createFixtureNetwork()
    const { host, node } = await started({ network })
    const cid = await keeps(host)
    expect(failure(await ask(host, { op: 'provide', cid }, OTHER))).toMatchObject({ failure: 'not-found' })
    const never = (await buildDag({ 'a.txt': 'never kept' })).root.toString()
    expect(failure(await ask(host, { op: 'provide', cid: never }))).toMatchObject({ failure: 'not-found' })
    const before = node.requests.length
    expect(failure(await ask(host, { op: 'provide', cid: 'not a content id' }))).toMatchObject({ failure: 'refused' })
    expect(failure(await ask(host, { op: 'provide', cid }, 'site:app.example'))).toMatchObject({ failure: 'refused' })
    expect(node.requests.length).toBe(before)
    expect(network.announced.size).toBe(0)
    expect(succeeded(await ask(host, { op: 'provided' }, OTHER))).toMatchObject({ provided: [] })
  })

  it('answers unavailable, and announces nothing, for a node with no announce feature or with no network to announce on', async () => {
    const plain = await started({ features: 'add,pin,car' })
    const cid = await keeps(plain.host)
    expect(failure(await ask(plain.host, { op: 'provide', cid }))).toMatchObject({ failure: 'unavailable' })
    expect(failure(await ask(plain.host, { op: 'provided' }))).toMatchObject({ failure: 'unavailable' })
    const lonely = await started()
    const kept = await keeps(lonely.host)
    expect(failure(await ask(lonely.host, { op: 'provide', cid: kept }))).toMatchObject({ failure: 'unavailable' })
  })

  it('stops announcing, once, and takes the blocks off the network', async () => {
    const network = createFixtureNetwork()
    const { host } = await started({ network })
    const cid = await keeps(host)
    await ask(host, { op: 'provide', cid })
    expect(network.blocks.size).toBeGreaterThan(0)
    expect(succeeded(await ask(host, { op: 'unprovide', cid }))).toEqual({ op: 'unprovide', cid })
    expect(network.blocks.size).toBe(0)
    expect(failure(await ask(host, { op: 'unprovide', cid }))).toMatchObject({ failure: 'not-found' })
    expect(succeeded(await ask(host, { op: 'provided' }))).toMatchObject({ provided: [] })
  })

  it('refuses an answer from the node that is not what an announce answers', async () => {
    const network = createFixtureNetwork()
    const { host } = await started({
      network,
      intercept: (url) => url.pathname.startsWith('/orivon/provide/') ? new Response(JSON.stringify({ cid: 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq', blocks: 'many', bytes: 5 }), { status: 202 }) : undefined
    })
    const cid = await keeps(host)
    expect(failure(await ask(host, { op: 'provide', cid }))).toMatchObject({ failure: 'unavailable' })
  })

  it('does not reach the node for a request cancelled before it began', async () => {
    const network = createFixtureNetwork()
    const { host, node } = await started({ network })
    const cid = await keeps(host)
    const before = node.requests.length
    const shell = new AbortController()
    shell.abort()
    await expect(host.answer({ kind: 'ipfs-publish', partition: PARTITION, publish: { op: 'provide', cid } }, shell.signal)).rejects.toThrow()
    expect(node.requests.length).toBe(before)
    expect(network.announced.size).toBe(0)
  })
})

describe('making a key and naming a root with it', () => {
  it('makes a key for the principal, the same one every time for a label, and lists it', async () => {
    const { host } = await started({ network: createFixtureNetwork() })
    const made = succeeded(await ask(host, { op: 'key-create', label: 'site' }))
    expect(made).toMatchObject({ op: 'key-create', label: 'site', name: expect.stringMatching(/^k[0-9a-z]{40,80}$/) })
    expect(succeeded(await ask(host, { op: 'key-create', label: 'site' }))).toEqual(made)
    const name = (made as { name: string }).name
    expect(succeeded(await ask(host, { op: 'keys' }))).toEqual({ op: 'keys', keys: [{ label: 'site', name, cid: null, sequence: null, published: null }] })
    expect(succeeded(await ask(host, { op: 'keys' }, OTHER))).toEqual({ op: 'keys', keys: [] })
  })

  it('refuses a label that is not 1 to 64 letters, digits, dots, hyphens or underscores, before the node is asked', async () => {
    const { host, node } = await started({ network: createFixtureNetwork() })
    const before = node.requests.length
    for (const label of ['', 'has space', 'a'.repeat(65), 'slash/inside', 'ünï']) {
      expect(failure(await ask(host, { op: 'key-create', label })), label).toMatchObject({ failure: 'refused' })
    }
    expect(node.requests.length).toBe(before)
  })

  it('points the name at a root the principal keeps, and a peer resolves it', async () => {
    const network = createFixtureNetwork()
    const { host } = await started({ network })
    const cid = await keeps(host)
    const name = (succeeded(await ask(host, { op: 'key-create', label: 'site' })) as { name: string }).name
    const first = succeeded(await ask(host, { op: 'name-publish', label: 'site', cid }))
    expect(first).toMatchObject({ op: 'name-publish', name, cid, sequence: 1, peers: expect.any(Number) })
    expect(unmarshalIPNSRecord(network.records.get(name) ?? new Uint8Array()).value).toBe(`/ipfs/${cid}`)
    const again = succeeded(await ask(host, { op: 'name-publish', label: 'site', cid }))
    expect(again).toMatchObject({ sequence: 2 })
    expect(succeeded(await ask(host, { op: 'keys' }))).toMatchObject({ keys: [{ label: 'site', name, cid, sequence: 2 }] })
  })

  it('does not name with a key of another partition, a key never made, or a root the principal does not keep', async () => {
    const network = createFixtureNetwork()
    const { host } = await started({ network })
    const cid = await keeps(host)
    await ask(host, { op: 'key-create', label: 'site' })
    expect(failure(await ask(host, { op: 'name-publish', label: 'site', cid }, OTHER))).toMatchObject({ failure: 'not-found' })
    expect(failure(await ask(host, { op: 'name-publish', label: 'unmade', cid }))).toMatchObject({ failure: 'not-found' })
    const never = (await buildDag({ 'a.txt': 'never kept' })).root.toString()
    expect(failure(await ask(host, { op: 'name-publish', label: 'site', cid: never }))).toMatchObject({ failure: 'not-found' })
    expect(failure(await ask(host, { op: 'name-publish', label: 'site', cid: 'not a content id' }))).toMatchObject({ failure: 'refused' })
    expect(network.records.size).toBe(0)
  })

  it('answers unavailable when no peer took the record, and for a node with no naming feature', async () => {
    const lonely = await started()
    const cid = await keeps(lonely.host)
    await ask(lonely.host, { op: 'key-create', label: 'site' })
    expect(failure(await ask(lonely.host, { op: 'name-publish', label: 'site', cid }))).toMatchObject({ failure: 'unavailable' })
    const plain = await started({ features: 'add,pin,car,provide' })
    expect(failure(await ask(plain.host, { op: 'key-create', label: 'site' }))).toMatchObject({ failure: 'unavailable' })
    expect(failure(await ask(plain.host, { op: 'keys' }))).toMatchObject({ failure: 'unavailable' })
  })
})
