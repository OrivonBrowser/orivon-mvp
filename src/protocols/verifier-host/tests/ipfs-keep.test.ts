// What the browser asks the IPFS node to list of a principal's keeps, in the principal's own partition, and what a principal's code reads of
// the node. The node is the end-to-end suite's fixture, over real loopback HTTP; a node without the features answers `unavailable`.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { PARTITION_HEADER } from '../../ipfs-node/protocol.js'
import type { CodeReply, FromHost, HostConfig, IpfsPin } from '../protocol.js'
import { partitionStoreKey } from '../partition-key.js'
import { LOCAL_NODE_PARTITION_CONCURRENCY } from '../../ipfs/gatherer.js'
import { carOf, carOfDag } from '../../ipfs/tests/car.test-helpers.js'
import { buildDag } from '../../ipfs/tests/dag.test-helpers.js'
import { ipfsOrder, ipfsWorld } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import type { Fetch } from '../../gateways/gateways.js'
import { DEFAULT_LOAD_ORDER, moveRow, setMode } from '../../resolution/load-order.js'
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
/** What main answers each ask for the node (`node-wanted`) with: the node's state now, which a spec changes to say another listener took its port. */
interface NodeSays { state: 'ready' | 'failed', reason?: string }
/** The node the spec started last, which `add` puts bytes in. */
let currentNode: Gateway | undefined

/** Answers a request to the node in place of the fixture, or lets it through by answering nothing. */
type Intercept = (url: URL, init: RequestInit | undefined) => Promise<Response | undefined>

async function started (options: { features?: string, config?: Partial<HostConfig>, noNode?: boolean, notReady?: boolean, intercept?: Intercept, hangOn?: string } = {}): Promise<{ host: RunningHost, node: Gateway, posted: FromHost[], hung: AbortSignal[], mainSays: NodeSays }> {
  const node = await startFixtureGateway({ other: 'some other content' }, options.features === undefined ? {} : { features: options.features })
  nodes.push(node)
  const mainSays: NodeSays = { state: 'ready' }
  let hosted: RunningHost | undefined
  currentNode = node
  const posted: FromHost[] = []
  /** The signals of the requests that hang: a request to a path that starts with `hangOn` never answers, and ends only when its caller gives up. */
  const hung: AbortSignal[] = []
  const out: HostDeps['fetch'] = async (url, init) => {
    const answered = await options.intercept?.(new URL(String(url)), init)
    if (answered !== undefined) return answered
    if (options.hangOn === undefined || !new URL(String(url)).pathname.startsWith(options.hangOn)) return await fetch(url, init)
    const signal = init?.signal ?? new AbortController().signal
    hung.push(signal)
    return await new Promise<Response>((_resolve, reject) => { signal.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true }) })
  }
  // What a code read of a CID loads through is the package's reader, which reads the node over this same fetch under the principal's key.
  const reader = ipfsWorld({ fetch: out as Fetch, node: node.url, gateways: ['https://a.gateway'], nameServices: [] }, ipfsOrder())
  const deps: HostDeps = {
    fetch: out,
    post: reader.post((message) => {
      posted.push(message)
      if (message.type === 'node-wanted' && options.notReady !== true) queueMicrotask(() => { hosted?.node({ type: 'node', node: 'ipfs-node', ...mainSays }) })
    }),
    resolveHost: async () => ['93.184.216.34'],
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') },
    routedFetch: () => async () => { throw new Error('no routed fetch in this test') },
    // Main says the reader's word counts, as it does for a reader nobody has rated.
    readerCounts: async () => true
  }
  const base: HostConfig = { port: 0, gateways: ['https://a.gateway'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: [], ipnsSequences: {}, ...(options.noNode === true ? {} : { ...reader.config, protocolPartitionSalt: SALT, ipfsNode: { endpoint: node.url, partitionSalt: SALT } }), ...options.config }
  const host = await startHost(base, deps)
  reader.attach(host)
  running.push(host)
  hosted = host
  if (options.notReady !== true) host.node({ type: 'node', node: 'ipfs-node', state: 'ready' })
  return { host, node, posted, hung, mainSays }
}

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
type Added = { readonly ok: true, readonly cid: string } | { readonly ok: false, readonly reason: string }
type Listed = CodeReply<{ readonly pins: readonly IpfsPin[] }>
/** What a site's node page (`src/packages/ipfs/node/`) does for an add: the bytes go to the node in the site's space, and the node says their CID. The host has no request for it. */
const add = async (_host: RunningHost, data: Uint8Array, partition = PARTITION): Promise<Added> => {
  const node = currentNode
  if (node === undefined) return { ok: false, reason: 'no node is running' }
  const response = await fetch(`${node.url}/orivon/add`, { method: 'POST', headers: { [PARTITION_HEADER]: partitionStoreKey(SALT, partition), 'content-type': 'application/octet-stream' }, body: new Uint8Array(data) })
  if (!response.ok) return { ok: false, reason: `the node answered ${String(response.status)}` }
  return { ok: true, cid: ((await response.json()) as { cid: string }).cid }
}
/** What a site's node page does for a pin: the node fetches the CID it holds and keeps it in the site's space. The host has no request for it. */
const keep = async (cid: string, partition = PARTITION): Promise<void> => {
  const node = currentNode
  if (node === undefined) throw new Error('no node is running')
  const response = await fetch(`${node.url}/orivon/pin/${cid}`, { method: 'POST', headers: { [PARTITION_HEADER]: partitionStoreKey(SALT, partition) } })
  if (!response.ok) throw new Error(`the node answered ${String(response.status)} to a pin`)
}
const pins = async (host: RunningHost, partition = PARTITION): Promise<Listed> => await host.answer({ kind: 'ipfs-pins', partition }) as Listed
function failure (reply: CodeReply<object>): { failure: string, reason: string } {
  if (reply.ok) throw new Error('expected a failure')
  return reply
}

describe('a listing the shell cancels', () => {
  it('ends the request made to the node, and ends with a failure', async () => {
    const { host, hung } = await started({ features: 'add,pin', hangOn: '/orivon/pins' })
    const shell = new AbortController()
    const asked = host.answer({ kind: 'ipfs-pins', partition: PARTITION }, shell.signal)
    await vi.waitFor(() => { expect(hung).toHaveLength(1) })
    expect(hung[0]?.aborted).toBe(false)
    shell.abort()
    expect(hung[0]?.aborted).toBe(true)
    expect(failure(await asked as CodeReply<object>)).toMatchObject({ failure: 'unavailable' })
  })

  it('does not reach the node for a listing cancelled before it began', async () => {
    const { host, node } = await started({ features: 'add,pin' })
    const shell = new AbortController()
    shell.abort()
    await expect(host.answer({ kind: 'ipfs-pins', partition: PARTITION }, shell.signal)).rejects.toThrow()
    expect(node.requests).toEqual([])
  })
})

describe('listing what the node keeps', () => {
  it('lists the CIDs the node keeps in the principal\'s partition there only', async () => {
    const { host } = await started({ features: 'add,pin' })
    const added = await add(host, bytes('keep me'))
    const cid = added.ok ? added.cid : ''
    await keep(cid)
    expect(await pins(host)).toEqual({ ok: true, pins: [{ cid, blocks: 1, bytes: 7 }] })
    expect(await pins(host, OTHER)).toEqual({ ok: true, pins: [] })
  })

  it('asks main for the node again at each list and goes on only on the answer to that ask, so it sends no partition key to a node main has not just said is ready', async () => {
    const { host, posted, mainSays } = await started({ features: 'add,pin' })
    const asks = (): number => posted.filter((message) => message.type === 'node-wanted').length
    expect(asks()).toBe(0)
    expect((await pins(host)).ok).toBe(true)
    expect(asks()).toBe(1)
    expect((await pins(host)).ok).toBe(true)
    expect(asks()).toBe(2)
    mainSays.state = 'failed'
    mainSays.reason = 'port 24451 is held by another program, so the IPFS node cannot take it'
    const refused = failure(await pins(host))
    expect(refused).toMatchObject({ failure: 'unavailable' })
    expect(refused.reason).toContain('held by another program')
  })

  it('does not reach a node main says another listener holds the port of, though it was told ready before and the listener took the port since', async () => {
    const { host, node, mainSays } = await started({ features: 'add,pin' })
    mainSays.state = 'failed'
    mainSays.reason = 'port 24451 is held by another program, so the IPFS node cannot take it'
    expect(failure(await pins(host))).toMatchObject({ failure: 'unavailable' })
    expect(node.requests, 'no request, so no partition key, reached the port').toEqual([])
  })

  it('refuses a partition that is a website\'s, and says a node without the pin feature cannot list', async () => {
    const { host, node } = await started({ features: 'add,pin' })
    expect(failure(await pins(host, 'https://app.example'))).toMatchObject({ failure: 'refused' })
    expect(node.requests).toEqual([])
    const bare = await started({ features: 'add' })
    expect(failure(await pins(bare.host))).toMatchObject({ failure: 'unavailable' })
  })
})

/** The CID of some bytes the node holds. */
async function added (host: RunningHost, text = 'something to keep'): Promise<string> {
  const reply = await add(host, bytes(text))
  if (!reply.ok) throw new Error(`the add failed: ${reply.reason}`)
  return reply.cid
}

describe('reads of the code of one site', () => {
  /** A node that never answers a block of the CIDs added to `dead`, and ends the request only when its caller gives up. */
  const deadNode = (): { dead: Set<string>, hang: Intercept } => {
    const dead = new Set<string>()
    const hang: Intercept = async (url, init) => {
      if (init?.signal === undefined || ![...dead].some((cid) => url.pathname.includes(cid))) return undefined
      return await new Promise<Response>((_resolve, reject) => { init.signal?.addEventListener('abort', () => { reject(init.signal?.reason as Error) }, { once: true }) })
    }
    return { dead, hang }
  }
  const nobodyHas = async (count: number, dead: Set<string>): Promise<string[]> => {
    for (let i = 0; i < count; i++) dead.add(CID.createV1(0x55, await sha256.digest(bytes(`nobody has ${String(i)}`))).toString())
    return [...dead]
  }
  type Read = CodeReply<{ readonly bytes: Uint8Array }>
  const get = async (host: RunningHost, cid: string, partition: string, cancelled?: AbortSignal): Promise<Read> =>
    await host.answer({ kind: 'ipfs-get', cid, partition, maxBytes: 1024 }, cancelled) as Read

  it('leave another site\'s read an answer well inside one mount timeout while the first asks for CIDs nobody has', async () => {
    const { dead, hang } = deadNode()
    const { host } = await started({ features: 'add,pin', intercept: hang })
    const served = await added(host, 'content a victim reads')
    const evil = (await nobodyHas(16, dead)).map(async (cid) => await get(host, cid, 'code:evil.example'))
    await new Promise((resolve) => setTimeout(resolve, 100))
    const began = Date.now()
    const read = await Promise.race([get(host, served, 'code:victim.example'), new Promise<'too slow'>((resolve) => setTimeout(() => { resolve('too slow') }, 5_000))])
    expect(read).toMatchObject({ ok: true })
    expect(Date.now() - began).toBeLessThan(5_000)
    host.server.close()
    void Promise.allSettled(evil)
  }, 20_000)

  it('stop holding a share of the node when the shell cancels them, so the site\'s next read starts at once', async () => {
    const { dead, hang } = deadNode()
    const { host } = await started({ features: 'add,pin', intercept: hang })
    const served = await added(host, 'content the site reads after')
    const shell = new AbortController()
    const evil = (await nobodyHas(16, dead)).map(async (cid) => await get(host, cid, 'code:evil.example', shell.signal))
    await new Promise((resolve) => setTimeout(resolve, 100))
    shell.abort()
    expect(await Promise.all(evil.map(async (read) => await read.catch(() => 'stopped')))).toHaveLength(16)
    const began = Date.now()
    expect(await get(host, served, 'code:evil.example')).toMatchObject({ ok: true })
    expect(Date.now() - began).toBeLessThan(5_000)
  }, 20_000)

  it('answer every read of a site that reads alone, at most a share of the node\'s slots at a time', async () => {
    let open = 0
    let peak = 0
    const watch: Intercept = async (url) => {
      if (!url.pathname.startsWith('/ipfs/')) return undefined
      open++
      peak = Math.max(peak, open)
      await new Promise((resolve) => setTimeout(resolve, 20))
      open--
      return undefined
    }
    const { host } = await started({ features: 'add,pin', intercept: watch })
    const cids: string[] = []
    for (let i = 0; i < 24; i++) cids.push(await added(host, `content ${String(i)}`))
    peak = 0
    const reads = await Promise.all(cids.map(async (cid) => await get(host, cid, 'code:alone.example')))
    expect(reads.every((read) => read.ok)).toBe(true)
    expect(peak).toBe(LOCAL_NODE_PARTITION_CONCURRENCY)
  })
})
