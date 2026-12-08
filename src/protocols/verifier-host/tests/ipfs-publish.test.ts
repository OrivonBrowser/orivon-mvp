// What the code of a principal asks the IPFS node to announce and to name: a root the principal keeps, announced from this computer, and an IPNS
// name that points at one. The node is the end-to-end suite's fixture over real loopback HTTP, with a shared fixture network standing for the
// peers an announce reaches; a node without the features answers `unavailable`, and a root or key of another partition is as unknown as one never made.

import { afterEach, describe, expect, it } from 'vitest'
import { unmarshalIPNSRecord } from 'ipns'
import { createFixtureNetwork, FIXTURE_ORIGIN, PLAIN_START_FEATURES, PUBLISHING_START_FEATURES, startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import type { CodeReply, HostConfig } from '../protocol.js'
import { INTERNAL_PARTITION } from '../keep-protocol.js'
import { lacksWords } from '../keep-words.js'
import type { IpfsPublishOp, IpfsPublished } from '../keep-protocol.js'
import { keyScopeOf, partitionStoreKey } from '../partition-key.js'
import { carOfDag } from '../../ipfs/tests/car.test-helpers.js'
import { buildDag } from '../../ipfs/tests/dag.test-helpers.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'
import { PARTITION_HEADER } from '../../ipfs-node/protocol.js'

const SALT = 'ab'.repeat(32)
const KEY_SALT = 'cd'.repeat(32)
const PARTITION = 'code:app.example'
const OTHER = 'code:other.example'
const running: RunningHost[] = []
const nodes: Array<{ close: () => Promise<void> }> = []
afterEach(async () => {
  for (const host of running.splice(0)) host.server.close()
  for (const node of nodes.splice(0)) await node.close()
})

/** Where each host's node is and the salt its partitions are named by: what `keeps` needs to put a folder in the node as the node's own page does. */
const nodesOf = new WeakMap<RunningHost, { readonly url: string, readonly salt: string }>()

type Gateway = Awaited<ReturnType<typeof startFixtureGateway>>
type Network = ReturnType<typeof createFixtureNetwork>
type Reply = CodeReply<{ readonly published: IpfsPublished }>

async function started (options: { features?: string, network?: Network, intercept?: (url: URL) => Response | undefined, partitionSalt?: string, keyScopeSalt?: string | null, keysLocked?: boolean, punch?: string } = {}): Promise<{ host: RunningHost, node: Gateway }> {
  const node = await startFixtureGateway({}, { features: options.features ?? 'add,pin,car,provide,ipns,sealed-keys', ...(options.network !== undefined && { network: options.network }), ...(options.keysLocked === true && { keysLocked: true }), ...(options.punch !== undefined && { punch: options.punch }) })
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
  const config: HostConfig = { port: 0, lightClient: undefined, gateways: ['https://a.gateway'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: [], ipnsSequences: {}, ipfsNode: { endpoint: node.url, partitionSalt: options.partitionSalt ?? SALT, ...(options.keyScopeSalt !== null && { keyScopeSalt: options.keyScopeSalt ?? KEY_SALT }), lookupService: false } }
  const host = await startHost(config, deps)
  running.push(host)
  host.node({ type: 'node', node: 'ipfs-node', state: 'ready' })
  nodesOf.set(host, { url: node.url, salt: options.partitionSalt ?? SALT })
  return { host, node }
}

/** Keeps a one-file folder in `partition` as the node's own page does, by importing its CAR into the node, and answers its root. */
async function keeps (host: RunningHost, partition = PARTITION, text = 'tomatoes in May'): Promise<string> {
  const dag = await buildDag({ 'index.html': `<!doctype html><title>garden</title>${text}` })
  const where = nodesOf.get(host)
  if (where === undefined) throw new Error('this host has no node to keep in')
  const imported = await fetch(`${where.url}/orivon/import`, { method: 'POST', headers: { [PARTITION_HEADER]: partitionStoreKey(where.salt, partition), 'content-type': 'application/vnd.ipld.car' }, body: new Uint8Array(carOfDag(dag)) })
  if (!imported.ok) throw new Error(`the import failed: the node answered ${String(imported.status)}`)
  await imported.body?.cancel()
  return dag.root.toString()
}

/** The scope of the principal whose partition is `partition`: the same name, since nothing in these tests retires a partition. */
const ask = async (host: RunningHost, publish: IpfsPublishOp, partition = PARTITION, cancelled?: AbortSignal, keys = partition): Promise<Reply> =>
  await host.answer({ kind: 'ipfs-publish', partition, keys, publish }, cancelled) as Reply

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

  it('lists the addresses the node says a root can be fetched from, and leaves out what is no address without refusing the list', async () => {
    const network = createFixtureNetwork()
    const { host } = await started({
      network,
      intercept: (url) => url.pathname === '/orivon/provided'
        ? new Response(JSON.stringify({ provided: [{ cid: network.announced.keys().next().value ?? '', announced: 1, origins: [FIXTURE_ORIGIN, 'http://not-an-address', 7, '/x'.repeat(400)] }], reachable: true }), { headers: { 'content-type': 'application/json' } })
        : undefined
    })
    const cid = await keeps(host)
    succeeded(await ask(host, { op: 'provide', cid }))
    expect(succeeded(await ask(host, { op: 'provided' }))).toMatchObject({ provided: [{ cid, origins: [FIXTURE_ORIGIN] }] })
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
    await expect(host.answer({ kind: 'ipfs-publish', partition: PARTITION, keys: PARTITION, publish: { op: 'provide', cid } }, shell.signal)).rejects.toThrow()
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

  it('says in the words of `lacksWords` that a node started without publishing cannot announce or name, which is how the shell tells it from a node that is not there', async () => {
    const reading = await started({ features: 'add,pin,car' })
    const cid = await keeps(reading.host)
    expect(failure(await ask(reading.host, { op: 'provided' })).reason).toBe(lacksWords('provide'))
    expect(failure(await ask(reading.host, { op: 'provide', cid })).reason).toBe(lacksWords('provide'))
    expect(failure(await ask(reading.host, { op: 'unprovide', cid })).reason).toBe(lacksWords('provide'))
    expect(failure(await ask(reading.host, { op: 'keys' })).reason).toBe(lacksWords('ipns'))
  })
})

describe('a node started without --publish, which advertises no announce route (a person who has not said yes to publishing)', () => {
  it('makes a key, lists it, names a root with it and lists the name, all of which need the words of its keys and none of the announce routes', async () => {
    const network = createFixtureNetwork()
    const { host } = await started({ network, features: PLAIN_START_FEATURES })
    const cid = await keeps(host)
    const made = succeeded(await ask(host, { op: 'key-create', label: 'site' })) as { name: string }
    expect(made).toMatchObject({ op: 'key-create', label: 'site', name: expect.stringMatching(/^k[0-9a-z]{40,80}$/) })
    expect(succeeded(await ask(host, { op: 'keys' }))).toMatchObject({ keys: [{ label: 'site', name: made.name, cid: null }] })
    expect(succeeded(await ask(host, { op: 'name-publish', label: 'site', cid }))).toMatchObject({ op: 'name-publish', name: made.name, cid, sequence: 1 })
    expect(unmarshalIPNSRecord(network.records.get(made.name) ?? new Uint8Array()).value).toBe(`/ipfs/${cid}`)
    expect(succeeded(await ask(host, { op: 'keys' }))).toMatchObject({ keys: [{ label: 'site', name: made.name, cid, sequence: 1 }] })
    expect(succeeded(await ask(host, { op: 'keys' }, OTHER))).toEqual({ op: 'keys', keys: [] })
  })

  it('makes a name last as long as a page asked, since the node says it can', async () => {
    const network = createFixtureNetwork()
    const { host } = await started({ network, features: PLAIN_START_FEATURES })
    const cid = await keeps(host)
    await ask(host, { op: 'key-create', label: 'site' })
    expect(succeeded(await ask(host, { op: 'name-publish', label: 'site', cid, lifetimeSeconds: 30 * 24 * 60 * 60 }))).toMatchObject({ op: 'name-publish', sequence: 1 })
  })

  it('answers unavailable to every announce operation, without sending the node a request that would be answered 404', async () => {
    const { host, node } = await started({ network: createFixtureNetwork(), features: PLAIN_START_FEATURES })
    const cid = await keeps(host)
    const before = node.requests.length
    for (const publish of [{ op: 'provide', cid }, { op: 'unprovide', cid }, { op: 'provided' }] as const) {
      expect(failure(await ask(host, publish)), publish.op).toMatchObject({ failure: 'unavailable' })
    }
    expect(node.requests.filter((request) => request.startsWith('/orivon/provide')).length).toBe(0)
    expect(node.requests.slice(before).every((request) => request === '/health')).toBe(true)
  })

  it('announces once the same node is started with --publish, which advertises the announce routes too', async () => {
    const network = createFixtureNetwork()
    const { host } = await started({ network, features: PUBLISHING_START_FEATURES })
    const cid = await keeps(host)
    expect(succeeded(await ask(host, { op: 'provide', cid }))).toMatchObject({ op: 'provide', cid })
    expect(network.announced.has(cid)).toBe(true)
  })
})

describe('naming a root without waiting for the whole walk', () => {
  const BACKGROUND = `${PLAIN_START_FEATURES}`

  async function named (features: string): Promise<{ reply: Reply, publishes: ReadonlyArray<{ name: string, background: boolean }>, name: string, network: Network, node: Gateway }> {
    const network = createFixtureNetwork()
    const { host, node } = await started({ network, features })
    const cid = await keeps(host)
    const name = (succeeded(await ask(host, { op: 'key-create', label: 'site' })) as { name: string }).name
    const reply = await ask(host, { op: 'name-publish', label: 'site', cid })
    return { reply, publishes: node.publishes, name, network, node }
  }

  it('asks to be answered early, and says the put is done when a first peer took the record', async () => {
    const { reply, publishes, name, network } = await named(BACKGROUND)
    expect(succeeded(reply)).toMatchObject({ op: 'name-publish', name, sequence: 1, peers: 1, put: 'done' })
    expect(publishes).toEqual([{ name, background: true }])
    expect(network.records.has(name)).toBe(true)
  })

  it('says pending, with no peers, while the put still runs, and a peer resolves the name once it ends', async () => {
    const network = createFixtureNetwork()
    const { host, node } = await started({ network, features: BACKGROUND })
    const cid = await keeps(host)
    const name = (succeeded(await ask(host, { op: 'key-create', label: 'site' })) as { name: string }).name
    node.setPending(true)
    expect(succeeded(await ask(host, { op: 'name-publish', label: 'site', cid }))).toMatchObject({ op: 'name-publish', sequence: 1, peers: 0, put: 'pending' })
    expect(network.records.has(name)).toBe(false)
    node.finishPuts()
    expect(network.records.has(name)).toBe(true)
  })

  it('asks for nothing early of a node that does not say it can, and gives no put', async () => {
    const { reply, publishes, name } = await named('add,pin,car,provide,ipns,sealed-keys')
    const answered = succeeded(reply)
    expect(answered).toMatchObject({ op: 'name-publish', name, sequence: 1, peers: 1 })
    expect(answered).not.toHaveProperty('put')
    expect(publishes).toEqual([{ name, background: false }])
  })
})

describe('naming a root for longer than the node\'s default', () => {
  const LONG = 90 * 24 * 60 * 60
  const WITH_LIFETIME = 'add,pin,car,provide,ipns,sealed-keys,ipns-lifetime'

  async function named (lifetimeSeconds: number | undefined, features?: string): Promise<{ reply: Reply, endsInMs: number | undefined, requests: number }> {
    const network = createFixtureNetwork()
    const { host, node } = await started({ network, ...(features !== undefined && { features }) })
    const cid = await keeps(host)
    const name = (succeeded(await ask(host, { op: 'key-create', label: 'site' })) as { name: string }).name
    const before = node.requests.length
    const reply = await ask(host, { op: 'name-publish', label: 'site', cid, ...(lifetimeSeconds !== undefined && { lifetimeSeconds }) })
    const record = network.records.get(name)
    return { reply, endsInMs: record === undefined ? undefined : Date.parse(unmarshalIPNSRecord(record).validity) - Date.now(), requests: node.requests.length - before }
  }

  it('asks the node for a record valid that long, and the record a peer resolves ends that far off', async () => {
    const { reply, endsInMs } = await named(LONG, WITH_LIFETIME)
    expect(succeeded(reply)).toMatchObject({ op: 'name-publish', sequence: 1 })
    expect(endsInMs).toBeGreaterThan((LONG - 60) * 1000)
    expect(endsInMs).toBeLessThanOrEqual(LONG * 1000)
  })

  it('sends no lifetime when none is asked, so the record is the node\'s own', async () => {
    const { reply, endsInMs } = await named(undefined, WITH_LIFETIME)
    succeeded(reply)
    expect(endsInMs).toBeLessThanOrEqual(60 * 60 * 1000)
  })

  it('answers unavailable, and names nothing, for a node that does not say it makes a record valid for a lifetime', async () => {
    const { reply, endsInMs } = await named(LONG)
    expect(failure(reply)).toMatchObject({ failure: 'unavailable' })
    expect(endsInMs).toBeUndefined()
  })

  it.each([0, -1, 1.5, 365 * 24 * 60 * 60 + 1, Number.NaN])('refuses a lifetime of %s before the node is asked', async (lifetime) => {
    const { reply, requests } = await named(lifetime, WITH_LIFETIME)
    expect(failure(reply)).toMatchObject({ failure: 'refused' })
    expect(requests).toBe(0)
  })

  it('does not tell the page its name lasts longer than the node said: a record that ends sooner than asked is an unexpected answer', async () => {
    let answer: object | undefined
    const { host } = await started({
      network: createFixtureNetwork(),
      features: WITH_LIFETIME,
      intercept: (url) => url.pathname === '/orivon/ipns/publish' && answer !== undefined ? new Response(JSON.stringify(answer), { headers: { 'content-type': 'application/json' } }) : undefined
    })
    const cid = await keeps(host)
    const name = (succeeded(await ask(host, { op: 'key-create', label: 'site' })) as { name: string }).name
    answer = { name, cid, sequence: 1, peers: 1, validUntil: Math.floor(Date.now() / 1000) + 3600 }
    expect(failure(await ask(host, { op: 'name-publish', label: 'site', cid, lifetimeSeconds: LONG }))).toMatchObject({ failure: 'unavailable', reason: expect.stringContaining('unexpected') })
    expect(succeeded(await ask(host, { op: 'name-publish', label: 'site', cid }))).toMatchObject({ op: 'name-publish', sequence: 1 })
  })
})

/** The node's requests whose path starts with `prefix`, in order. */
const sent = (node: Gateway, prefix: string): Array<{ method?: string, path: string, partition?: string | string[], keys?: string | string[] }> => node.calls.filter((call: { path: string }) => call.path.startsWith(prefix))

describe('the scope a principal\'s keys are kept under', () => {
  it('goes on the three key operations and on no other, as the scope the key scope salt and the scope\'s name make', async () => {
    const network = createFixtureNetwork()
    const { host, node } = await started({ network })
    const cid = await keeps(host)
    const scope = keyScopeOf(KEY_SALT, PARTITION)
    expect(scope).toMatch(/^[A-Za-z0-9_-]{43}$/)
    for (const publish of [{ op: 'provide', cid }, { op: 'provided' }, { op: 'unprovide', cid }, { op: 'publishing' }] as const) succeeded(await ask(host, publish))
    succeeded(await ask(host, { op: 'key-create', label: 'site' }))
    succeeded(await ask(host, { op: 'keys' }))
    await ask(host, { op: 'provide', cid })
    succeeded(await ask(host, { op: 'name-publish', label: 'site', cid }))
    const keyCalls = sent(node, '/orivon/ipns/')
    expect(keyCalls.map((call) => call.path)).toEqual(['/orivon/ipns/keys', '/orivon/ipns/keys', '/orivon/ipns/publish'])
    for (const call of keyCalls) expect(call.keys).toBe(scope)
    const others = [...sent(node, '/orivon/provide'), ...sent(node, '/orivon/provided'), ...sent(node, '/orivon/publishing'), ...sent(node, '/orivon/import')]
    expect(others.length).toBeGreaterThanOrEqual(5)
    for (const call of others) expect(call.keys).toBeUndefined()
  })

  it('is not the key of the cache partition, which is sent beside it, and is made from a salt of its own', async () => {
    const { host, node } = await started()
    await ask(host, { op: 'key-create', label: 'site' })
    const [call] = sent(node, '/orivon/ipns/keys')
    expect(call?.partition).toBe(partitionStoreKey(SALT, PARTITION))
    expect(call?.keys).not.toBe(call?.partition)
    expect(call?.keys).not.toBe(partitionStoreKey(SALT, PARTITION))
    expect(call?.keys).not.toBe(partitionStoreKey(KEY_SALT, PARTITION))
    expect(call?.keys).toBe(keyScopeOf(KEY_SALT, PARTITION))
  })

  it('does not change with the cache partition, so a key made before a clear of cached data or a Delete is still the principal\'s after it', async () => {
    const network = createFixtureNetwork()
    const { host, node } = await started({ network })
    const made = succeeded(await ask(host, { op: 'key-create', label: 'site' }))
    // The partition is a new name (a retirement) under a new salt (a clear), while the scope the main process names is the first generation's.
    const retired = await host.answer({ kind: 'ipfs-publish', partition: `${PARTITION}#2`, keys: PARTITION, publish: { op: 'keys' } }) as Reply
    expect(succeeded(retired)).toMatchObject({ keys: [{ label: 'site', name: (made as { name: string }).name }] })
    const [first, second] = sent(node, '/orivon/ipns/keys')
    expect(second?.partition).not.toBe(first?.partition)
    expect(second?.keys).toBe(first?.keys)
    const cleared = await started({ network: createFixtureNetwork(), partitionSalt: 'ef'.repeat(32) })
    await ask(cleared.host, { op: 'key-create', label: 'site' })
    expect(sent(cleared.node, '/orivon/ipns/keys')[0]?.partition).not.toBe(first?.partition)
    expect(sent(cleared.node, '/orivon/ipns/keys')[0]?.keys).toBe(first?.keys)
  })

  it('differs for another principal, and for another profile\'s salt', async () => {
    const { host, node } = await started()
    await ask(host, { op: 'key-create', label: 'site' })
    await ask(host, { op: 'key-create', label: 'site' }, OTHER)
    await ask(host, { op: 'key-create', label: 'site' }, 'code:nym:app.example')
    const other = await started({ keyScopeSalt: '12'.repeat(32) })
    await ask(other.host, { op: 'key-create', label: 'site' })
    const scopes = [...sent(node, '/orivon/ipns/keys'), ...sent(other.node, '/orivon/ipns/keys')].map((call) => call.keys)
    expect(new Set(scopes).size).toBe(4)
    expect(succeeded(await ask(host, { op: 'keys' }, OTHER))).toMatchObject({ keys: [{ label: 'site' }] })
    expect(node.keyScopes()).toHaveLength(3)
  })

  it('is refused unless it names a principal\'s partition, before the node is asked', async () => {
    const { host, node } = await started()
    const cid = await keeps(host)
    const before = node.requests.length
    for (const keys of ['', 'site:app.example', 'app.example', `code:${'a'.repeat(208)}`, 'code:has space', 'code:ünï']) {
      for (const publish of [{ op: 'key-create', label: 'site' }, { op: 'keys' }, { op: 'name-publish', label: 'site', cid }, { op: 'provide', cid }] as const) {
        expect(failure(await ask(host, publish, PARTITION, undefined, keys)), `${keys} ${publish.op}`).toMatchObject({ failure: 'refused' })
      }
    }
    expect(node.requests.length).toBe(before)
  })

  it('makes no key and sends nothing when the host has no key scope salt, and still announces', async () => {
    const network = createFixtureNetwork()
    const { host, node } = await started({ network, keyScopeSalt: null })
    const cid = await keeps(host)
    const before = sent(node, '/orivon/ipns/').length
    expect(failure(await ask(host, { op: 'key-create', label: 'site' }))).toMatchObject({ failure: 'unavailable' })
    expect(failure(await ask(host, { op: 'keys' }))).toMatchObject({ failure: 'unavailable' })
    expect(failure(await ask(host, { op: 'name-publish', label: 'site', cid }))).toMatchObject({ failure: 'unavailable' })
    expect(sent(node, '/orivon/ipns/')).toHaveLength(before)
    expect(succeeded(await ask(host, { op: 'provide', cid }))).toMatchObject({ op: 'provide' })
  })

  it('is not used with a node that does not say it keeps its keys sealed, whatever else it can do', async () => {
    const network = createFixtureNetwork()
    const { host, node } = await started({
      network,
      intercept: (url) => url.pathname === '/health' ? new Response('ok', { status: 200, headers: { 'x-orivon-node-features': 'add,pin,car,provide,ipns' } }) : undefined
    })
    const cid = await keeps(host)
    for (const publish of [{ op: 'key-create', label: 'site' }, { op: 'keys' }, { op: 'name-publish', label: 'site', cid }] as const) {
      expect(failure(await ask(host, publish)), publish.op).toMatchObject({ failure: 'unavailable', reason: expect.stringContaining('keep keys sealed') })
    }
    expect(sent(node, '/orivon/ipns/')).toHaveLength(0)
    expect(succeeded(await ask(host, { op: 'provide', cid }))).toMatchObject({ op: 'provide' })
  })
})

describe('a node whose key file is locked', () => {
  it('answers unavailable to a key operation with one request each, and no key route ever answers anything else', async () => {
    const { host, node } = await started({ network: createFixtureNetwork(), keysLocked: true })
    const cid = await keeps(host)
    for (const publish of [{ op: 'key-create', label: 'site' }, { op: 'keys' }, { op: 'name-publish', label: 'site', cid }] as const) {
      const before = sent(node, '/orivon/ipns/').length
      const reply = failure(await ask(host, publish))
      expect(reply, publish.op).toMatchObject({ failure: 'unavailable', reason: 'the node cannot open the keys it keeps' })
      expect(sent(node, '/orivon/ipns/'), `${publish.op} is asked once`).toHaveLength(before + 1)
    }
  })

  it('still announces, since a locked key file leaves the roots alone, and says it is locked when asked what it holds', async () => {
    const network = createFixtureNetwork()
    const { host } = await started({ network, keysLocked: true })
    const cid = await keeps(host)
    expect(succeeded(await ask(host, { op: 'provide', cid }))).toMatchObject({ op: 'provide' })
    expect(succeeded(await ask(host, { op: 'publishing' }))).toMatchObject({ op: 'publishing', keys: 'locked' })
  })

  it('treats a 503 that does not say the keys are locked as an ordinary refusal, even when its page is large', async () => {
    const { host } = await started({ network: createFixtureNetwork(), intercept: (url) => url.pathname === '/orivon/ipns/keys' ? new Response('x'.repeat(5_000_000), { status: 503 }) : undefined })
    expect(failure(await ask(host, { op: 'keys' }))).toMatchObject({ failure: 'unavailable', reason: expect.stringContaining('503') })
  })
})

describe('removing a key', () => {
  it('deletes the principal\'s key in its scope: the node lists it no more, and the name stops being its own to publish', async () => {
    const network = createFixtureNetwork()
    const { host, node } = await started({ network })
    const cid = await keeps(host)
    succeeded(await ask(host, { op: 'key-create', label: 'site' }))
    succeeded(await ask(host, { op: 'key-create', label: 'other' }))
    expect(succeeded(await ask(host, { op: 'key-delete', label: 'site' }))).toEqual({ op: 'key-delete', label: 'site' })
    expect(succeeded(await ask(host, { op: 'keys' }))).toMatchObject({ keys: [{ label: 'other' }] })
    expect(failure(await ask(host, { op: 'name-publish', label: 'site', cid }))).toMatchObject({ failure: 'not-found' })
    const [removal] = sent(node, '/orivon/ipns/keys/')
    expect(removal).toMatchObject({ method: 'DELETE', path: '/orivon/ipns/keys/site', keys: keyScopeOf(KEY_SALT, PARTITION) })
  })

  it('is not found for a key the scope does not hold, and cannot reach the key of another principal', async () => {
    const { host } = await started({ network: createFixtureNetwork() })
    succeeded(await ask(host, { op: 'key-create', label: 'site' }))
    expect(failure(await ask(host, { op: 'key-delete', label: 'never-made' }))).toMatchObject({ failure: 'not-found' })
    expect(failure(await ask(host, { op: 'key-delete', label: 'site' }, OTHER))).toMatchObject({ failure: 'not-found' })
    expect(succeeded(await ask(host, { op: 'keys' }))).toMatchObject({ keys: [{ label: 'site' }] })
    expect(succeeded(await ask(host, { op: 'key-delete', label: 'site' }))).toEqual({ op: 'key-delete', label: 'site' })
    expect(failure(await ask(host, { op: 'key-delete', label: 'site' }))).toMatchObject({ failure: 'not-found' })
  })

  it('is refused for a label that is no key label, and for a scope that is no principal\'s, before the node is asked', async () => {
    const { host, node } = await started()
    for (const label of ['', 'a/b', '.', '..', 'has space', 'x'.repeat(65)]) expect(failure(await ask(host, { op: 'key-delete', label })), label).toMatchObject({ failure: 'refused' })
    expect(failure(await ask(host, { op: 'key-delete', label: 'site' }, PARTITION, undefined, 'site:app.example'))).toMatchObject({ failure: 'refused' })
    expect(sent(node, '/orivon/ipns/')).toHaveLength(0)
  })

  it('answers unavailable, with one request, for a node whose key file is locked, one that does not keep its keys sealed and a host with no key scope salt', async () => {
    const locked = await started({ network: createFixtureNetwork(), keysLocked: true })
    expect(failure(await ask(locked.host, { op: 'key-delete', label: 'site' }))).toMatchObject({ failure: 'unavailable', reason: 'the node cannot open the keys it keeps' })
    expect(sent(locked.node, '/orivon/ipns/keys/')).toHaveLength(1)
    const plain = await started({ features: 'add,pin,car,provide' })
    expect(failure(await ask(plain.host, { op: 'key-delete', label: 'site' }))).toMatchObject({ failure: 'unavailable' })
    expect(sent(plain.node, '/orivon/ipns/')).toHaveLength(0)
    const unsalted = await started({ network: createFixtureNetwork(), keyScopeSalt: null })
    expect(failure(await ask(unsalted.host, { op: 'key-delete', label: 'site' }))).toMatchObject({ failure: 'unavailable' })
    expect(sent(unsalted.node, '/orivon/ipns/')).toHaveLength(0)
  })

  it.each([
    ['a body that is not an answer', 'not json'],
    ['another label', JSON.stringify({ label: 'elsewhere', deleted: true })],
    ['not deleted', JSON.stringify({ label: 'site', deleted: false })]
  ])('does not take %s for a removal', async (_what, body) => {
    const { host } = await started({ network: createFixtureNetwork(), intercept: (url) => url.pathname === '/orivon/ipns/keys/site' ? new Response(body, { status: 200 }) : undefined })
    expect(failure(await ask(host, { op: 'key-delete', label: 'site' }))).toMatchObject({ failure: 'unavailable' })
  })
})

describe('what the node says of its publishing', () => {
  const answer = { keys: 'sealed', plainLeft: false, roots: 3, names: 2, republishes: { ok: 5, 'no-peer': 1, failed: 0, skipped: 2 } }
  const saying = (body: unknown, status = 200): { intercept: (url: URL) => Response | undefined } => ({
    intercept: (url) => url.pathname === '/orivon/publishing' ? new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }) : undefined
  })

  it('is read as counts and a fixed word, and nothing of the answer is kept that is not in the shape', async () => {
    const { host } = await started({ ...saying({ ...answer, key: 'k51secret', cid: 'bafy', republishes: { ...answer.republishes, extra: 9 } }) })
    expect(succeeded(await ask(host, { op: 'publishing' }, INTERNAL_PARTITION))).toEqual({ op: 'publishing', ...answer })
  })

  it('counts what the node holds, as the fixture node does: nothing announced, no name, keys in memory; and sends it no scope and no partition', async () => {
    const network = createFixtureNetwork()
    const { host, node } = await started({ network })
    expect(succeeded(await ask(host, { op: 'publishing' }, INTERNAL_PARTITION))).toEqual({ op: 'publishing', keys: 'memory', plainLeft: false, roots: 0, names: 0, republishes: { ok: 0, 'no-peer': 0, failed: 0, skipped: 0 } })
    const cid = await keeps(host)
    await ask(host, { op: 'provide', cid })
    await ask(host, { op: 'key-create', label: 'site' })
    await ask(host, { op: 'name-publish', label: 'site', cid })
    expect(succeeded(await ask(host, { op: 'publishing' }, INTERNAL_PARTITION))).toMatchObject({ roots: 1, names: 1 })
    const asked = sent(node, '/orivon/publishing')
    expect(asked).toHaveLength(2)
    for (const call of asked) {
      expect(call.keys).toBeUndefined()
      expect(call.partition).toBeUndefined()
    }
  })

  it.each([
    ['no keys', { ...answer, keys: undefined }],
    ['an unknown mode', { ...answer, keys: 'plain' }],
    ['a mode that is not text', { ...answer, keys: 1 }],
    ['plainLeft that is not a boolean', { ...answer, plainLeft: 'no' }],
    ['negative roots', { ...answer, roots: -1 }],
    ['fractional names', { ...answer, names: 1.5 }],
    ['roots that are not a safe integer', { ...answer, roots: 2 ** 60 }],
    ['no republishes', { ...answer, republishes: undefined }],
    ['republishes that are a list', { ...answer, republishes: [1, 2, 3, 4] }],
    ['a republish count missing', { ...answer, republishes: { ok: 1, 'no-peer': 0, failed: 0 } }],
    ['a republish count that is text', { ...answer, republishes: { ...answer.republishes, failed: '0' } }],
    ['a list', [answer]],
    ['null', null],
    ['text that is not JSON', 'sealed']
  ] as const)('answers unavailable to an answer with %s', async (_what, body) => {
    const { host } = await started({ ...saying(body) })
    expect(failure(await ask(host, { op: 'publishing' }, INTERNAL_PARTITION))).toMatchObject({ failure: 'unavailable' })
  })

  it('answers unavailable for a node that does not publish, and for an answer that is not a success', async () => {
    const plain = await started({ features: 'add,pin,car' })
    expect(failure(await ask(plain.host, { op: 'publishing' }, INTERNAL_PARTITION))).toMatchObject({ failure: 'unavailable' })
    const broken = await started({ ...saying('', 500) })
    expect(failure(await ask(broken.host, { op: 'publishing' }, INTERNAL_PARTITION))).toMatchObject({ failure: 'unavailable' })
  })

  it('needs no key scope salt: it names no principal\'s keys', async () => {
    const { host } = await started({ keyScopeSalt: null })
    expect(succeeded(await ask(host, { op: 'publishing' }, INTERNAL_PARTITION))).toMatchObject({ op: 'publishing' })
  })
})

describe('what the node says of punching a hole', () => {
  const counts = { relaysKnown: 12, relaysHeld: 2, punched: 3, failed: 1 }
  const sayingProvided = (extra: Record<string, unknown>): { intercept: (url: URL) => Response | undefined } => ({
    intercept: (url) => url.pathname === '/orivon/provided' ? new Response(JSON.stringify({ provided: [], reachable: true, capRoots: 1024, ...extra }), { headers: { 'content-type': 'application/json' } }) : undefined
  })
  const sayingPublishing = (punch: unknown): { intercept: (url: URL) => Response | undefined } => ({
    intercept: (url) => url.pathname === '/orivon/publishing' ? new Response(JSON.stringify({ keys: 'sealed', plainLeft: false, roots: 0, names: 0, republishes: { ok: 0, 'no-peer': 0, failed: 0, skipped: 0 }, ...(punch === undefined ? {} : { punch }) })) : undefined
  })

  it.each(['checking', 'ready', 'symmetric-nat', 'no-public-relay'] as const)('carries the word %s the node gives in the list of announced content, and no other field of that part of the answer', async (word) => {
    const { host } = await started({ ...sayingProvided({ punch: word, address: '/ip4/93.184.216.34/tcp/4001' }) })
    expect(succeeded(await ask(host, { op: 'provided' }))).toEqual({ op: 'provided', provided: [], reachable: true, punch: word })
  })

  it('carries no word for a node that does not punch: off, no field, a fixture node asked to give none', async () => {
    expect(succeeded(await ask((await started({ ...sayingProvided({ punch: 'off' }) })).host, { op: 'provided' }))).toEqual({ op: 'provided', provided: [], reachable: true })
    expect(succeeded(await ask((await started({ ...sayingProvided({}) })).host, { op: 'provided' }))).toEqual({ op: 'provided', provided: [], reachable: true })
    expect(succeeded(await ask((await started()).host, { op: 'provided' }))).toEqual({ op: 'provided', provided: [], reachable: false })
  })

  it('reads a word it does not know, or one that is not text, as checking, which claims nothing', async () => {
    for (const punch of ['punched', 'READY', '', 7, null, ['ready'], { state: 'ready' }]) {
      expect(succeeded(await ask((await started({ ...sayingProvided({ punch }) })).host, { op: 'provided' })), JSON.stringify(punch)).toMatchObject({ punch: 'checking' })
    }
  })

  it('gives the word of the fixture node as it changes, with no restart', async () => {
    const { host, node } = await started({ punch: 'no-public-relay' })
    expect(succeeded(await ask(host, { op: 'provided' }))).toMatchObject({ punch: 'no-public-relay' })
    node.setPunch('ready')
    expect(succeeded(await ask(host, { op: 'provided' }))).toMatchObject({ punch: 'ready' })
    node.setPunch('off')
    expect(succeeded(await ask(host, { op: 'provided' })) as object).not.toHaveProperty('punch')
  })

  it('counts hole punching in the node\'s publishing state: the word and four counts, and nothing else of the block', async () => {
    const { host } = await started({ ...sayingPublishing({ state: 'ready', ...counts, candidate: '/ip4/93.184.216.34/tcp/50000', relays: ['/ip4/1.2.3.4/tcp/1'] }) })
    expect(succeeded(await ask(host, { op: 'publishing' }, INTERNAL_PARTITION))).toEqual({ op: 'publishing', keys: 'sealed', plainLeft: false, roots: 0, names: 0, republishes: { ok: 0, 'no-peer': 0, failed: 0, skipped: 0 }, punch: { state: 'ready', ...counts } })
  })

  it('counts them as the fixture node does, and carries none for a node that does not punch', async () => {
    const punching = await started({ punch: 'checking' })
    punching.node.setPunch('symmetric-nat', counts)
    expect(succeeded(await ask(punching.host, { op: 'publishing' }, INTERNAL_PARTITION))).toMatchObject({ punch: { state: 'symmetric-nat', ...counts } })
    expect(succeeded(await ask((await started()).host, { op: 'publishing' }, INTERNAL_PARTITION)) as object).not.toHaveProperty('punch')
  })

  it.each([
    ['a block that is text', 'ready'],
    ['a block that is a list', [1, 2, 3, 4]],
    ['a count that is negative', { state: 'ready', ...counts, punched: -1 }],
    ['a count that is fractional', { state: 'ready', ...counts, failed: 0.5 }],
    ['a count that is text', { state: 'ready', ...counts, relaysHeld: '2' }],
    ['a count that is missing', { state: 'ready', relaysKnown: 1, relaysHeld: 1, punched: 0 }]
  ])('leaves the block out, and keeps the rest, for %s', async (_what, punch) => {
    const { host } = await started({ ...sayingPublishing(punch) })
    expect(succeeded(await ask(host, { op: 'publishing' }, INTERNAL_PARTITION)) as object).not.toHaveProperty('punch')
    expect(succeeded(await ask(host, { op: 'publishing' }, INTERNAL_PARTITION))).toMatchObject({ op: 'publishing', keys: 'sealed' })
  })

  it('reads a state word it does not know in the block as checking', async () => {
    const { host } = await started({ ...sayingPublishing({ state: 'punched', ...counts }) })
    expect(succeeded(await ask(host, { op: 'publishing' }, INTERNAL_PARTITION))).toMatchObject({ punch: { state: 'checking', ...counts } })
  })
})
