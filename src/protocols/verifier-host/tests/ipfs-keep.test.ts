// What the code of a principal asks the IPFS node to keep: bytes added and read back, a CID pinned and let go, all in the principal's own
// partition. The node is the end-to-end suite's fixture, over real loopback HTTP; a node without the features answers `unavailable`.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { MAX_ADD_BYTES, MAX_IMPORT_BYTES } from '../protocol.js'
import { PARTITION_HEADER } from '../../ipfs-node/protocol.js'
import type { CodeReply, FromHost, HostConfig, IpfsImport, IpfsPin } from '../protocol.js'
import { partitionStoreKey } from '../partition-key.js'
import { LOCAL_NODE_PARTITION_CONCURRENCY } from '../../ipfs/gatherer.js'
import { carOf, carOfDag } from '../../ipfs/tests/car.test-helpers.js'
import { buildDag } from '../../ipfs/tests/dag.test-helpers.js'
import { DEFAULT_LOAD_ORDER, moveRow, setMode } from '../../resolution/load-order.js'
import { PinTurns } from '../ipfs-keep.js'
import { CANNOT_KEEP_WORDS, NODE_BUSY_WORDS, NODE_DOWN_WORDS, NODE_FAULT_WORDS, NOT_ON_NETWORK_WORDS, NO_NODE_WORDS, SPACE_FULL_WORDS, keepWordsOf, lacksWords } from '../keep-words.js'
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

/** Answers a request to the node in place of the fixture, or lets it through by answering nothing. */
type Intercept = (url: URL, init: RequestInit | undefined) => Promise<Response | undefined>

async function started (options: { features?: string, config?: Partial<HostConfig>, noNode?: boolean, notReady?: boolean, intercept?: Intercept, hangOn?: string } = {}): Promise<{ host: RunningHost, node: Gateway, posted: FromHost[], hung: AbortSignal[] }> {
  const node = await startFixtureGateway({ other: 'some other content' }, options.features === undefined ? {} : { features: options.features })
  nodes.push(node)
  const posted: FromHost[] = []
  /** The signals of the requests that hang: a request to a path that starts with `hangOn` never answers, and ends only when its caller gives up. */
  const hung: AbortSignal[] = []
  const deps: HostDeps = {
    fetch: async (url, init) => {
      const answered = await options.intercept?.(new URL(String(url)), init)
      if (answered !== undefined) return answered
      if (options.hangOn === undefined || !new URL(String(url)).pathname.startsWith(options.hangOn)) return await fetch(url, init)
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
type Imported = CodeReply<{ readonly imported: IpfsImport }>
const add = async (host: RunningHost, data: Uint8Array, partition = PARTITION, route?: 'nym'): Promise<Added> =>
  await host.answer({ kind: 'ipfs-add', partition, bytes: data, ...(route !== undefined && { route }) }) as Added
const pin = async (host: RunningHost, cid: string, unpin = false, partition = PARTITION, deadlineMs?: number, cancelled?: AbortSignal): Promise<Pinned> =>
  await host.answer({ kind: 'ipfs-pin', cid, partition, ...(unpin && { unpin }), ...(deadlineMs !== undefined && { deadlineMs }) }, cancelled) as Pinned
const pins = async (host: RunningHost, partition = PARTITION): Promise<Listed> => await host.answer({ kind: 'ipfs-pins', partition }) as Listed
const importCar = async (host: RunningHost, car: Uint8Array, partition = PARTITION, cancelled?: AbortSignal): Promise<Imported> =>
  await host.answer({ kind: 'ipfs-import', partition, bytes: car }, cancelled) as Imported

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
    expect(failure(await add(host, bytes('x')))).toMatchObject({ failure: 'unavailable', reason: lacksWords('add') })
    expect(node.requests.filter((request) => request.startsWith('/orivon/'))).toEqual([])
  })

  it('tells a node that does not answer its health check from one that lacks a feature, in the words of a node that is down', async () => {
    const { host } = await started({ features: 'add,pin', intercept: async (url) => url.pathname === '/health' ? new Response('starting', { status: 503 }) : undefined })
    const refused = failure(await add(host, bytes('x')))
    expect(refused).toMatchObject({ failure: 'unavailable', reason: expect.stringContaining('503') })
    expect(refused.reason).not.toBe(lacksWords('add'))
    expect(keepWordsOf(refused.reason)).toBe(NODE_DOWN_WORDS)
  })

  it('says there is nothing to add to when the person reads IPFS from public gateways', async () => {
    const { host, node } = await started({ noNode: true, features: 'add,pin' })
    expect(failure(await add(host, bytes('x')))).toMatchObject({ failure: 'unavailable', reason: NO_NODE_WORDS })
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
    const refused = failure(await asked)
    expect(refused).toMatchObject({ failure: 'unavailable', reason: expect.stringContaining('a proxy is configured') })
    expect(keepWordsOf(refused.reason)).toBe(NODE_DOWN_WORDS)
    expect(node.requests).toEqual([])
  })
})

describe('the read-back after an add goes to the node alone', () => {
  /** Answers every request to the public gateway of the test configuration with a 404 of its own, and keeps what was asked, so nothing leaves the test. */
  function watchedGateway (): { intercept: Intercept, readonly asked: string[] } {
    const asked: string[] = []
    return {
      asked,
      intercept: async (url) => {
        if (url.origin !== 'https://a.gateway') return undefined
        asked.push(url.pathname)
        return new Response('not here', { status: 404 })
      }
    }
  }
  const gatewaysAboveNode = moveRow(setMode(DEFAULT_LOAD_ORDER, 'ipfs-gateways', 'on'), 'ipfs-gateways', 1)
  const nodeAsksAboveGateways = setMode(setMode(DEFAULT_LOAD_ORDER, 'ipfs-node', 'ask'), 'ipfs-gateways', 'on')

  it('does not send the CID of what was added to a public gateway, though the person put the gateways above the node', async () => {
    const gateway = watchedGateway()
    const { host } = await started({ features: 'add,pin', intercept: gateway.intercept, config: { loadOrder: gatewaysAboveNode } })
    const added = await add(host, bytes('a note that is nobody else\'s'))
    expect(added.ok).toBe(true)
    expect(gateway.asked).toEqual([])
  })

  it('adds and reads back through the node when its row is set to ask and the gateways are on, which the load order alone would stop at', async () => {
    const gateway = watchedGateway()
    const { host, node } = await started({ features: 'add,pin', intercept: gateway.intercept, config: { loadOrder: nodeAsksAboveGateways } })
    const added = await add(host, bytes('a note kept while the node row asks'))
    expect(added.ok).toBe(true)
    const cid = added.ok ? added.cid : ''
    expect(node.requests.some((request) => request.startsWith(`/ipfs/${cid}`))).toBe(true)
    expect(gateway.asked).toEqual([])
  })

  it('still compares what the node returns with what was sent', async () => {
    const gateway = watchedGateway()
    const { host, node } = await started({ features: 'add,pin', intercept: gateway.intercept, config: { loadOrder: gatewaysAboveNode } })
    node.lieOnNextAdd(node.roots['other'])
    expect(failure(await add(host, bytes('what the page sent')))).toMatchObject({ failure: 'unverifiable', reason: expect.stringContaining('other bytes') })
  })

  it('reads the bytes back in the partition of the principal that added them', async () => {
    const keys = new Set<string>()
    const { host } = await started({
      features: 'add,pin',
      intercept: async (url, init) => {
        if (url.pathname.startsWith('/ipfs/')) keys.add(new Headers(init?.headers).get(PARTITION_HEADER) ?? '')
        return undefined
      }
    })
    expect((await add(host, bytes('kept in its own partition'))).ok).toBe(true)
    expect([...keys]).toEqual([partitionStoreKey(SALT, PARTITION)])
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
    expect(failure(await pin(host, absent))).toMatchObject({ failure: 'not-found', reason: NOT_ON_NETWORK_WORDS })
  })

  it('does not say a pin it was asked to let go of was content it could not fetch', async () => {
    const { host } = await started({ features: 'add,pin', intercept: answering(404, 'no such pin', /^\/orivon\/pin\//) })
    const gone = failure(await pin(host, await added(host), true))
    expect(gone).toMatchObject({ failure: 'not-found' })
    expect(gone.reason).not.toBe(NOT_ON_NETWORK_WORDS)
  })

  it('says a pin the node ended with no block landing, or ran out of time fetching, is content it could not fetch, and any other status is not', async () => {
    const stalled = await started({ features: 'add,pin', intercept: answering(504, '3 blocks fetched, could not fetch block bafkreiabc and 2 more (no provider has this block)', /^\/orivon\/pin\//) })
    expect(failure(await pin(stalled.host, await added(stalled.host)))).toMatchObject({ failure: 'unavailable', reason: NOT_ON_NETWORK_WORDS })
    const nobody = await started({ features: 'add,pin', intercept: answering(404, 'no provider', /^\/orivon\/pin\//) })
    expect(failure(await pin(nobody.host, await added(nobody.host)))).toMatchObject({ failure: 'not-found', reason: NOT_ON_NETWORK_WORDS })
    const timedOut = await started({ features: 'add,pin', intercept: answering(504, 'pinning took longer than 600 s', /^\/orivon\/pin\//) })
    expect(failure(await pin(timedOut.host, await added(timedOut.host)))).toMatchObject({ failure: 'unavailable', reason: NOT_ON_NETWORK_WORDS })
    const busy = await started({ features: 'add,pin', intercept: answering(503, 'busy', /^\/orivon\/pin\//) })
    const refused = failure(await pin(busy.host, await added(busy.host)))
    expect(refused).toMatchObject({ failure: 'unavailable' })
    expect(refused.reason).not.toBe(NOT_ON_NETWORK_WORDS)
  })

  it.each([
    [500, 'the node could not fetch block bafkreiabc: the store failed', NODE_FAULT_WORDS],
    [429, 'another pin is running', NODE_BUSY_WORDS],
    [400, 'bafkreiabc is hashed with multihash code 0xb220, and this node reads and pins blocks hashed with sha2-256 only', CANNOT_KEEP_WORDS]
  ])('tells a pin the node answered %i in the words of that answer, none of them those of content the network lacks, and as words a page may be told', async (status, detail, words) => {
    const { host } = await started({ features: 'add,pin', intercept: answering(status, detail, /^\/orivon\/pin\//) })
    const refused = failure(await pin(host, await added(host)))
    expect(refused).toEqual({ ok: false, failure: 'unavailable', reason: words })
    expect(refused.reason).not.toBe(NOT_ON_NETWORK_WORDS)
    expect(keepWordsOf(refused.reason)).toBe(words)
  })

  it('does not give the words of a pin to a pin the node was asked to let go of', async () => {
    const { host } = await started({ features: 'add,pin', intercept: answering(500, 'the store failed', /^\/orivon\/pin\//) })
    const refused = failure(await pin(host, await added(host), true))
    expect(refused).toMatchObject({ failure: 'unavailable', reason: expect.stringContaining('500') })
    expect(keepWordsOf(refused.reason)).toBeUndefined()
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

/** A node answering a request with the status and page it would send when it is full. */
const answering = (status: number, detail: string, path: RegExp): Intercept => async (url) =>
  path.test(url.pathname) ? new Response(`<!doctype html><html><body><main><h1>Insufficient Storage</h1><p>${detail}</p></main></body></html>`, { status, headers: { 'content-type': 'text/html; charset=utf-8' } }) : undefined

describe('a node that is full', () => {
  const BUDGET = 'pinning would keep 134217729 bytes across all partitions, over the budget of 134217728'
  const CAP = 'pinning would keep 33554433 bytes in this partition, over the cap of 33554432'
  const ADD_BUDGET = 'the file and the pins would take 134217729 bytes of the store, over the budget of 134217728'

  it('tells a site its own pins are over what the node keeps for one site when its cap is what ran out', async () => {
    const { host } = await started({ features: 'add,pin', intercept: answering(507, CAP, /^\/orivon\/pin\//) })
    expect(failure(await pin(host, await added(host)))).toMatchObject({ failure: 'limit', reason: expect.stringContaining('over what it keeps for one site') })
  })

  it('does not tell a site its content is too large when the space the node keeps for every site is what ran out', async () => {
    const { host } = await started({ features: 'add,pin', intercept: answering(507, BUDGET, /^\/orivon\/pin\//) })
    const cid = await added(host)
    const refused = failure(await pin(host, cid))
    expect(refused).toMatchObject({ failure: 'unavailable', reason: SPACE_FULL_WORDS })
    expect(refused.reason).not.toContain('one site')
  })

  it('says the same of an add, which the node refuses when the pins of all sites and the file would pass the budget', async () => {
    const { host } = await started({ features: 'add,pin', intercept: answering(507, ADD_BUDGET, /^\/orivon\/add$/) })
    expect(failure(await add(host, bytes('some bytes')))).toMatchObject({ failure: 'unavailable', reason: expect.stringContaining('the space this computer keeps for sites is full') })
  })

  it('keeps a 507 whose page does not name the shared budget a limit', async () => {
    const { host } = await started({ features: 'add,pin', intercept: answering(507, 'no room', /^\/orivon\/pin\//) })
    expect(failure(await pin(host, await added(host)))).toMatchObject({ failure: 'limit' })
  })
})

/** A node whose one pin slot is the real node's: a pin runs until it is let go or its request is dropped, and another asked meanwhile is answered 429 at once. */
function oneSlot (): { intercept: Intercept, readonly running: number, readonly refused: number, readonly reached: string[], letGo: () => void } {
  let running = 0
  let refused = 0
  const reached: string[] = []
  const waiting: Array<() => void> = []
  return {
    intercept: async (url, init) => {
      if (init?.method !== 'POST' || !url.pathname.startsWith('/orivon/pin/')) return undefined
      if (running > 0) { refused++; return new Response('another pin is running; retry when it ends', { status: 429 }) }
      running++
      reached.push(url.pathname.slice('/orivon/pin/'.length))
      try {
        await new Promise<void>((resolve, reject) => {
          waiting.push(resolve)
          init.signal?.addEventListener('abort', () => { reject(init.signal?.reason as Error) }, { once: true })
        })
      } finally { running-- }
      return undefined
    },
    get running () { return running },
    get refused () { return refused },
    reached,
    letGo: () => { for (const resume of waiting.splice(0)) resume() }
  }
}

/** The CID of some bytes the node holds, so a pin of it succeeds once the node lets it. */
async function added (host: RunningHost, text = 'something to keep'): Promise<string> {
  const reply = await add(host, bytes(text))
  if (!reply.ok) throw new Error(`the add failed: ${reply.reason}`)
  return reply.cid
}

describe('pins take their turns', () => {
  it('holds a second site\'s pin in the host until the first site\'s ends, so the node\'s one pin slot never answers it 429', async () => {
    const slot = oneSlot()
    const { host } = await started({ features: 'add,pin', intercept: slot.intercept })
    const [first, second] = [await added(host, 'first'), await added(host, 'second')]
    const hog = pin(host, first, false, OTHER)
    await vi.waitFor(() => { expect(slot.running).toBe(1) })
    const victim = pin(host, second)
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(slot.refused).toBe(0)
    expect(slot.reached).toEqual([first])
    slot.letGo()
    expect(await hog).toMatchObject({ ok: true, pin: { cid: first } })
    await vi.waitFor(() => { expect(slot.reached).toEqual([first, second]) })
    slot.letGo()
    expect(await victim).toMatchObject({ ok: true, pin: { cid: second } })
    expect(slot.refused).toBe(0)
  })

  it('gives the sites that wait their turns in the order they asked', async () => {
    const turns = new PinTurns()
    const signal = new AbortController().signal
    const ran: string[] = []
    const gates = new Map<string, () => void>()
    const turn = async (partition: string): Promise<Response | undefined> => await turns.run(partition, async () => {
      ran.push(partition)
      await new Promise<void>((resolve) => { gates.set(partition, resolve) })
      return new Response('ok')
    }, signal)
    const runs = ['p0', 'p1', 'p2'].map(turn)
    for (const partition of ['p0', 'p1', 'p2']) {
      await vi.waitFor(() => { expect(ran).toHaveLength(['p0', 'p1', 'p2'].indexOf(partition) + 1) })
      gates.get(partition)?.()
    }
    expect((await Promise.all(runs)).every((reply) => reply?.ok === true)).toBe(true)
    expect(ran).toEqual(['p0', 'p1', 'p2'])
  })

  it('lets a site wait for one pin, and refuses its next while that one is running or waiting', async () => {
    const slot = oneSlot()
    const { host } = await started({ features: 'add,pin', intercept: slot.intercept })
    const [first, second] = [await added(host, 'first'), await added(host, 'second')]
    const running = pin(host, first)
    await vi.waitFor(() => { expect(slot.running).toBe(1) })
    expect(failure(await pin(host, second))).toMatchObject({ failure: 'limit', reason: expect.stringContaining('already has a pin') })
    expect(slot.reached).toEqual([first])
    slot.letGo()
    expect((await running).ok).toBe(true)
    const again = pin(host, second)
    await vi.waitFor(() => { expect(slot.reached).toEqual([first, second]) })
    slot.letGo()
    expect((await again).ok).toBe(true)
  })

  it('stops waiting for a turn when the time the caller was given runs out, and then leaves the queue', async () => {
    const slot = oneSlot()
    const { host } = await started({ features: 'add,pin', intercept: slot.intercept })
    const [first, second] = [await added(host, 'first'), await added(host, 'second')]
    const hog = pin(host, first, false, OTHER)
    await vi.waitFor(() => { expect(slot.running).toBe(1) })
    const began = Date.now()
    expect(failure(await pin(host, second, false, PARTITION, 60))).toMatchObject({ failure: 'unavailable' })
    expect(Date.now() - began).toBeLessThan(2_000)
    expect(slot.reached).toEqual([first])
    slot.letGo()
    expect((await hog).ok).toBe(true)
    // The site that gave up is not queued any more: its next pin is not refused for waiting.
    const retry = pin(host, second)
    await vi.waitFor(() => { expect(slot.reached).toEqual([first, second]) })
    slot.letGo()
    expect((await retry).ok).toBe(true)
  })

  it('takes a pin the shell cancelled out of the queue at once, and its site is not left counted as waiting', async () => {
    const slot = oneSlot()
    const { host } = await started({ features: 'add,pin', intercept: slot.intercept })
    const [first, second] = [await added(host, 'first'), await added(host, 'second')]
    const hog = pin(host, first, false, OTHER)
    await vi.waitFor(() => { expect(slot.running).toBe(1) })
    const shell = new AbortController()
    const waiting = pin(host, second, false, PARTITION, undefined, shell.signal)
    await new Promise((resolve) => setTimeout(resolve, 40))
    shell.abort()
    expect(failure(await waiting)).toMatchObject({ failure: 'unavailable' })
    expect(slot.reached).toEqual([first])
    slot.letGo()
    expect((await hog).ok).toBe(true)
    // It left the queue without ever taking the turn: the next pin of its site is neither refused nor held behind it.
    const retry = pin(host, second)
    await vi.waitFor(() => { expect(slot.reached).toEqual([first, second]) })
    slot.letGo()
    expect((await retry).ok).toBe(true)
    expect(slot.refused).toBe(0)
  })

  it('ends a pin the shell cancelled while it runs, and frees the turn for the next site', async () => {
    const slot = oneSlot()
    const { host } = await started({ features: 'add,pin', intercept: slot.intercept })
    const [first, second] = [await added(host, 'first'), await added(host, 'second')]
    const shell = new AbortController()
    const running = pin(host, first, false, PARTITION, undefined, shell.signal)
    await vi.waitFor(() => { expect(slot.running).toBe(1) })
    const next = pin(host, second, false, OTHER)
    shell.abort()
    expect(failure(await running)).toMatchObject({ failure: 'unavailable' })
    await vi.waitFor(() => { expect(slot.reached).toEqual([first, second]) })
    slot.letGo()
    expect((await next).ok).toBe(true)
    expect(slot.refused).toBe(0)
  })

  it('ends a running pin when the time the caller was given runs out, and frees the turn', async () => {
    const slot = oneSlot()
    const { host } = await started({ features: 'add,pin', intercept: slot.intercept })
    const [first, second] = [await added(host, 'first'), await added(host, 'second')]
    expect(failure(await pin(host, first, false, PARTITION, 60))).toMatchObject({ failure: 'unavailable' })
    await vi.waitFor(() => { expect(slot.running).toBe(0) })
    const next = pin(host, second, false, OTHER)
    await vi.waitFor(() => { expect(slot.reached).toEqual([first, second]) })
    slot.letGo()
    expect((await next).ok).toBe(true)
    expect(slot.refused).toBe(0)
  })

  it('does not make letting go of a pin, or listing pins, wait for a turn', async () => {
    const slot = oneSlot()
    const { host } = await started({ features: 'add,pin', intercept: slot.intercept })
    const first = await added(host, 'first')
    const hog = pin(host, first, false, OTHER)
    await vi.waitFor(() => { expect(slot.running).toBe(1) })
    expect(await pin(host, first, true)).toEqual({ ok: true, pin: { cid: first } })
    expect(await pins(host)).toMatchObject({ ok: true })
    slot.letGo()
    await hog
  })
})

describe('importing a folder as a CAR', () => {
  const folder = async (): Promise<Awaited<ReturnType<typeof buildDag>>> => await buildDag({ 'index.html': '<h1>a folder</h1>', 'docs/a.txt': 'a'.repeat(2000), 'docs/b.txt': 'b' })

  it('has the node keep the folder pinned in the principal\'s partition, and answers the root the CAR names, read back from the node alone', async () => {
    const outside: string[] = []
    const keys: string[] = []
    const { host, node } = await started({
      features: 'add,pin,car',
      intercept: async (url, init) => {
        if (url.origin === 'https://a.gateway') outside.push(url.pathname)
        if (url.pathname === '/orivon/import') keys.push(new Headers(init?.headers).get(PARTITION_HEADER) ?? '')
        return undefined
      }
    })
    const dag = await folder()
    const imported = await importCar(host, carOfDag(dag))
    const bytesOf = [...dag.blocks.values()].reduce((sum, block) => sum + block.length, 0)
    expect(imported).toEqual({ ok: true, imported: { cid: dag.root.toString(), blocks: dag.blocks.size, bytes: bytesOf } })
    expect(keys).toEqual([partitionStoreKey(SALT, PARTITION)])
    expect(node.pinsOf(partitionStoreKey(SALT, PARTITION))).toEqual([dag.root.toString()])
    expect(node.pinsOf(partitionStoreKey(SALT, OTHER))).toEqual([])
    expect(node.requests.some((request) => request.startsWith(`/ipfs/${dag.root.toString()}`))).toBe(true)
    expect(outside).toEqual([])
    // The folder reads back whole, file by file, through the checked path.
    const read = await host.answer({ kind: 'ipfs-get', cid: dag.root.toString(), path: 'docs/a.txt', partition: PARTITION, maxBytes: 4096 }) as CodeReply<{ readonly bytes: Uint8Array }>
    expect(read.ok && Buffer.from(read.bytes).toString()).toBe('a'.repeat(2000))
  })

  it('refuses what is not one CAR within the bound, without asking the node', async () => {
    const { host, node } = await started({ features: 'add,pin,car' })
    const dag = await folder()
    const [one, two] = [dag.root, (await buildDag({ 'other.txt': 'other' })).root]
    expect(failure(await importCar(host, new Uint8Array(0)))).toMatchObject({ failure: 'refused' })
    expect(failure(await importCar(host, new Uint8Array(MAX_IMPORT_BYTES + 1)))).toMatchObject({ failure: 'refused' })
    expect(failure(await importCar(host, bytes('not a CAR at all')))).toMatchObject({ failure: 'refused' })
    expect(failure(await importCar(host, carOf([one, two], [])))).toMatchObject({ failure: 'refused', reason: expect.stringContaining('2 roots') })
    expect(failure(await importCar(host, carOfDag(dag), 'https://app.example'))).toMatchObject({ failure: 'refused' })
    expect(node.requests).toEqual([])
  })

  it('says a node that does not advertise the import cannot, and never sends it the CAR', async () => {
    const { host, node } = await started({ features: 'add,pin' })
    expect(failure(await importCar(host, carOfDag(await folder())))).toMatchObject({ failure: 'unavailable', reason: expect.stringContaining('import a folder') })
    expect(node.requests.filter((request) => request.startsWith('/orivon/'))).toEqual([])
  })

  it('refuses a CAR the node finds is not the whole DAG under its root', async () => {
    const { host, node } = await started({ features: 'add,pin,car' })
    const dag = await folder()
    const rootBlock = dag.blocks.get(dag.root.toString())
    if (rootBlock === undefined) throw new Error('the DAG has no root block')
    expect(failure(await importCar(host, carOf([dag.root], [[dag.root, rootBlock]])))).toMatchObject({ failure: 'refused' })
    expect(node.pinsOf(partitionStoreKey(SALT, PARTITION))).toEqual([])
  })

  it('refuses a root other than the one the CAR names, from a node that answers with a different one', async () => {
    const { host, node } = await started({ features: 'add,pin,car' })
    node.lieOnNextImport(node.roots['other'])
    expect(failure(await importCar(host, carOfDag(await folder())))).toMatchObject({ failure: 'unverifiable', reason: expect.stringContaining('other content') })
  })

  it('tells the site its own import is over what the node keeps for one site, and does not when the shared space is what ran out', async () => {
    const dag = await folder()
    const cap = 'pinning would keep 33554433 bytes in this partition, over the cap of 33554432'
    const budget = 'pinning would keep 134217729 bytes across all partitions, over the budget of 134217728'
    const own = await started({ features: 'add,pin,car', intercept: answering(507, cap, /^\/orivon\/import$/) })
    expect(failure(await importCar(own.host, carOfDag(dag)))).toMatchObject({ failure: 'limit', reason: expect.stringContaining('over what it keeps for one site') })
    const shared = await started({ features: 'add,pin,car', intercept: answering(507, budget, /^\/orivon\/import$/) })
    expect(failure(await importCar(shared.host, carOfDag(dag)))).toMatchObject({ failure: 'unavailable', reason: expect.stringContaining('the space this computer keeps for sites is full') })
  })

  it('gives a site one pin or import at a time, and ends an import the shell cancels', async () => {
    const { host, hung } = await started({ features: 'add,pin,car', hangOn: '/orivon/import' })
    const car = carOfDag(await folder())
    const shell = new AbortController()
    const running = importCar(host, car, PARTITION, shell.signal)
    await vi.waitFor(() => { expect(hung).toHaveLength(1) })
    expect(failure(await importCar(host, car))).toMatchObject({ failure: 'limit', reason: expect.stringContaining('already has a pin or an import') })
    shell.abort()
    expect(hung[0]?.aborted).toBe(true)
    expect(failure(await running)).toMatchObject({ failure: 'unavailable' })
  })
})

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
