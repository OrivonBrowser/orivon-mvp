// What the code of a principal asks the IPFS node to keep: bytes added and read back, a CID pinned and let go, all in the principal's own
// partition. The node is the end-to-end suite's fixture, over real loopback HTTP; a node without the features answers `unavailable`.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { MAX_ADD_BYTES } from '../protocol.js'
import type { CodeReply, FromHost, HostConfig, IpfsPin } from '../protocol.js'
import { partitionStoreKey } from '../partition-key.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'
import { IPFS_NOT_TUNNELLED } from '../tunnel-protocols.js'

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

async function started (options: { features?: string, config?: Partial<HostConfig>, noNode?: boolean, notReady?: boolean, hangOn?: string } = {}): Promise<{ host: RunningHost, node: Gateway, posted: FromHost[], hung: AbortSignal[] }> {
  const node = await startFixtureGateway({ other: 'some other content' }, options.features === undefined ? {} : { features: options.features })
  nodes.push(node)
  const posted: FromHost[] = []
  /** The signals of the requests that hang: a request to a path that starts with `hangOn` never answers, and ends only when its caller gives up. */
  const hung: AbortSignal[] = []
  const deps: HostDeps = {
    fetch: async (url, init) => {
      if (options.hangOn === undefined || !new URL(url).pathname.startsWith(options.hangOn)) return await fetch(url, init)
      const signal = init?.signal ?? new AbortController().signal
      hung.push(signal)
      return await new Promise<Response>((_resolve, reject) => { signal.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true }) })
    },
    resolveHost: async () => ['93.184.216.34'],
    post: (message) => { posted.push(message) },
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') },
    routedFetch: () => async () => { throw new Error('no routed fetch in this test') }
  }
  const base: HostConfig = { port: 0, lightClient: undefined, gateways: ['https://a.gateway'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: [], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, ...(options.noNode === true ? {} : { ipfsNode: { endpoint: node.url, partitionSalt: SALT, lookupService: false } }), ...options.config }
  const host = await startHost(base, deps)
  running.push(host)
  if (options.notReady !== true) host.node({ type: 'node', node: 'ipfs-node', state: 'ready' })
  return { host, node, posted, hung }
}

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
type Added = CodeReply<{ readonly cid: string }>
type Pinned = CodeReply<{ readonly pin: IpfsPin }>
type Listed = CodeReply<{ readonly pins: readonly IpfsPin[] }>
const add = async (host: RunningHost, data: Uint8Array, partition = PARTITION, route?: 'nym'): Promise<Added> =>
  await host.answer({ kind: 'ipfs-add', partition, bytes: data, ...(route !== undefined && { route }) }) as Added
const pin = async (host: RunningHost, cid: string, unpin = false, partition = PARTITION): Promise<Pinned> =>
  await host.answer({ kind: 'ipfs-pin', cid, partition, ...(unpin && { unpin }) }) as Pinned
const pins = async (host: RunningHost, partition = PARTITION): Promise<Listed> => await host.answer({ kind: 'ipfs-pins', partition }) as Listed

function failure (reply: CodeReply<object>): { failure: string, reason: string } {
  if (reply.ok) throw new Error('expected a failure')
  return reply
}

describe('a keep the shell cancels', () => {
  it.each([
    ['an add', '/orivon/add', (host: RunningHost, shell: AbortSignal) => host.answer({ kind: 'ipfs-add', partition: PARTITION, bytes: bytes('a page keeps this') }, shell)],
    ['a pin', '/orivon/pin', async (host: RunningHost, shell: AbortSignal) => await host.answer({ kind: 'ipfs-pin', cid: CID.createV1(0x55, await sha256.digest(bytes('a page pins this'))).toString(), partition: PARTITION }, shell)],
    ['a listing of pins', '/orivon/pins', (host: RunningHost, shell: AbortSignal) => host.answer({ kind: 'ipfs-pins', partition: PARTITION }, shell)]
  ])('ends the request %s made to the node, and ends with a failure', async (_what, path, ask) => {
    const { host, hung } = await started({ features: 'add,pin', hangOn: path })
    const shell = new AbortController()
    const asked = ask(host, shell.signal)
    await vi.waitFor(() => { expect(hung).toHaveLength(1) })
    expect(hung[0]?.aborted).toBe(false)
    shell.abort()
    expect(hung[0]?.aborted).toBe(true)
    expect(failure(await asked as CodeReply<object>)).toMatchObject({ failure: 'unavailable' })
  })

  it('does not reach the node for a keep cancelled before it began', async () => {
    const { host, node } = await started({ features: 'add,pin' })
    const shell = new AbortController()
    shell.abort()
    await expect(host.answer({ kind: 'ipfs-add', partition: PARTITION, bytes: bytes('x') }, shell.signal)).rejects.toThrow()
    expect(node.requests).toEqual([])
  })
})

describe('adding bytes to the node', () => {
  it('answers the CID of the bytes once they were read back through the checked path', async () => {
    const { host, node } = await started({ features: 'add,pin' })
    const added = await add(host, bytes('some bytes a page keeps'))
    expect(added.ok).toBe(true)
    const cid = added.ok ? added.cid : ''
    expect(cid).toMatch(/^bafkrei/)
    // The read-back asked the node for the block, in this principal's partition.
    expect(node.requests.some((request) => request.startsWith(`/ipfs/${cid}`))).toBe(true)
  })

  it('adds content of several blocks, a dag-pb root over raw leaves, and reads it back whole', async () => {
    const { host } = await started({ features: 'add,pin' })
    const data = Uint8Array.from({ length: 600 * 1024 }, (_, index) => (index * 31) & 0xff)
    const added = await add(host, data)
    expect(added.ok).toBe(true)
    const cid = added.ok ? added.cid : ''
    expect(cid).toMatch(/^bafybei/)
    const read = await host.answer({ kind: 'ipfs-get', cid, partition: PARTITION, maxBytes: MAX_ADD_BYTES }) as CodeReply<{ readonly bytes: Uint8Array }>
    expect(read.ok && Buffer.from(read.bytes).equals(Buffer.from(data))).toBe(true)
  })

  it('refuses the CID of a node that names other content than it was given', async () => {
    const { host, node } = await started({ features: 'add,pin' })
    node.lieOnNextAdd(node.roots['other'])
    expect(failure(await add(host, bytes('what the page sent')))).toMatchObject({ failure: 'unverifiable', reason: expect.stringContaining('other bytes') })
  })

  it('refuses nothing to add, and more than a megabyte, without asking the node', async () => {
    const { host, node } = await started({ features: 'add,pin' })
    expect(failure(await add(host, new Uint8Array(0)))).toMatchObject({ failure: 'refused' })
    expect(failure(await add(host, new Uint8Array(MAX_ADD_BYTES + 1)))).toMatchObject({ failure: 'refused' })
    expect(failure(await add(host, bytes('x'), 'https://app.example'))).toMatchObject({ failure: 'refused' })
    expect(node.requests).toEqual([])
  })

  it('says a node without the features cannot, and never sends it the request', async () => {
    const { host, node } = await started()
    expect(failure(await add(host, bytes('x')))).toMatchObject({ failure: 'unavailable', reason: expect.stringContaining('x-orivon-node-features') })
    expect(node.requests.filter((request) => request.startsWith('/orivon/'))).toEqual([])
  })

  it('says there is nothing to add to when the person reads IPFS from public gateways', async () => {
    const { host, node } = await started({ noNode: true, features: 'add,pin' })
    expect(failure(await add(host, bytes('x')))).toMatchObject({ failure: 'unavailable', reason: expect.stringContaining('public gateways') })
    expect(node.requests).toEqual([])
  })

  it('does not use the node for a website in a tunnel\'s profile unless the node would not show it', async () => {
    const { host, node } = await started({ features: 'add,pin' })
    expect(failure(await add(host, bytes('x'), PARTITION, 'nym'))).toMatchObject({ failure: 'unavailable', reason: IPFS_NOT_TUNNELLED })
    expect(node.requests).toEqual([])
  })

  it('says why when the node is off', async () => {
    const { host, node, posted } = await started({ features: 'add,pin', notReady: true })
    const asked = add(host, bytes('x'))
    await vi.waitFor(() => { expect(posted).toContainEqual({ type: 'node-wanted', node: 'ipfs-node' }) })
    host.node({ type: 'node', node: 'ipfs-node', state: 'off', reason: 'a proxy is configured' })
    expect(failure(await asked)).toMatchObject({ failure: 'unavailable', reason: expect.stringContaining('a proxy is configured') })
    expect(node.requests).toEqual([])
  })
})

describe('pinning on the node', () => {
  it('pins a CID the node holds in the principal\'s partition and lists it there only', async () => {
    const { host, node } = await started({ features: 'add,pin' })
    const added = await add(host, bytes('keep me'))
    const cid = added.ok ? added.cid : ''
    const pinned = await pin(host, cid)
    expect(pinned).toMatchObject({ ok: true, pin: { cid, blocks: 1, bytes: 7 } })
    expect(node.pinsOf(partitionStoreKey(SALT, PARTITION))).toEqual([cid])
    expect(await pins(host)).toEqual({ ok: true, pins: [{ cid, blocks: 1, bytes: 7 }] })
    expect(await pins(host, OTHER)).toEqual({ ok: true, pins: [] })
  })

  it('lets go of a pin, and says a CID the node cannot find is not found', async () => {
    const { host, node } = await started({ features: 'add,pin' })
    const added = await add(host, bytes('keep me'))
    const cid = added.ok ? added.cid : ''
    await pin(host, cid)
    expect(await pin(host, cid, true)).toEqual({ ok: true, pin: { cid } })
    expect(node.pinsOf(partitionStoreKey(SALT, PARTITION))).toEqual([])
    const absent = CID.createV1(0x55, await sha256.digest(bytes('nobody has this'))).toString()
    expect(failure(await pin(host, absent))).toMatchObject({ failure: 'not-found' })
  })

  it('refuses a CID that is not base32 CIDv1 and a partition that is a website\'s', async () => {
    const { host, node } = await started({ features: 'add,pin' })
    expect(failure(await pin(host, 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'))).toMatchObject({ failure: 'refused' })
    expect(failure(await pins(host, 'https://app.example'))).toMatchObject({ failure: 'refused' })
    expect(node.requests).toEqual([])
  })

  it('says a node without the pin feature cannot list either', async () => {
    const { host } = await started({ features: 'add' })
    expect(failure(await pins(host))).toMatchObject({ failure: 'unavailable' })
  })
})
