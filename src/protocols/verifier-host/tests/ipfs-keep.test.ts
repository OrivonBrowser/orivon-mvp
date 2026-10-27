// What the code of a principal asks the IPFS node to keep: bytes added and read back, a CID pinned and let go, all in the principal's own
// partition. The node is the end-to-end suite's fixture, over real loopback HTTP; a node without the features answers `unavailable`.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { MAX_ADD_BYTES } from '../protocol.js'
import { PARTITION_HEADER } from '../../ipfs-node/protocol.js'
import type { CodeReply, FromHost, HostConfig, IpfsPin } from '../protocol.js'
import { partitionStoreKey } from '../partition-key.js'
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

/** Answers a request to the node in place of the fixture, or lets it through by answering nothing. */
type Intercept = (url: URL, init: RequestInit | undefined) => Promise<Response | undefined>

async function started (options: { features?: string, config?: Partial<HostConfig>, noNode?: boolean, notReady?: boolean, intercept?: Intercept } = {}): Promise<{ host: RunningHost, node: Gateway, posted: FromHost[] }> {
  const node = await startFixtureGateway({ other: 'some other content' }, options.features === undefined ? {} : { features: options.features })
  nodes.push(node)
  const posted: FromHost[] = []
  const deps: HostDeps = {
    fetch: async (url, init) => await options.intercept?.(new URL(String(url)), init) ?? await fetch(url, init),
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
  return { host, node, posted }
}

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
type Added = CodeReply<{ readonly cid: string }>
type Pinned = CodeReply<{ readonly pin: IpfsPin }>
type Listed = CodeReply<{ readonly pins: readonly IpfsPin[] }>
const add = async (host: RunningHost, data: Uint8Array, partition = PARTITION, route?: 'nym'): Promise<Added> =>
  await host.answer({ kind: 'ipfs-add', partition, bytes: data, ...(route !== undefined && { route }) }) as Added
const pin = async (host: RunningHost, cid: string, unpin = false, partition = PARTITION, deadlineMs?: number): Promise<Pinned> =>
  await host.answer({ kind: 'ipfs-pin', cid, partition, ...(unpin && { unpin }), ...(deadlineMs !== undefined && { deadlineMs }) }) as Pinned
const pins = async (host: RunningHost, partition = PARTITION): Promise<Listed> => await host.answer({ kind: 'ipfs-pins', partition }) as Listed

function failure (reply: CodeReply<object>): { failure: string, reason: string } {
  if (reply.ok) throw new Error('expected a failure')
  return reply
}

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
    expect(refused).toMatchObject({ failure: 'unavailable', reason: expect.stringContaining('the space this computer keeps for sites is full') })
    expect(refused.reason).not.toContain('one site')
  })

  it('says the same of an add, which the node refuses when the pins of all sites and the file would pass the budget', async () => {
    const { host } = await started({ features: 'add,pin', intercept: answering(507, ADD_BUDGET, /^\/orivon\/add$/) })
    expect(failure(await add(host, bytes('some bytes')))).toMatchObject({ failure: 'unavailable', reason: expect.stringContaining('the space this computer keeps for sites is full') })
  })

  it('keeps a 507 whose page says nothing about the budget a limit, as before', async () => {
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
    const slot = oneSlot()
    const { host } = await started({ features: 'add,pin', intercept: slot.intercept })
    const cids = [await added(host, 'one'), await added(host, 'two'), await added(host, 'three')]
    const runs = [pin(host, cids[0] ?? '', false, 'code:a.example')]
    await vi.waitFor(() => { expect(slot.running).toBe(1) })
    runs.push(pin(host, cids[1] ?? '', false, 'code:b.example'))
    await new Promise((resolve) => setTimeout(resolve, 10))
    runs.push(pin(host, cids[2] ?? '', false, 'code:c.example'))
    await new Promise((resolve) => setTimeout(resolve, 10))
    for (let turn = 1; turn <= 3; turn++) {
      await vi.waitFor(() => { expect(slot.reached).toHaveLength(turn) })
      slot.letGo()
    }
    expect((await Promise.all(runs)).every((reply) => reply.ok)).toBe(true)
    expect(slot.reached).toEqual(cids)
    expect(slot.refused).toBe(0)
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
