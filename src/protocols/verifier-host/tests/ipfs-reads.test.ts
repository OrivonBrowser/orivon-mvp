// What the code of a principal reads of the IPFS node by itself: one raw block, hashed here against its content id, and who the network says provides a
// content id, asked of the node with no partition at all. The node is the end-to-end suite's fixture over real loopback HTTP.

import { afterEach, describe, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import { identity } from 'multiformats/hashes/identity'
import { sha256 } from 'multiformats/hashes/sha2'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import type { HostConfig, HostReplies } from '../protocol.js'
import { NODE_READS_PER_PARTITION } from '../ipfs-reads.js'
import { partitionStoreKey } from '../partition-key.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'

const SALT = 'ab'.repeat(32)
const PARTITION = 'code:app.example'
const OTHER = 'code:other.example'
const THIRD = 'code:third.example'
const running: RunningHost[] = []
const nodes: Array<{ close: () => Promise<void> }> = []
afterEach(async () => {
  for (const host of running.splice(0)) host.server.close()
  for (const node of nodes.splice(0)) await node.close()
})

type Gateway = Awaited<ReturnType<typeof startFixtureGateway>>
const SITES = { docs: { 'a.txt': 'hello from a block', 'b.txt': 'a second block of the same folder' } }
const PEER_A = '12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
const PEER_B = '12D3KooWRBhwfeP2Y4TCx1SvPqJGdfPpDGPZy1BnrrHKYCbPAYuR'

async function started (options: { features?: string, intercept?: (url: URL) => Response | undefined, withNode?: boolean } = {}): Promise<{ host: RunningHost, node: Gateway }> {
  const node = await startFixtureGateway(SITES, { features: options.features ?? 'providers' })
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
  const config: HostConfig = { port: 0, lightClient: undefined, gateways: ['https://a.gateway'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: [], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, ...(options.withNode !== false && { ipfsNode: { endpoint: node.url, partitionSalt: SALT, lookupService: false } }) }
  const host = await startHost(config, deps)
  running.push(host)
  host.node({ type: 'node', node: 'ipfs-node', state: 'ready' })
  return { host, node }
}

const block = async (host: RunningHost, cid: string, fields: { partition?: string, network?: true } = {}): Promise<HostReplies['ipfs-block']> =>
  await host.answer({ kind: 'ipfs-block', cid, partition: fields.partition ?? PARTITION, ...(fields.network === true && { network: true }) }) as HostReplies['ipfs-block']

const providers = async (host: RunningHost, cid: string, fields: { partition?: string, timeoutMs?: number, max?: number } = {}): Promise<HostReplies['ipfs-providers']> =>
  await host.answer({ kind: 'ipfs-providers', cid, partition: fields.partition ?? PARTITION, timeoutMs: fields.timeoutMs ?? 8_000, max: fields.max ?? 20 }) as HostReplies['ipfs-providers']

function failure (reply: { ok: boolean }): { failure: string, reason: string } {
  if (reply.ok) throw new Error('expected a failure')
  return reply as unknown as { failure: string, reason: string }
}

/** A content id nobody holds: well formed, and hashed from bytes no fixture has. */
const nobodys = async (text = 'nobody has this block'): Promise<string> => CID.createV1(0x55, await sha256.digest(new TextEncoder().encode(text))).toString()

describe('one raw block of a content id', () => {
  it('answers the block the node holds, after hashing it against the content id', async () => {
    const { host, node } = await started()
    const reply = await block(host, node.blockOf('docs', 'a.txt'))
    expect(reply.ok && new TextDecoder().decode(reply.bytes)).toBe('hello from a block')
  })

  it('refuses a block the node sent with a byte changed, as a lie, and hands none of it on', async () => {
    const { host, node } = await started()
    node.tamper('docs', 'a.txt')
    expect(failure(await block(host, node.blockOf('docs', 'a.txt')))).toMatchObject({ failure: 'unverifiable' })
  })

  it('sends the caller\'s partition with the read, and no partition at all for a read of the network alone', async () => {
    const { host, node } = await started()
    const cid = node.blockOf('docs', 'a.txt')
    await block(host, cid)
    await block(host, cid, { network: true })
    const reads = node.calls.filter((call) => call.path === `/ipfs/${cid}`)
    expect(reads.map((call) => call.partition)).toEqual([partitionStoreKey(SALT, PARTITION), undefined])
  })

  it('answers not-found for a block the node cannot find, and limit for one over what a read answers', async () => {
    let oversized = ''
    const { host, node } = await started({ intercept: (url) => url.pathname === `/ipfs/${oversized}` ? new Response(new Uint8Array(3 * 1024 * 1024)) : undefined })
    expect(failure(await block(host, await nobodys()))).toMatchObject({ failure: 'not-found' })
    oversized = node.blockOf('docs', 'a.txt')
    expect(failure(await block(host, oversized))).toMatchObject({ failure: 'limit' })
  })

  it('reads a content id that is its own block with no request at all, and refuses what is not a block it can check', async () => {
    const { host, node } = await started()
    const inline = CID.createV1(0x55, identity.digest(new TextEncoder().encode('tiny'))).toString()
    const reply = await block(host, inline)
    expect(reply.ok && new TextDecoder().decode(reply.bytes)).toBe('tiny')
    const before = node.requests.length
    const cbor = CID.createV1(0x71, await sha256.digest(new Uint8Array([1]))).toString()
    for (const cid of ['not a content id', 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG', cbor]) expect(failure(await block(host, cid)), cid).toMatchObject({ failure: 'refused' })
    expect(failure(await block(host, node.blockOf('docs', 'a.txt'), { partition: 'https://app.example' }))).toMatchObject({ failure: 'refused' })
    expect(node.requests.length).toBe(before)
  })

  it('answers unavailable when the person reads IPFS from public gateways, which a read for code never asks', async () => {
    const { host, node } = await started({ withNode: false })
    expect(failure(await block(host, node.blockOf('docs', 'a.txt')))).toMatchObject({ failure: 'unavailable' })
    expect(node.requests).toEqual([])
  })

  it('holds a site to its share of the node\'s requests, whatever it asks the node for, and leaves the rest to others', async () => {
    const { host, node } = await started()
    const cid = node.blockOf('docs', 'a.txt')
    const release = node.hold('docs', 'a.txt')
    const waiting = Array.from({ length: NODE_READS_PER_PARTITION + 2 }, () => block(host, cid, { network: true }))
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(node.countOf(`/ipfs/${cid}`)).toBe(NODE_READS_PER_PARTITION)
    const other = block(host, cid, { partition: OTHER })
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(node.countOf(`/ipfs/${cid}`)).toBe(NODE_READS_PER_PARTITION + 1)
    release()
    for (const reply of await Promise.all([...waiting, other])) expect(reply.ok).toBe(true)
  })
})

describe('who provides a content id', () => {
  it('lists the peers the node found, how many there are and whether the lookup ran to its end, and sends the node no partition', async () => {
    const { host, node } = await started()
    const cid = node.blockOf('docs', 'a.txt')
    node.setProviders(cid, [PEER_A, PEER_B], { complete: false })
    expect(await providers(host, cid, { timeoutMs: 3_000, max: 5 })).toEqual({ ok: true, providers: { count: 2, complete: false, peers: [PEER_A, PEER_B] } })
    expect(node.requests).toContain(`/orivon/providers/${cid}?timeoutMs=3000&max=5`)
    expect(node.calls.filter((call) => call.path.startsWith('/orivon/providers/')).map((call) => call.partition)).toEqual([undefined])
  })

  it('says how many peers the node found and lists at most the number asked for', async () => {
    const { host, node } = await started()
    const cid = node.blockOf('docs', 'a.txt')
    node.setProviders(cid, [PEER_A, PEER_B])
    expect(await providers(host, cid, { max: 1 })).toEqual({ ok: true, providers: { count: 2, complete: true, peers: [PEER_A] } })
  })

  it('leaves out what is no peer id, so a node cannot hand a page text of its own choosing', async () => {
    const cid = await nobodys('a provided block')
    const { host } = await started({ intercept: (url) => url.pathname.startsWith('/orivon/providers/') ? new Response(JSON.stringify({ providers: [{ peer: PEER_A }, { peer: '<script>' }, { peer: 7 }, { peer: 'x'.repeat(101) }, {}, { peer: PEER_A }], count: 6, complete: true })) : undefined })
    expect(await providers(host, cid)).toEqual({ ok: true, providers: { count: 6, complete: true, peers: [PEER_A] } })
  })

  it('answers unavailable, and sends the node nothing, when it does not advertise providers', async () => {
    const { host, node } = await started({ features: 'add,pin' })
    expect(failure(await providers(host, node.blockOf('docs', 'a.txt')))).toMatchObject({ failure: 'unavailable', reason: expect.stringContaining('look up who provides content') })
    expect(node.requests.some((request) => request.startsWith('/orivon/providers/'))).toBe(false)
  })

  it('answers limit when the node answers 429, and unavailable when it cannot ask the network', async () => {
    const { host, node } = await started()
    const cid = node.blockOf('docs', 'a.txt')
    node.setProvidersBusy(true)
    expect(failure(await providers(host, cid))).toMatchObject({ failure: 'limit' })
    const lonely = await started({ intercept: (url) => url.pathname.startsWith('/orivon/providers/') ? new Response('{"error":"no-dht"}', { status: 503 }) : undefined })
    expect(failure(await providers(lonely.host, cid))).toMatchObject({ failure: 'unavailable' })
  })

  it('runs one lookup for a site and two for the computer, and answers the rest limit without asking the node', async () => {
    const { host, node } = await started()
    const cid = node.blockOf('docs', 'a.txt')
    const release = node.holdProviders()
    const first = providers(host, cid)
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(failure(await providers(host, cid))).toMatchObject({ failure: 'limit', reason: expect.stringContaining('this site') })
    const second = providers(host, cid, { partition: OTHER })
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(failure(await providers(host, cid, { partition: THIRD }))).toMatchObject({ failure: 'limit', reason: expect.stringContaining('this computer') })
    expect(node.countOf(`/orivon/providers/${cid}`)).toBe(2)
    release()
    expect((await first).ok && (await second).ok).toBe(true)
    expect((await providers(host, cid, { partition: THIRD })).ok).toBe(true)
  })

  it('refuses a time or a number of peers outside what was promised, and what is no content id', async () => {
    const { host, node } = await started()
    const cid = node.blockOf('docs', 'a.txt')
    const before = node.requests.length
    for (const fields of [{ timeoutMs: 999 }, { timeoutMs: 30_001 }, { max: 0 }, { max: 65 }, { max: 1.5 }]) expect(failure(await providers(host, cid, fields)), JSON.stringify(fields)).toMatchObject({ failure: 'refused' })
    expect(failure(await providers(host, 'not a content id'))).toMatchObject({ failure: 'refused' })
    expect(failure(await providers(host, cid, { partition: 'https://app.example' }))).toMatchObject({ failure: 'refused' })
    expect(node.requests.length).toBe(before)
  })
})
