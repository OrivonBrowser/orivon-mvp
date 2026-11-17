// A page's read of an IPNS name, through the host, as the first step of keeping the name findable: the record the read proved reaches the IPFS node to be put to the network,
// unless the person switched it off or the node does not keep records somebody else signed. The read itself never waits for it and never fails because of it.

import { createIPNSRecord, marshalIPNSRecord } from 'ipns'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { base36 } from 'multiformats/bases/base36'
import { CID } from 'multiformats/cid'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFixtureNetwork, startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { buildDag } from '../../ipfs/tests/dag.test-helpers.js'
import type { CodeReply, FromHost, HostConfig } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'

const PARTITION = 'code:app.example'
const first = await buildDag({ 'a.txt': 'first' })
const running: RunningHost[] = []
const nodes: Array<{ close: () => Promise<void> }> = []
afterEach(async () => {
  for (const host of running.splice(0)) host.server.close()
  for (const node of nodes.splice(0)) await node.close()
})

type Key = Awaited<ReturnType<typeof generateKeyPair>>
type Gateway = Awaited<ReturnType<typeof startFixtureGateway>>
const nameOf = (key: Key): string => CID.createV1(0x72, key.publicKey.toMultihash()).toString(base36)

const DOH = 'https://doh.test/dns-query'

async function started (options: { features?: string, keepReadNames?: boolean, dnslink?: string } = {}): Promise<{ host: RunningHost, node: Gateway, records: Map<string, Uint8Array>, posted: FromHost[] }> {
  const network = createFixtureNetwork()
  const node = await startFixtureGateway({}, { features: options.features ?? 'ipns,sealed-keys,ipns-put', network })
  nodes.push(node)
  /** What the node reads a name's record from, as the person's own node does: the shared network, which a put of the node's reaches too. */
  const records = network.records as Map<string, Uint8Array>
  const posted: FromHost[] = []
  const deps: HostDeps = {
    fetch: async (url, init) => url.startsWith(DOH) && options.dnslink !== undefined
      ? new Response(JSON.stringify({ Status: 0, Answer: [{ name: '_dnslink.example.com', type: 16, TTL: 60, data: `"dnslink=${options.dnslink}"` }] }), { headers: { 'content-type': 'application/dns-json' } })
      : await fetch(url, init),
    resolveHost: async () => ['93.184.216.34'],
    post: (message) => { posted.push(message) },
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') },
    routedFetch: () => async () => { throw new Error('no routed fetch in this test') }
  }
  const config: HostConfig = {
    port: 0, lightClient: undefined, gateways: ['https://a.gateway'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: options.dnslink === undefined ? [] : [DOH], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {},
    ipfsNode: { endpoint: node.url, partitionSalt: 'ab'.repeat(32), lookupService: false, retryWaitMs: 50, ...(options.keepReadNames !== undefined && { keepReadNames: options.keepReadNames }) }
  }
  const host = await startHost(config, deps)
  running.push(host)
  host.node({ type: 'node', node: 'ipfs-node', state: 'ready' })
  return { host, node, records, posted }
}

const resolve = async (host: RunningHost, name: string): Promise<CodeReply<{ readonly cid: string }>> => await host.answer({ kind: 'ipns-resolve', name, partition: PARTITION }) as CodeReply<{ readonly cid: string }>

const HOUR = 60 * 60 * 1000

async function signed (records: Map<string, Uint8Array>, sequence: bigint, key?: Key, validForMs = HOUR): Promise<{ key: Key, name: string }> {
  const made = key ?? await generateKeyPair('Ed25519')
  const name = nameOf(made)
  records.set(name, marshalIPNSRecord(await createIPNSRecord(made, `/ipfs/${first.root.toString()}`, sequence, validForMs)))
  return { key: made, name }
}

const countsOf = (posted: readonly FromHost[]): number[] => posted.flatMap((message) => message.type === 'names-kept' ? [message.count] : [])

describe('a read of an IPNS name for a principal\'s code', () => {
  it('has the node keep the record it proved, says how many names are kept, and answers the read as it did before', async () => {
    const { host, node, records, posted } = await started()
    const { name } = await signed(records, 4n)
    expect(await resolve(host, name)).toMatchObject({ ok: true, cid: first.root.toString() })
    await vi.waitFor(() => { expect(node.puts).toHaveLength(1) })
    expect(node.puts[0]).toMatchObject({ name, sequence: 4 })
    await vi.waitFor(() => { expect(countsOf(posted)).toEqual([0, 1]) })
  })

  it('says it keeps none when it starts, whatever the host before it said', async () => {
    const { posted } = await started()
    expect(countsOf(posted)).toEqual([0])
  })

  it('keeps a name a second read finds unchanged once, and the newer record of it when the publisher signed one', async () => {
    const { host, node, records } = await started()
    const { key, name } = await signed(records, 1n)
    await resolve(host, name)
    await vi.waitFor(() => { expect(node.puts).toHaveLength(1) })
    await resolve(host, name)
    await signed(records, 2n, key)
    await resolve(host, name)
    await vi.waitFor(() => { expect(node.puts.map((put: { sequence: number }) => put.sequence)).toEqual([1, 2]) })
  })

  it('keeps nothing when the person switched it off, and the read still works', async () => {
    const { host, node, records } = await started({ keepReadNames: false })
    const { name } = await signed(records, 1n)
    expect(await resolve(host, name)).toMatchObject({ ok: true })
    await new Promise((done) => setTimeout(done, 100))
    expect(node.puts).toEqual([])
    expect(node.requests.filter((path: string) => path.startsWith('/orivon/ipns/'))).toEqual([])
  })

  it('lets go of what it kept when told the switch is off, and keeps again when told it is on', async () => {
    const { host, node, records, posted } = await started()
    const { name } = await signed(records, 1n)
    await resolve(host, name)
    await vi.waitFor(() => { expect(node.kept.size).toBe(1) })
    host.ipfsKeepNames(false)
    await vi.waitFor(() => { expect(node.kept.size).toBe(0) })
    await vi.waitFor(() => { expect(countsOf(posted)).toEqual([0, 1, 0]) })
    host.ipfsKeepNames(true)
    await resolve(host, name)
    await vi.waitFor(() => { expect(node.kept.size).toBe(1) })
  })

  it('answers the read although the node cannot keep a record somebody else signed', async () => {
    const { host, node, records, posted } = await started({ features: 'ipns,sealed-keys' })
    const { name } = await signed(records, 1n)
    expect(await resolve(host, name)).toMatchObject({ ok: true })
    await new Promise((done) => setTimeout(done, 100))
    expect(node.puts).toEqual([])
    expect(countsOf(posted)).toEqual([0])
  })

  it('refuses a record whose value is a DNS name, though DNS answers with content, and keeps nothing', async () => {
    const { host, node, records } = await started({ dnslink: `/ipfs/${first.root.toString()}` })
    const key = await generateKeyPair('Ed25519')
    records.set(nameOf(key), marshalIPNSRecord(await createIPNSRecord(key, '/ipns/example.com', 1n, HOUR)))
    expect(await resolve(host, nameOf(key))).toMatchObject({ ok: false, failure: 'unavailable' })
    await new Promise((done) => setTimeout(done, 100))
    expect(node.puts).toEqual([])
  })

  it('reads a record made valid for ninety days after the two days a default record lasts have passed, refuses one made for two days, and keeps only the first', async () => {
    const { host, node, records } = await started()
    const long = await signed(records, 1n, undefined, 90 * 24 * HOUR)
    const short = await signed(records, 1n, undefined, 48 * HOUR)
    // The clock runs on 49 hours ahead, as it does after a computer has been on for two days: a record made for two days has ended and one made for ninety has not.
    const real = Date.now.bind(Date)
    const ahead = vi.spyOn(Date, 'now').mockImplementation(() => real() + 49 * HOUR)
    try {
      expect(await resolve(host, long.name)).toMatchObject({ ok: true, cid: first.root.toString() })
      expect(await resolve(host, short.name)).toMatchObject({ ok: false })
      await vi.waitFor(() => { expect(node.puts).toHaveLength(1) })
      expect(node.puts[0]).toMatchObject({ name: long.name })
    } finally {
      ahead.mockRestore()
    }
  })
})
