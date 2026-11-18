// What the host asks of the IPFS node to keep the IPNS names pages read findable: the signed record a read proved goes to the node to put to the network again, once
// at first and then at most every twelve hours, is never signed again, and is let go when the switch goes off, when its principal is deleted or when the person's bound
// gives way. The node is the end-to-end suite's fixture over real loopback HTTP, with a shared network standing for the peers a put reaches.

import { createIPNSRecord, marshalIPNSRecord } from 'ipns'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { base36 } from 'multiformats/bases/base36'
import { CID } from 'multiformats/cid'
import { afterEach, describe, expect, it } from 'vitest'
import { createFixtureNetwork, startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import type { KeepDeps } from '../ipfs-keep.js'
import { createNameKeeper } from '../ipns-keeping.js'
import { RecentRecords } from '../kept-names.js'

const HOUR = 60 * 60 * 1000
const ROOT = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'
const APP = 'code:app.example'
const WITH_PUT = 'ipns,sealed-keys,ipns-put'
const nodes: Array<{ close: () => Promise<void> }> = []
afterEach(async () => { for (const node of nodes.splice(0)) await node.close() })

type Gateway = Awaited<ReturnType<typeof startFixtureGateway>>
type Key = Awaited<ReturnType<typeof generateKeyPair>>
const nameOf = (key: Key): string => CID.createV1(0x72, key.publicKey.toMultihash()).toString(base36)

async function startNode (features = WITH_PUT): Promise<{ node: Gateway, network: ReturnType<typeof createFixtureNetwork> }> {
  const network = createFixtureNetwork()
  const node = await startFixtureGateway({}, { features, network })
  nodes.push(node)
  return { node, network }
}

const depsOf = (node: Gateway): KeepDeps => ({
  node: { endpoint: node.url, partitionSalt: 'ab'.repeat(32), lookupService: false },
  link: { ensure: async () => {}, notice: () => {}, touch: () => {}, snapshot: () => ({ active: 0, bytes: 0 }), reading: (fetch: unknown) => fetch, writing: (fetch: unknown) => fetch } as never,
  send: async (url, init) => await fetch(url, init),
  readBack: undefined as never,
  pinTurns: undefined as never,
  routeRefusal: () => undefined
})

/** A signed record of a fresh key, as a read proves it, and the name it is for. */
async function proved (sequence: bigint, validForMs = 48 * HOUR, key?: Key): Promise<{ key: Key, name: string, record: Parameters<RecentRecords['add']>[0] }> {
  const made = key ?? await generateKeyPair('Ed25519')
  const name = nameOf(made)
  const bytes = marshalIPNSRecord(await createIPNSRecord(made, `/ipfs/${ROOT}`, sequence, validForMs))
  return { key: made, name, record: { key: name, sequence, value: `/ipfs/${ROOT}`, bytes, validUntil: Date.now() + validForMs } }
}

function keeperOf (node: Gateway, options: { on?: boolean, now?: () => number, counts?: number[], logs?: string[] } = {}): { keeper: ReturnType<typeof createNameKeeper>, recent: RecentRecords } {
  const recent = new RecentRecords(options.now)
  const keeper = createNameKeeper(depsOf(node), recent, {
    on: options.on ?? true,
    ...(options.now !== undefined && { now: options.now }),
    changed: (count) => { options.counts?.push(count) },
    log: (line) => { options.logs?.push(line) }
  })
  return { keeper, recent }
}

describe('keeping a name a page read', () => {
  it('puts the record exactly as its key signed it to the node, which keeps it and puts it to the network', async () => {
    const { node, network } = await startNode()
    const counts: number[] = []
    const { keeper, recent } = keeperOf(node, { counts })
    const { name, record } = await proved(7n)
    recent.add(record)
    keeper.read(APP, undefined, name, 7n)
    await keeper.settled()
    expect(node.puts).toEqual([{ name, sequence: 7, republishSeconds: 12 * 60 * 60 }])
    expect(network.records.get(name)).toEqual(record.bytes)
    expect(keeper.count()).toBe(1)
    expect(counts).toEqual([1])
  })

  it('puts a name again no sooner than twelve hours after, and a newer record at once', async () => {
    const { node } = await startNode()
    let clock = Date.now()
    const { keeper, recent } = keeperOf(node, { now: () => clock })
    const first = await proved(1n)
    recent.add(first.record)
    for (const wait of [0, 3 * HOUR, 8 * HOUR]) {
      clock += wait
      keeper.read(APP, undefined, first.name, 1n)
      await keeper.settled()
    }
    expect(node.puts).toHaveLength(1)
    clock += HOUR
    keeper.read(APP, undefined, first.name, 1n)
    await keeper.settled()
    expect(node.puts).toHaveLength(2)
    const newer = await proved(2n, 48 * HOUR, first.key)
    recent.add(newer.record)
    keeper.read(APP, undefined, first.name, 2n)
    await keeper.settled()
    expect(node.puts.map((put: { sequence: number }) => put.sequence)).toEqual([1, 1, 2])
  })

  it('never puts a record that has ended, nor one the read did not prove at the sequence it names', async () => {
    const { node } = await startNode()
    let clock = Date.now()
    const { keeper, recent } = keeperOf(node, { now: () => clock })
    const short = await proved(1n, 2 * HOUR)
    recent.add(short.record)
    clock += 3 * HOUR
    keeper.read(APP, undefined, short.name, 1n)
    const other = await proved(4n)
    recent.add(other.record)
    keeper.read(APP, undefined, other.name, 3n)
    await keeper.settled()
    expect(node.puts).toEqual([])
    expect(keeper.count()).toBe(0)
  })

  it('counts a node that already holds a newer record as having kept it, and does not keep it again', async () => {
    const { node } = await startNode()
    const { keeper, recent } = keeperOf(node)
    const newer = await proved(5n)
    const older = await proved(3n, 48 * HOUR, newer.key)
    recent.add(newer.record)
    keeper.read(APP, undefined, newer.name, 5n)
    await keeper.settled()
    recent.add(older.record)
    keeper.read('code:other.example', undefined, older.name, 3n)
    await keeper.settled()
    expect(node.puts).toHaveLength(1)
    expect([...node.kept.keys()]).toEqual([newer.name])
  })

  it('asks a node that does not say it keeps records nothing but what it can do, holds no name, and waits a minute before it asks again', async () => {
    const { node } = await startNode('ipns,sealed-keys')
    let clock = Date.now()
    const { keeper, recent } = keeperOf(node, { now: () => clock })
    const read = await proved(1n)
    recent.add(read.record)
    keeper.read(APP, undefined, read.name, 1n)
    await keeper.settled()
    expect(node.puts).toEqual([])
    expect(keeper.count()).toBe(0)
    const asked = node.requests.length
    keeper.read(APP, undefined, read.name, 1n)
    await keeper.settled()
    expect(node.requests.length).toBe(asked)
    clock += 61_000
    keeper.read(APP, undefined, read.name, 1n)
    await keeper.settled()
    expect(node.requests.length).toBeGreaterThan(asked)
  })

  it('keeps nothing while the switch is off, and lets go of what it kept the moment it goes off', async () => {
    const { node } = await startNode()
    const counts: number[] = []
    const { keeper, recent } = keeperOf(node, { counts })
    const read = await proved(1n)
    recent.add(read.record)
    keeper.read(APP, undefined, read.name, 1n)
    await keeper.settled()
    expect([...node.kept.keys()]).toEqual([read.name])
    keeper.switchTo(false)
    await keeper.settled()
    expect(node.kept.size).toBe(0)
    expect(keeper.count()).toBe(0)
    keeper.read(APP, undefined, read.name, 1n)
    await keeper.settled()
    expect(node.puts).toHaveLength(1)
    keeper.switchTo(true)
    keeper.read(APP, undefined, read.name, 1n)
    await keeper.settled()
    expect(node.puts).toHaveLength(2)
    expect(counts).toEqual([1, 0, 1])
  })

  it('keeps nothing from the start when the person switched it off', async () => {
    const { node } = await startNode()
    const { keeper, recent } = keeperOf(node, { on: false })
    const read = await proved(1n)
    recent.add(read.record)
    keeper.read(APP, undefined, read.name, 1n)
    await keeper.settled()
    expect(node.requests.length).toBe(0)
  })

  it('lets go of what only a deleted site kept, and of the name that gives way to a ninth for one site', async () => {
    const { node } = await startNode()
    const { keeper, recent } = keeperOf(node)
    const reads = await Promise.all(Array.from({ length: 9 }, async () => await proved(1n)))
    for (const read of reads) {
      recent.add(read.record)
      keeper.read(APP, undefined, read.name, 1n)
      await keeper.settled()
    }
    expect(node.kept.size).toBe(8)
    expect(node.kept.has(reads[0]?.name ?? '')).toBe(false)
    const shared = reads[8]
    keeper.read('code:other.example', undefined, shared?.name ?? '', 1n)
    await keeper.settled()
    keeper.forgetPrincipal(APP)
    await keeper.settled()
    expect([...node.kept.keys()]).toEqual([shared?.name])
    expect(keeper.count()).toBe(1)
  })

  it('says nothing of a name in what it logs when the node cannot take it', async () => {
    const { node } = await startNode()
    const logs: string[] = []
    const { keeper, recent } = keeperOf(node, { logs })
    const read = await proved(1n, 48 * HOUR)
    recent.add({ ...read.record, bytes: new Uint8Array([1, 2, 3]) })
    keeper.read(APP, undefined, read.name, 1n)
    await keeper.settled()
    expect(node.puts).toEqual([])
    expect(keeper.count()).toBe(0)
    expect(logs.join('\n')).not.toContain(read.name)
  })
})
