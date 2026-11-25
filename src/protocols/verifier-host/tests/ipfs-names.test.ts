// What the host does when a site hands in a signed IPNS record to put (`name-put`), lists what it keeps, lets one go, and asks where the node can be dialled (`peer-addresses`): the
// record is checked here against the key of its name and never made, the one book of kept names is shared by every site, a put without `every` keeps nothing, and a node that
// restarted is given each record again. The node is the end-to-end suite's fixture over real loopback HTTP, with a shared network standing for the peers a put reaches.

import { createIPNSRecord, marshalIPNSRecord } from 'ipns'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { base36 } from 'multiformats/bases/base36'
import { CID } from 'multiformats/cid'
import { afterEach, describe, expect, it } from 'vitest'
import { FIXTURE_ADDRESSES, FIXTURE_PEER } from '../../../../test/apps/ipfs-gateway/name-routes.mjs'
import { createFixtureNetwork, startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import type { HeldName, IpfsPublishOp, IpfsPublished } from '../keep-protocol.js'
import type { CodeReply, FromHost, HostConfig } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'

const HOUR = 60 * 60 * 1000
const ROOT = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'
const SITE = 'code:site.example'
const OTHER = 'code:other.example'
const WORDS = 'ipns,sealed-keys,ipns-put,ipns-put-once,ipns-put-background,addresses,provide'
const running: RunningHost[] = []
const nodes: Array<{ close: () => Promise<void> }> = []
afterEach(async () => {
  for (const host of running.splice(0)) host.server.close()
  for (const node of nodes.splice(0)) await node.close()
})

type Gateway = Awaited<ReturnType<typeof startFixtureGateway>>
type Network = ReturnType<typeof createFixtureNetwork>
type Key = Awaited<ReturnType<typeof generateKeyPair>>
type Reply = CodeReply<{ readonly published: IpfsPublished }>
const nameOf = (key: Key): string => CID.createV1(0x72, key.publicKey.toMultihash()).toString(base36)

/** A record `key` signed, and the name it is for. */
async function signed (sequence: number, key?: Key, validForMs = 48 * HOUR): Promise<{ key: Key, name: string, record: Uint8Array }> {
  const made = key ?? await generateKeyPair('Ed25519')
  return { key: made, name: nameOf(made), record: marshalIPNSRecord(await createIPNSRecord(made, `/ipfs/${ROOT}`, BigInt(sequence), validForMs)) }
}

interface Started { readonly host: RunningHost, readonly node: Gateway, readonly network: Network, readonly posted: FromHost[] }

async function started (options: { features?: string, held?: readonly HeldName[], on?: boolean, node?: Gateway, network?: Network } = {}): Promise<Started> {
  const network = options.network ?? createFixtureNetwork()
  const node = options.node ?? await startFixtureGateway({}, { features: options.features ?? WORDS, network, reachable: true })
  if (options.node === undefined) nodes.push(node)
  const posted: FromHost[] = []
  const deps: HostDeps = {
    fetch: async (url, init) => await fetch(url, init),
    resolveHost: async () => ['93.184.216.34'],
    post: (message) => { posted.push(message) },
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') },
    routedFetch: () => async () => { throw new Error('no routed fetch in this test') }
  }
  const config: HostConfig = { port: 0, lightClient: undefined, gateways: ['https://a.gateway'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: [], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, ipfsNode: { endpoint: node.url, partitionSalt: 'ab'.repeat(32), keyScopeSalt: 'cd'.repeat(32), lookupService: false, siteNames: { on: options.on ?? true, held: options.held ?? [] } } }
  const host = await startHost(config, deps)
  running.push(host)
  host.node({ type: 'node', node: 'ipfs-node', state: 'ready' })
  return { host, node, network, posted }
}

/** What `site` asks of the host: its partition changes when cached data is cleared, its key scope does not. */
const ask = async (host: RunningHost, publish: IpfsPublishOp, site = SITE, partition = site): Promise<Reply> =>
  await host.answer({ kind: 'ipfs-publish', partition, keys: site, publish }) as Reply

function put (reply: Reply): Extract<IpfsPublished, { readonly op: 'name-put' }> {
  if (!reply.ok) throw new Error(`expected an answer, got ${reply.failure}: ${reply.reason}`)
  if (reply.published.op !== 'name-put') throw new Error('expected the answer to a put')
  return reply.published
}

/** The answer to a put that was taken: the verdict `ok` and what it carries. */
function taken (reply: Reply): Extract<IpfsPublished, { readonly op: 'name-put', readonly verdict: 'ok' }> {
  const answer = put(reply)
  if (answer.verdict !== 'ok') throw new Error('expected the put to be taken')
  return answer
}

function failure (reply: Reply): { failure: string, reason: string } {
  if (reply.ok) throw new Error('expected a failure')
  return reply
}

const keptOf = async (host: RunningHost, site = SITE): Promise<string[]> => {
  const reply = await ask(host, { op: 'name-kept' }, site)
  if (!reply.ok || reply.published.op !== 'name-kept') throw new Error('expected the list')
  return reply.published.kept.map((entry) => entry.name)
}

const heldOf = (posted: FromHost[]): readonly HeldName[] => {
  const said = posted.filter((message): message is Extract<FromHost, { type: 'names-held' }> => message.type === 'names-held')
  return said.at(-1)?.held ?? []
}

async function until (check: () => boolean): Promise<void> {
  const end = Date.now() + 5000
  while (!check()) {
    if (Date.now() > end) throw new Error('what the test waits for did not happen')
    await new Promise((resolve) => { setTimeout(resolve, 20) })
  }
}

describe('putting a record a site signed', () => {
  it('puts it once and keeps nothing when no period is asked, and says what the node did', async () => {
    const { host, node, network } = await started()
    const { name, record } = await signed(4)
    const answer = taken(await ask(host, { op: 'name-put', name, record }))
    expect(answer).toMatchObject({ verdict: 'ok', sequence: 4, checked: 'network', put: 'done', peers: 1 })
    expect(answer.validUntil).toBeGreaterThan(Date.now() + 47 * HOUR)
    expect(node.puts).toEqual([{ name, sequence: 4, republishSeconds: 0, background: true }])
    expect(node.kept.size).toBe(0)
    expect(network.records.get(name)).toEqual(record)
    expect(await keptOf(host)).toEqual([])
  })

  it('keeps a record put with a period: the node holds it, the site lists it, and the profile is told what to save', async () => {
    const { host, node, posted } = await started()
    const { name, record } = await signed(7)
    expect(put(await ask(host, { op: 'name-put', name, record, every: 3600 }))).toMatchObject({ verdict: 'ok', sequence: 7, put: 'done' })
    expect(node.puts).toEqual([{ name, sequence: 7, republishSeconds: 3600, background: true }])
    expect([...node.kept.keys()]).toEqual([name])
    const listed = await ask(host, { op: 'name-kept' })
    expect(listed.ok && listed.published.op === 'name-kept' ? listed.published.kept : undefined).toMatchObject([{ name, value: `/ipfs/${ROOT}`, sequence: 7, every: 3600, peers: 1 }])
    expect(heldOf(posted)).toEqual([{ site: SITE, name, record: Buffer.from(record).toString('base64'), every: 3600 }])
  })

  it('answers pending while the first put still runs, and lists when a peer took it once it did', async () => {
    const { host, node } = await started()
    node.setPending(true)
    const { name, record } = await signed(2)
    const answer = taken(await ask(host, { op: 'name-put', name, record, every: 7200 }))
    expect(answer).toMatchObject({ verdict: 'ok', put: 'pending' })
    expect(answer.peers).toBeUndefined()
    const before = await ask(host, { op: 'name-kept' })
    expect(before.ok && before.published.op === 'name-kept' ? before.published.kept[0]?.published : 'missing').toBeUndefined()
    node.finishPuts()
    const after = await ask(host, { op: 'name-kept' })
    expect(after.ok && after.published.op === 'name-kept' ? after.published.kept[0]?.published : undefined).toBeGreaterThan(0)
  })

  it('refuses what is no record its key signed, before the node is asked anything', async () => {
    const { host, node } = await started()
    const mine = await signed(1)
    const other = await signed(1)
    const ended = await signed(1, undefined, 1)
    await new Promise((resolve) => { setTimeout(resolve, 30) })
    const refused = [
      { name: mine.name, record: other.record },
      { name: mine.name, record: new Uint8Array([1, 2, 3]) },
      { name: mine.name, record: new Uint8Array(0) },
      { name: ended.name, record: ended.record },
      { name: 'example.com', record: mine.record },
      { name: mine.name.toUpperCase(), record: mine.record },
      { name: mine.name, record: mine.record, every: 60 },
      { name: mine.name, record: mine.record, every: 3600.5 }
    ]
    for (const attempt of refused) expect(failure(await ask(host, { op: 'name-put', ...attempt })).failure, JSON.stringify(attempt.name)).toBe('refused')
    expect(node.countOf('/orivon/ipns/put', 'POST')).toBe(0)
    expect(node.puts).toEqual([])
  })

  it('answers stale with the highest sequence when its own book holds a newer record, and puts nothing', async () => {
    const { host, node } = await started()
    const first = await signed(5)
    put(await ask(host, { op: 'name-put', name: first.name, record: first.record, every: 3600 }))
    const older = await signed(3, first.key)
    expect(put(await ask(host, { op: 'name-put', name: first.name, record: older.record }))).toEqual({ op: 'name-put', verdict: 'stale', highest: 5 })
    expect(node.puts).toHaveLength(1)
  })

  it('answers stale with the node\'s highest when the network holds a newer record than the one handed in', async () => {
    const { host, node, network } = await started()
    const newer = await signed(9)
    network.records.set(newer.name, newer.record)
    const older = await signed(5, newer.key)
    expect(put(await ask(host, { op: 'name-put', name: older.name, record: older.record, every: 3600 }))).toEqual({ op: 'name-put', verdict: 'stale', highest: 9 })
    expect(node.kept.size).toBe(0)
    expect(await keptOf(host)).toEqual([])
  })

  it('puts again the very record the network holds, which a page that read it does to keep it findable, and keeps it', async () => {
    const { host, node, network } = await started()
    const { name, record } = await signed(6)
    network.records.set(name, record)
    expect(put(await ask(host, { op: 'name-put', name, record, every: 3600 }))).toMatchObject({ verdict: 'ok', sequence: 6, checked: 'network', put: 'done' })
    expect(node.puts).toEqual([{ name, sequence: 6, republishSeconds: 3600, background: true }])
    expect([...node.kept.keys()]).toEqual([name])
    const again = put(await ask(host, { op: 'name-put', name, record }))
    expect(again).toMatchObject({ verdict: 'ok', sequence: 6 })
  })

  it('keeps a site to 32 names, and another site is not held back by it', async () => {
    const { host } = await started()
    for (let index = 0; index < 32; index += 1) {
      const { name, record } = await signed(1)
      expect(put(await ask(host, { op: 'name-put', name, record, every: 3600 })).verdict).toBe('ok')
    }
    const over = await signed(1)
    expect(failure(await ask(host, { op: 'name-put', name: over.name, record: over.record, every: 3600 })).failure).toBe('limit')
    expect((await keptOf(host))).toHaveLength(32)
    expect(put(await ask(host, { op: 'name-put', name: over.name, record: over.record, every: 3600 }, OTHER)).verdict).toBe('ok')
    // A put that keeps nothing is not counted against the cap.
    expect(put(await ask(host, { op: 'name-put', name: over.name, record: over.record })).verdict).toBe('ok')
  })

  it('refreshes the record the node keeps when a record with a higher sequence is put once for a name that is kept', async () => {
    const { host, node } = await started()
    const first = await signed(1)
    put(await ask(host, { op: 'name-put', name: first.name, record: first.record, every: 5400 }))
    const next = await signed(2, first.key)
    put(await ask(host, { op: 'name-put', name: first.name, record: next.record }))
    expect(node.kept.get(first.name)?.sequence).toBe(2)
    expect(node.kept.get(first.name)?.republishSeconds).toBe(5400)
    const listed = await ask(host, { op: 'name-kept' })
    expect(listed.ok && listed.published.op === 'name-kept' ? listed.published.kept.map((entry) => entry.sequence) : undefined).toEqual([2])
  })

  it('asks nothing of a node that lacks the words for a put kept in the background, and says unavailable', async () => {
    for (const features of ['ipns,sealed-keys,ipns-put', 'ipns,sealed-keys,ipns-put,ipns-put-once', 'ipns,sealed-keys']) {
      const { host, node } = await started({ features })
      const { name, record } = await signed(1)
      expect(failure(await ask(host, { op: 'name-put', name, record, every: 3600 })).failure, features).toBe('unavailable')
      expect(node.countOf('/orivon/ipns/put', 'POST'), features).toBe(0)
    }
  })
})

describe('letting go of a name', () => {
  it('lets go of a site\'s own keep only, and the node drops the record once nobody keeps it', async () => {
    const { host, node } = await started()
    const { name, record } = await signed(1)
    put(await ask(host, { op: 'name-put', name, record, every: 3600 }))
    put(await ask(host, { op: 'name-put', name, record, every: 7200 }, OTHER))
    expect(node.kept.size).toBe(1)
    const unkeep = async (site: string): Promise<unknown> => {
      const reply = await ask(host, { op: 'name-unkeep', name }, site)
      return reply.ok && reply.published.op === 'name-unkeep' ? reply.published.kept : reply
    }
    expect(await unkeep(SITE)).toBe(true)
    expect(await unkeep(SITE)).toBe(false)
    expect(await keptOf(host, OTHER)).toEqual([name])
    expect(node.kept.size).toBe(1)
    expect(await unkeep(OTHER)).toBe(true)
    await until(() => node.kept.size === 0)
  })

  it('answers false for a name the site never kept, and refuses one that is no key', async () => {
    const { host } = await started()
    const { name, record } = await signed(1)
    put(await ask(host, { op: 'name-put', name, record, every: 3600 }, OTHER))
    const unkeep = async (text: string): Promise<Reply> => await ask(host, { op: 'name-unkeep', name: text })
    const mine = await unkeep(name)
    expect(mine.ok && mine.published.op === 'name-unkeep' ? mine.published.kept : 'refused').toBe(false)
    expect(failure(await unkeep('example.com')).failure).toBe('refused')
    expect(await keptOf(host, OTHER)).toEqual([name])
  })

  it('lets go of every name a deleted site keeps and leaves the names others keep', async () => {
    const { host, node } = await started()
    const shared = await signed(1)
    const alone = await signed(1)
    put(await ask(host, { op: 'name-put', name: shared.name, record: shared.record, every: 3600 }))
    put(await ask(host, { op: 'name-put', name: alone.name, record: alone.record, every: 3600 }))
    put(await ask(host, { op: 'name-put', name: shared.name, record: shared.record, every: 3600 }, OTHER))
    const forgot = await ask(host, { op: 'name-forget' })
    expect(forgot.ok ? forgot.published : forgot).toEqual({ op: 'name-forget', count: 2 })
    await until(() => !node.kept.has(alone.name))
    expect([...node.kept.keys()]).toEqual([shared.name])
    expect(await keptOf(host)).toEqual([])
  })

  it('keeps the names a site keeps through a clear of cached data, which changes its partition and not its key scope', async () => {
    const { host } = await started()
    const { name, record } = await signed(1)
    put(await ask(host, { op: 'name-put', name, record, every: 3600 }))
    const cleared = await ask(host, { op: 'name-kept' }, SITE, 'code:site.example#1')
    expect(cleared.ok && cleared.published.op === 'name-kept' ? cleared.published.kept.map((entry) => entry.name) : undefined).toEqual([name])
  })
})

describe('a node that starts again', () => {
  it('is given each name kept put again once it is ready, and none while announcing is switched off', async () => {
    const { host, node } = await started()
    const { name, record } = await signed(3)
    put(await ask(host, { op: 'name-put', name, record, every: 3600 }))
    node.forgetNames()
    expect(node.kept.size).toBe(0)
    host.node({ type: 'node', node: 'ipfs-node', state: 'starting' })
    host.node({ type: 'node', node: 'ipfs-node', state: 'ready' })
    await until(() => node.kept.has(name))
    expect(node.kept.get(name)?.sequence).toBe(3)

    host.ipfsSiteNames(false)
    node.forgetNames()
    host.node({ type: 'node', node: 'ipfs-node', state: 'starting' })
    host.node({ type: 'node', node: 'ipfs-node', state: 'ready' })
    await new Promise((resolve) => { setTimeout(resolve, 200) })
    expect(node.kept.size).toBe(0)
    expect(await keptOf(host)).toEqual([name])
  })

  it('finds the names an earlier run saved in the profile, and puts them when the node is ready', async () => {
    const first = await started()
    const { name, record } = await signed(6)
    put(await ask(first.host, { op: 'name-put', name, record, every: 3600 }))
    const held = heldOf(first.posted)
    expect(held).toHaveLength(1)
    const second = await started({ held })
    await until(() => second.node.kept.has(name))
    expect(await keptOf(second.host)).toEqual([name])
    // A record that ended while Orivon was off is not put.
    const gone = await signed(1, undefined, 1)
    await new Promise((resolve) => { setTimeout(resolve, 30) })
    const third = await started({ held: [{ site: SITE, name: gone.name, record: Buffer.from(gone.record).toString('base64'), every: 3600 }] })
    await new Promise((resolve) => { setTimeout(resolve, 200) })
    expect(third.node.kept.size).toBe(0)
    expect(await keptOf(third.host)).toEqual([])
  })
})

describe('where the node can be dialled', () => {
  it('lists the public and relay addresses, each ending in the peer id, and none of loopback, a private network or a name', async () => {
    const { host } = await started()
    const reply = await ask(host, { op: 'peer-addresses' })
    expect(reply.ok ? reply.published : reply).toEqual({ op: 'peer-addresses', peer: FIXTURE_PEER, addresses: [FIXTURE_ADDRESSES[0], FIXTURE_ADDRESSES[1]] })
  })

  it('lists at most sixteen addresses', async () => {
    const { host, node } = await started()
    node.setAddresses(Array.from({ length: 40 }, (_, index) => `/ip4/93.184.216.${String(index + 1)}/tcp/4821/p2p/${FIXTURE_PEER}`))
    const reply = await ask(host, { op: 'peer-addresses' })
    expect(reply.ok && reply.published.op === 'peer-addresses' ? reply.published.addresses : []).toHaveLength(16)
  })

  it('is unavailable on a node that lacks the word for it', async () => {
    const { host, node } = await started({ features: 'ipns,sealed-keys,ipns-put,ipns-put-once,ipns-put-background,provide' })
    expect(failure(await ask(host, { op: 'peer-addresses' })).failure).toBe('unavailable')
    expect(node.countOf('/orivon/addresses', 'GET')).toBe(0)
  })
})
