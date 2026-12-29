// What the code of a site asks the node's page to keep: bytes added and read back, a CID pinned and let go, a folder imported, all in the space the browser stamped for the site, against the end-to-end
// suite's fixture node over real loopback HTTP. A node without the features answers `unavailable` and is sent nothing. The claims are the ones the host held before the page answered these calls.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { startFixtureGateway } from '../../../../../test/apps/ipfs-gateway/gateway.mjs'
import { PARTITION_HEADER } from '../protocol.js'
import { carOfDag } from '../../library/tests/car.test-helpers.js'
import { buildDag } from '../../library/tests/dag.test-helpers.js'
import { MAX_ADD_BYTES, MAX_PINS } from '../../integration/keep-protocol.js'
import { CANNOT_KEEP_WORDS, NODE_BUSY_WORDS, NODE_DOWN_WORDS, NODE_FAULT_WORDS, NOT_ON_NETWORK_WORDS, PORT_TAKEN_WORDS, SPACE_FULL_WORDS, keepWordsOf, lacksWords } from '../../integration/keep-words.js'
import type { CodeReply } from '../../../../protocols/verifier-host/protocol.js'
import { LIST_FULL_WORDS, PinTurns, createKeeps, unsentOf } from '../keep.js'
import type { Keeps, Send } from '../keep.js'
import { createNodeReader } from '../node-reader.js'
import { createForget } from '../forget.js'
import { createKeptSpaces } from '../kept-spaces.js'
import { memoryList } from './memory-list.test-helpers.js'

const SPACE = 'a'.repeat(43)
const OTHER = 'b'.repeat(43)
const FAST = { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 20_000 }
const nodes: Array<{ close: () => Promise<void> }> = []
afterEach(async () => { for (const node of nodes.splice(0)) await node.close() })

type Intercept = (url: URL, init: RequestInit) => Promise<Response | undefined>
type Node = Awaited<ReturnType<typeof startFixtureGateway>>

async function started (options: { features?: string, intercept?: Intercept, outside?: string[], hangOn?: string, kept?: (space: string) => Promise<boolean>, storeless?: () => boolean, portTaken?: () => boolean } = {}): Promise<{ keeps: Keeps, node: Node, hung: AbortSignal[] }> {
  const node = await startFixtureGateway({ other: 'some other content' }, options.features === undefined ? {} : { features: options.features })
  nodes.push(node)
  const hung: AbortSignal[] = []
  const send: Send = async (url, init) => {
    const parsed = new URL(url)
    if (parsed.origin !== new URL(node.url).origin) options.outside?.push(url)
    const answered = await options.intercept?.(parsed, init)
    if (answered !== undefined) return answered
    if (options.hangOn !== undefined && parsed.pathname.startsWith(options.hangOn)) {
      const signal = init.signal ?? new AbortController().signal
      hung.push(signal)
      return await new Promise<Response>((_resolve, reject) => { signal.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true }) })
    }
    return await fetch(url, init)
  }
  const readBack = createNodeReader(async (url, init) => await send(url, { headers: init.headers, signal: init.signal }), node.url, FAST)
  return { keeps: createKeeps({ endpoint: node.url, send, readBack, ...(options.kept === undefined ? {} : { kept: options.kept }), ...(options.storeless === undefined ? {} : { storeless: options.storeless }), ...(options.portTaken === undefined ? {} : { portTaken: options.portTaken }) }), node, hung }
}

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const failure = (reply: CodeReply<object>): { failure: string, reason: string } => {
  if (reply.ok) throw new Error('expected a failure')
  return reply
}
const answering = (status: number, page: string, path: RegExp): Intercept => async (url) => path.test(url.pathname) ? new Response(page, { status }) : undefined
async function added (keeps: Keeps, text = 'some bytes a page keeps', space = SPACE): Promise<string> {
  const reply = await keeps.add(space, bytes(text))
  if (!reply.ok) throw new Error(reply.reason)
  return reply.cid
}

describe('a node that runs with no store', () => {
  it('is asked to keep nothing and to let go of nothing, as a fault of this computer, until it has one again', async () => {
    const KEPT = 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy'
    let storeless = true
    const { keeps, node } = await started({ features: 'add,pin', storeless: () => storeless })
    const refusals = [await keeps.add(SPACE, bytes('kept by nobody')), await keeps.pin(SPACE, KEPT, false), await keeps.pin(SPACE, KEPT, true), await keeps.pins(SPACE)]
    for (const reply of refusals) expect(failure(reply)).toMatchObject({ failure: 'unavailable', reason: NODE_FAULT_WORDS, unsent: true })
    expect(node.requests.filter((request) => request.includes('/orivon/'))).toEqual([])
    storeless = false
    expect(await added(keeps)).toMatch(/^bafkrei/)
  })
})

describe('adding bytes to the node', () => {
  it('answers the CID of the bytes once they were read back through the checked path, in the space it was given', async () => {
    const keys: string[] = []
    const { keeps, node } = await started({ features: 'add,pin', intercept: async (_url, init) => { keys.push(new Headers(init.headers).get(PARTITION_HEADER) ?? ''); return undefined } })
    const cid = await added(keeps)
    expect(cid).toMatch(/^bafkrei/)
    expect(node.requests.some((request) => request.startsWith(`/ipfs/${cid}`))).toBe(true)
    expect(keys.filter((key) => key !== '')).not.toHaveLength(0)
    expect(new Set(keys.filter((key) => key !== ''))).toEqual(new Set([SPACE]))
  })

  it('refuses the CID of a node that names other content than it was given', async () => {
    const { keeps, node } = await started({ features: 'add,pin' })
    node.lieOnNextAdd(node.roots['other'])
    expect(failure(await keeps.add(SPACE, bytes('what the page sent')))).toMatchObject({ failure: 'unverifiable', reason: expect.stringContaining('other bytes') })
  })

  it('refuses nothing to add, more than a megabyte and a space that is no stamp, without asking the node', async () => {
    const { keeps, node } = await started({ features: 'add,pin' })
    expect(failure(await keeps.add(SPACE, new Uint8Array(0)))).toMatchObject({ failure: 'refused' })
    expect(failure(await keeps.add(SPACE, new Uint8Array(MAX_ADD_BYTES + 1)))).toMatchObject({ failure: 'refused' })
    expect(failure(await keeps.add('https://app.example', bytes('x')))).toMatchObject({ failure: 'refused' })
    expect(node.requests).toEqual([])
  })

  it('says a refusal made before anything was sent to the node (a node that lacks the feature, is down, or a space that cannot be listed) sent nothing, and a refusal after the node was asked does not', async () => {
    const lacking = await started({ features: 'pin' })
    expect(unsentOf(failure(await lacking.keeps.add(SPACE, bytes('x'))))).toBe(true)
    const down = await started({ features: 'add,pin,car', intercept: answering(503, 'starting', /^\/health$/) })
    expect(unsentOf(failure(await down.keeps.add(SPACE, bytes('x'))))).toBe(true)
    expect(unsentOf(failure(await down.keeps.pin(SPACE, down.node.roots['other'] as string, false)))).toBe(true)
    const full = await started({ features: 'add,pin,car', kept: async () => false })
    expect(unsentOf(failure(await full.keeps.add(SPACE, bytes('x'))))).toBe(true)
    // The node was asked and refused: what was sent may have been kept, so the reply does not say otherwise.
    const refused = await started({ features: 'add,pin', intercept: answering(500, 'broken', /^\/orivon\/add$/) })
    expect(unsentOf(failure(await refused.keeps.add(SPACE, bytes('x'))))).toBe(false)
    const lied = await started({ features: 'add,pin' })
    lied.node.lieOnNextAdd(lied.node.roots['other'])
    expect(unsentOf(failure(await lied.keeps.add(SPACE, bytes('x'))))).toBe(false)
  })

  it('says a node without the features cannot, and never sends it the request', async () => {
    const { keeps, node } = await started()
    expect(failure(await keeps.add(SPACE, bytes('x')))).toMatchObject({ failure: 'unavailable', reason: lacksWords('add') })
    expect(node.requests.filter((request) => request.startsWith('/orivon/'))).toEqual([])
  })

  it('tells a node that does not answer its health check from one that lacks a feature, in the words of a node that is down', async () => {
    const { keeps } = await started({ features: 'add,pin', intercept: answering(503, 'starting', /^\/health$/) })
    const down = failure(await keeps.add(SPACE, bytes('x')))
    expect(down.failure).toBe('unavailable')
    expect(down.reason.startsWith(NODE_DOWN_WORDS)).toBe(true)
  })

  it('says why when the node is off: the reason the page was given follows the words of a node that is down, and the node is sent no request', async () => {
    const { keeps, node } = await started({ features: 'add,pin', intercept: async (url) => { if (url.pathname === '/health') throw new Error('a proxy is configured'); return undefined } })
    expect(failure(await keeps.add(SPACE, bytes('x')))).toMatchObject({ failure: 'unavailable', reason: `${NODE_DOWN_WORDS}: a proxy is configured` })
    expect(node.requests.filter((request) => request.startsWith('/orivon/'))).toEqual([])
  })

  it('reads the added bytes back from the node alone: no other origin is asked, and what the node returns is compared with what was sent', async () => {
    const outside: string[] = []
    const { keeps } = await started({ features: 'add,pin', outside })
    await added(keeps, 'a note that is nobody else\'s')
    expect(outside).toEqual([])
  })

  it('ends an add the caller cancels, and reaches the node for none cancelled before it began', async () => {
    const { keeps, hung } = await started({ features: 'add,pin', hangOn: '/orivon/add' })
    const shell = new AbortController()
    const asked = keeps.add(SPACE, bytes('a page keeps this'), shell.signal)
    await vi.waitFor(() => { expect(hung).toHaveLength(1) })
    shell.abort()
    expect(hung[0]?.aborted).toBe(true)
    expect(failure(await asked)).toMatchObject({ failure: 'unavailable' })
    const before = await started({ features: 'add,pin' })
    const gone = new AbortController()
    gone.abort()
    expect((await before.keeps.add(SPACE, bytes('x'), gone.signal)).ok).toBe(false)
    expect(before.node.requests).toEqual([])
  })
})

describe('pinning on the node', () => {
  it('pins a CID the node holds in the space it was given and lists it there only', async () => {
    const { keeps, node } = await started({ features: 'add,pin' })
    const cid = await added(keeps, 'keep me')
    expect(await keeps.pin(SPACE, cid, false)).toEqual({ ok: true, pin: { cid, blocks: 1, bytes: 7 } })
    expect(node.pinsOf(SPACE)).toEqual([cid])
    expect(await keeps.pins(SPACE)).toEqual({ ok: true, pins: [{ cid, blocks: 1, bytes: 7 }] })
    expect(await keeps.pins(OTHER)).toEqual({ ok: true, pins: [] })
  })

  it('lets go of a pin, says a CID the node cannot find is content it could not fetch, and a pin it was asked to let go of that is not there is not that', async () => {
    const { keeps, node } = await started({ features: 'add,pin' })
    const cid = await added(keeps, 'keep me')
    await keeps.pin(SPACE, cid, false)
    expect(await keeps.pin(SPACE, cid, true)).toEqual({ ok: true, pin: { cid } })
    expect(node.pinsOf(SPACE)).toEqual([])
    const absent = CID.createV1(0x55, await sha256.digest(bytes('nobody has this'))).toString()
    expect(failure(await keeps.pin(SPACE, absent, false))).toMatchObject({ failure: 'not-found', reason: NOT_ON_NETWORK_WORDS })
    const gone = await started({ features: 'add,pin', intercept: answering(404, 'no such pin', /^\/orivon\/pin\//) })
    const unpinned = failure(await gone.keeps.pin(SPACE, await added(gone.keeps), true))
    expect(unpinned).toMatchObject({ failure: 'not-found' })
    expect(unpinned.reason).not.toBe(NOT_ON_NETWORK_WORDS)
  })

  it('says a pin the node ended with no block landing, or ran out of time fetching, is content it could not fetch, and any other status is not', async () => {
    const stalled = await started({ features: 'add,pin', intercept: answering(504, '3 blocks fetched, could not fetch block bafkreiabc and 2 more (no provider has this block)', /^\/orivon\/pin\//) })
    expect(failure(await stalled.keeps.pin(SPACE, await added(stalled.keeps), false))).toMatchObject({ failure: 'unavailable', reason: NOT_ON_NETWORK_WORDS })
    const nobody = await started({ features: 'add,pin', intercept: answering(404, 'no provider', /^\/orivon\/pin\//) })
    expect(failure(await nobody.keeps.pin(SPACE, await added(nobody.keeps), false))).toMatchObject({ failure: 'not-found', reason: NOT_ON_NETWORK_WORDS })
    const timedOut = await started({ features: 'add,pin', intercept: answering(504, 'pinning took longer than 600 s', /^\/orivon\/pin\//) })
    expect(failure(await timedOut.keeps.pin(SPACE, await added(timedOut.keeps), false))).toMatchObject({ failure: 'unavailable', reason: NOT_ON_NETWORK_WORDS })
    const busy = await started({ features: 'add,pin', intercept: answering(503, 'busy', /^\/orivon\/pin\//) })
    const refused = failure(await busy.keeps.pin(SPACE, await added(busy.keeps), false))
    expect(refused.failure).toBe('unavailable')
    expect(refused.reason).not.toBe(NOT_ON_NETWORK_WORDS)
  })

  it.each([
    [500, 'the node could not fetch block bafkreiabc: the store failed', NODE_FAULT_WORDS],
    [429, 'another pin is running', NODE_BUSY_WORDS],
    [400, 'bafkreiabc is hashed with multihash code 0xb220, and this node reads and pins blocks hashed with sha2-256 only', CANNOT_KEEP_WORDS]
  ])('tells a pin the node answered %i in the words of that answer, none of them those of content the network lacks, and as words a page may be told', async (status, detail, words) => {
    const { keeps } = await started({ features: 'add,pin', intercept: answering(status, detail, /^\/orivon\/pin\//) })
    const refused = failure(await keeps.pin(SPACE, await added(keeps), false))
    expect(refused).toEqual({ ok: false, failure: 'unavailable', reason: words })
    expect(refused.reason).not.toBe(NOT_ON_NETWORK_WORDS)
    expect(keepWordsOf(refused.reason)).toBe(words)
  })

  it('does not give the words of a pin to a pin the node was asked to let go of', async () => {
    const { keeps } = await started({ features: 'add,pin', intercept: answering(500, 'the store failed', /^\/orivon\/pin\//) })
    const refused = failure(await keeps.pin(SPACE, await added(keeps), true))
    expect(refused).toMatchObject({ failure: 'unavailable', reason: expect.stringContaining('500') })
    expect(keepWordsOf(refused.reason)).toBeUndefined()
  })

  it('keeps nothing in a node that is not this page\'s own: with the port taken by another program nothing is sent to it', async () => {
    const { keeps, node } = await started({ features: 'add,pin,car', portTaken: () => true })
    for (const reply of [await keeps.add(SPACE, bytes('mine')), await keeps.pins(SPACE)]) expect(failure(reply)).toMatchObject({ failure: 'unavailable', reason: PORT_TAKEN_WORDS, unsent: true })
    expect(node.requests).toEqual([])
    expect(PORT_TAKEN_WORDS.length).toBeLessThanOrEqual(80)
  })

  it('refuses a CID that is not base32 CIDv1 and a space that is no stamp, and says a node without the pin feature cannot list', async () => {
    const { keeps, node } = await started({ features: 'add,pin' })
    expect(failure(await keeps.pin(SPACE, 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG', false))).toMatchObject({ failure: 'refused' })
    expect(failure(await keeps.pins('https://app.example'))).toMatchObject({ failure: 'refused' })
    expect(node.requests).toEqual([])
    const lacking = await started({ features: 'add' })
    expect(failure(await lacking.keeps.pins(SPACE))).toMatchObject({ failure: 'unavailable', reason: lacksWords('pin') })
  })

  it('says a list the node answered with something that is no list of pins is unexpected, and passes on at most MAX_PINS pins of a longer one', async () => {
    let answer: unknown = { pins: [] }
    const { keeps } = await started({ features: 'add,pin', intercept: async (url) => url.pathname === '/orivon/pins' ? new Response(JSON.stringify(answer)) : undefined })
    const cid = await added(keeps, 'keep me')
    for (const unexpected of ['pins', { pins: 'none' }, { pins: [{ cid: 'nonsense' }] }, { pins: [{ cid, blocks: -1 }] }, { pins: [null] }]) {
      answer = unexpected
      expect(failure(await keeps.pins(SPACE))).toMatchObject({ failure: 'unavailable', reason: expect.stringContaining('something unexpected') })
    }
    answer = { pins: Array.from({ length: MAX_PINS + 5 }, () => ({ cid })) }
    const listed = await keeps.pins(SPACE)
    expect(listed.ok && listed.pins).toHaveLength(MAX_PINS)
  })

  it('gives a space one pin at a time, and lists pins while that pin runs', async () => {
    const { keeps, hung } = await started({ features: 'add,pin', hangOn: '/orivon/pin/' })
    const cid = await added(keeps)
    const first = new AbortController()
    const running = keeps.pin(SPACE, cid, false, first.signal)
    await vi.waitFor(() => { expect(hung).toHaveLength(1) })
    expect(failure(await keeps.pin(SPACE, cid, false))).toMatchObject({ failure: 'limit', reason: expect.stringContaining('one turn') })
    expect((await keeps.pins(SPACE)).ok).toBe(true)
    first.abort()
    expect(failure(await running).failure).toBe('unavailable')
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
      if (init.method !== 'POST' || !url.pathname.startsWith('/orivon/pin/')) return undefined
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

describe('pins take their turns', () => {
  it('holds a second space\'s pin in the page until the first space\'s ends, so the node\'s one pin slot never answers it 429', async () => {
    const slot = oneSlot()
    const { keeps } = await started({ features: 'add,pin', intercept: slot.intercept })
    const [first, second] = [await added(keeps, 'first'), await added(keeps, 'second')]
    const hog = keeps.pin(OTHER, first, false)
    await vi.waitFor(() => { expect(slot.running).toBe(1) })
    const victim = keeps.pin(SPACE, second, false)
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

  it('gives the spaces that wait their turns in the order they asked', async () => {
    const turns = new PinTurns()
    const signal = new AbortController().signal
    const ran: string[] = []
    const gates = new Map<string, () => void>()
    const turn = async (space: string): Promise<Response | undefined> => await turns.run(space, async () => {
      ran.push(space)
      await new Promise<void>((resolve) => { gates.set(space, resolve) })
      return new Response('ok')
    }, signal)
    const runs = ['p0', 'p1', 'p2'].map(turn)
    for (const space of ['p0', 'p1', 'p2']) {
      await vi.waitFor(() => { expect(ran).toHaveLength(['p0', 'p1', 'p2'].indexOf(space) + 1) })
      gates.get(space)?.()
    }
    expect((await Promise.all(runs)).every((reply) => reply?.ok === true)).toBe(true)
    expect(ran).toEqual(['p0', 'p1', 'p2'])
  })

  it('takes a pin the caller stopped waiting for out of the queue at once, and its space is not left counted as waiting', async () => {
    const slot = oneSlot()
    const { keeps } = await started({ features: 'add,pin', intercept: slot.intercept })
    const [first, second] = [await added(keeps, 'first'), await added(keeps, 'second')]
    const hog = keeps.pin(OTHER, first, false)
    await vi.waitFor(() => { expect(slot.running).toBe(1) })
    const caller = new AbortController()
    const waiting = keeps.pin(SPACE, second, false, caller.signal)
    await new Promise((resolve) => setTimeout(resolve, 40))
    caller.abort()
    expect(failure(await waiting)).toMatchObject({ failure: 'unavailable' })
    expect(slot.reached).toEqual([first])
    slot.letGo()
    expect((await hog).ok).toBe(true)
    // It left the queue without ever taking the turn: the next pin of its space is neither refused nor held behind it.
    const retry = keeps.pin(SPACE, second, false)
    await vi.waitFor(() => { expect(slot.reached).toEqual([first, second]) })
    slot.letGo()
    expect((await retry).ok).toBe(true)
    expect(slot.refused).toBe(0)
  })

  it('stops waiting for a turn when the time the caller was given runs out, and then leaves the queue', async () => {
    const slot = oneSlot()
    const { keeps } = await started({ features: 'add,pin', intercept: slot.intercept })
    const [first, second] = [await added(keeps, 'first'), await added(keeps, 'second')]
    const hog = keeps.pin(OTHER, first, false)
    await vi.waitFor(() => { expect(slot.running).toBe(1) })
    const began = Date.now()
    expect(failure(await keeps.pin(SPACE, second, false, undefined, 60))).toMatchObject({ failure: 'unavailable' })
    expect(Date.now() - began).toBeLessThan(2_000)
    expect(slot.reached).toEqual([first])
    slot.letGo()
    expect((await hog).ok).toBe(true)
    const retry = keeps.pin(SPACE, second, false)
    await vi.waitFor(() => { expect(slot.reached).toEqual([first, second]) })
    slot.letGo()
    expect((await retry).ok).toBe(true)
  })

  it('ends a running pin when the caller stops it or the time it was given runs out, and frees the turn for the next space', async () => {
    const slot = oneSlot()
    const { keeps } = await started({ features: 'add,pin', intercept: slot.intercept })
    const [first, second, third] = [await added(keeps, 'first'), await added(keeps, 'second'), await added(keeps, 'third')]
    const caller = new AbortController()
    const stopped = keeps.pin(SPACE, first, false, caller.signal)
    await vi.waitFor(() => { expect(slot.running).toBe(1) })
    const next = keeps.pin(OTHER, second, false)
    caller.abort()
    expect(failure(await stopped)).toMatchObject({ failure: 'unavailable' })
    await vi.waitFor(() => { expect(slot.reached).toEqual([first, second]) })
    slot.letGo()
    expect((await next).ok).toBe(true)
    expect(failure(await keeps.pin(SPACE, third, false, undefined, 60))).toMatchObject({ failure: 'unavailable' })
    await vi.waitFor(() => { expect(slot.running).toBe(0) })
    const last = keeps.pin(OTHER, third, false)
    await vi.waitFor(() => { expect(slot.reached).toEqual([first, second, third, third]) })
    slot.letGo()
    expect((await last).ok).toBe(true)
    expect(slot.refused).toBe(0)
  })

  it('lets go of a pin and lists pins at once while another space\'s pin holds the node\'s one slot, and neither is answered 429', async () => {
    const slot = oneSlot()
    const { keeps, node } = await started({ features: 'add,pin', intercept: slot.intercept })
    const [first, second] = [await added(keeps, 'first'), await added(keeps, 'second')]
    const mine = keeps.pin(SPACE, second, false)
    await vi.waitFor(() => { expect(slot.running).toBe(1) })
    slot.letGo()
    expect((await mine).ok).toBe(true)
    expect(node.pinsOf(SPACE)).toEqual([second])
    const hog = keeps.pin(OTHER, first, false)
    await vi.waitFor(() => { expect(slot.running).toBe(1) })
    expect(await keeps.pin(SPACE, second, true)).toEqual({ ok: true, pin: { cid: second } })
    expect(node.pinsOf(SPACE)).toEqual([])
    expect((await keeps.pins(SPACE)).ok).toBe(true)
    expect(slot.running).toBe(1)
    expect(slot.refused).toBe(0)
    slot.letGo()
    expect((await hog).ok).toBe(true)
  })
})

describe('a node that is full', () => {
  const BUDGET = 'pinning would keep 134217729 bytes across all partitions, over the budget of 134217728'
  const CAP = 'pinning would keep 33554433 bytes in this partition, over the cap of 33554432'
  const ADD_BUDGET = 'the file and the pins would take 134217729 bytes of the store, over the budget of 134217728'

  it('tells a site its own pins are over what the node keeps for one site when its cap is what ran out', async () => {
    const { keeps } = await started({ features: 'add,pin', intercept: answering(507, CAP, /^\/orivon\/pin\//) })
    expect(failure(await keeps.pin(SPACE, await added(keeps), false))).toMatchObject({ failure: 'limit', reason: expect.stringContaining('over what it keeps for one site') })
  })

  it('does not tell a site its content is too large when the space the node keeps for every site is what ran out', async () => {
    const { keeps } = await started({ features: 'add,pin', intercept: answering(507, BUDGET, /^\/orivon\/pin\//) })
    const refused = failure(await keeps.pin(SPACE, await added(keeps), false))
    expect(refused).toMatchObject({ failure: 'unavailable', reason: SPACE_FULL_WORDS })
    expect(refused.reason).not.toContain('one site')
  })

  it('says the same of an add, and keeps a 507 whose page does not name the shared budget a limit', async () => {
    const { keeps } = await started({ features: 'add,pin', intercept: answering(507, ADD_BUDGET, /^\/orivon\/add$/) })
    expect(failure(await keeps.add(SPACE, bytes('some bytes')))).toMatchObject({ failure: 'unavailable', reason: SPACE_FULL_WORDS })
    const plain = await started({ features: 'add,pin', intercept: answering(507, 'no room', /^\/orivon\/pin\//) })
    expect(failure(await plain.keeps.pin(SPACE, await added(plain.keeps), false))).toMatchObject({ failure: 'limit' })
  })
})

describe('importing a folder as a CAR', () => {
  const folder = async (): ReturnType<typeof buildDag> => await buildDag({ 'index.html': '<h1>hi</h1>', 'docs/a.txt': 'a'.repeat(2000) })

  it('has the node keep the folder pinned in the space it was given, and answers the root the CAR names, read back from the node alone', async () => {
    const outside: string[] = []
    const keys: string[] = []
    const { keeps, node } = await started({ features: 'add,pin,car', outside, intercept: async (url, init) => { if (url.pathname === '/orivon/import') keys.push(new Headers(init.headers).get(PARTITION_HEADER) ?? ''); return undefined } })
    const dag = await folder()
    const imported = await keeps.importCar(SPACE, carOfDag(dag))
    const bytesOf = [...dag.blocks.values()].reduce((sum, block) => sum + block.length, 0)
    expect(imported).toEqual({ ok: true, imported: { cid: dag.root.toString(), blocks: dag.blocks.size, bytes: bytesOf } })
    expect(keys).toEqual([SPACE])
    expect(node.pinsOf(SPACE)).toEqual([dag.root.toString()])
    expect(node.pinsOf(OTHER)).toEqual([])
    expect(outside).toEqual([])
  })

  it('ends an import the shell cancels, and sends the node none cancelled before it began', async () => {
    const { keeps, hung } = await started({ features: 'add,pin,car', hangOn: '/orivon/import' })
    const shell = new AbortController()
    const asked = keeps.importCar(SPACE, carOfDag(await folder()), shell.signal)
    await vi.waitFor(() => { expect(hung).toHaveLength(1) })
    shell.abort()
    expect(hung[0]?.aborted).toBe(true)
    expect(failure(await asked)).toMatchObject({ failure: 'unavailable' })
    const before = await started({ features: 'add,pin,car' })
    const gone = new AbortController()
    gone.abort()
    expect((await before.keeps.importCar(SPACE, carOfDag(await folder()), gone.signal)).ok).toBe(false)
    expect(before.node.requests).toEqual([])
  })

  it('refuses what is not one CAR within the bound, without asking the node', async () => {
    const { keeps, node } = await started({ features: 'add,pin,car' })
    expect(failure(await keeps.importCar(SPACE, new Uint8Array(0)))).toMatchObject({ failure: 'refused' })
    expect(failure(await keeps.importCar(SPACE, bytes('not a car')))).toMatchObject({ failure: 'refused' })
    expect(node.requests).toEqual([])
  })

  it('says a node that does not advertise the import cannot, and never sends it the CAR', async () => {
    const { keeps, node } = await started({ features: 'add,pin' })
    expect(failure(await keeps.importCar(SPACE, carOfDag(await folder())))).toMatchObject({ failure: 'unavailable', reason: lacksWords('car') })
    expect(node.requests.filter((request) => request.startsWith('/orivon/import'))).toEqual([])
  })

  it('refuses a root other than the one the CAR names, from a node that answers with a different one', async () => {
    const { keeps, node } = await started({ features: 'add,pin,car' })
    node.lieOnNextImport(node.roots['other'])
    expect(failure(await keeps.importCar(SPACE, carOfDag(await folder())))).toMatchObject({ failure: 'unverifiable', reason: expect.stringContaining('other content') })
  })

  it('tells the site its own import is over what the node keeps for one site, and does not when the shared space is what ran out', async () => {
    const own = await started({ features: 'add,pin,car', intercept: answering(507, 'over the cap of 33554432', /^\/orivon\/import$/) })
    expect(failure(await own.keeps.importCar(SPACE, carOfDag(await folder())))).toMatchObject({ failure: 'limit' })
    const shared = await started({ features: 'add,pin,car', intercept: answering(507, 'across all partitions, over the budget', /^\/orivon\/import$/) })
    expect(failure(await shared.keeps.importCar(SPACE, carOfDag(await folder())))).toMatchObject({ failure: 'unavailable', reason: SPACE_FULL_WORDS })
  })
})

describe('a space that cannot be listed', () => {
  const folder = async (): ReturnType<typeof buildDag> => await buildDag({ 'index.html': '<h1>hi</h1>' })

  it('is refused unavailable before the node is asked to add, pin or import, and an unpin is not asked of the list', async () => {
    const asked: string[] = []
    const { keeps, node } = await started({ features: 'add,pin,car', kept: async (space) => { asked.push(space); return false } })
    const cid = node.roots['other']
    if (cid === undefined) throw new Error('the fake node has no root to pin')
    expect(failure(await keeps.add(SPACE, bytes('what the page keeps')))).toEqual({ ok: false, failure: 'unavailable', reason: LIST_FULL_WORDS, unsent: true })
    expect(failure(await keeps.importCar(SPACE, carOfDag(await folder())))).toMatchObject({ failure: 'unavailable', reason: LIST_FULL_WORDS })
    expect(failure(await keeps.pin(SPACE, cid, false))).toMatchObject({ failure: 'unavailable', reason: LIST_FULL_WORDS })
    expect(asked).toEqual([SPACE, SPACE, SPACE])
    expect(node.requests.filter((request) => /^\/orivon\/(add|import|pin\/)/.test(request))).toEqual([])
    expect(await keeps.pin(SPACE, cid, true)).not.toMatchObject({ reason: LIST_FULL_WORDS })
    expect(asked).toHaveLength(3)
  })
})

describe('a clear of cached data', () => {
  it('empties the node\'s store at a clear whatever the browser named, since a space that kept something through the node is on the page\'s list and the store holds it either way', async () => {
    const listed: string[] = []
    const { keeps, node } = await started({ features: 'add,pin', kept: async (space) => { listed.push(space); return true } })
    const cid = await added(keeps, 'kept before the clear')
    await keeps.pin(SPACE, cid, false)
    const other = await added(keeps, 'kept by another site', OTHER)
    await keeps.pin(OTHER, other, false)
    expect(node.pinsOf(SPACE)).toContain(cid)
    expect(new Set(listed)).toEqual(new Set([SPACE, OTHER]))
    const box = { stored: memoryList(), pending: memoryList() }
    const kept = createKeptSpaces(box.stored)
    for (const space of listed) await kept.note(space)
    const forgotAll: number[] = []
    const emptied: number[] = []
    const forget = createForget({ keeps, reader: { forget: () => {}, forgetAll: () => { forgotAll.push(1) } }, kept, pending: box.pending, emptyStore: async () => { emptied.push(1) } })
    await forget.hear([], true)
    expect(emptied).toHaveLength(1)
    expect(forgotAll).toHaveLength(1)
    expect(box.pending.stored).toEqual([])
    expect(box.stored.stored).toEqual([])
  })

  it('notes the space of an add, a pin and an import, and of an unpin none', async () => {
    const listed: string[] = []
    const { keeps } = await started({ features: 'add,pin', kept: async (space) => { listed.push(space); return true } })
    const cid = await added(keeps)
    await keeps.pin(SPACE, cid, false)
    expect(listed).toEqual([SPACE, SPACE])
    await keeps.pin(OTHER, cid, true)
    expect(listed).toEqual([SPACE, SPACE])
  })
})

describe('a pin let go of while the blocks of a space are read', () => {
  it('waits for the hold of its space to end before the node is asked, and no other space waits', async () => {
    const { keeps, node } = await started({ features: 'add,pin' })
    const cid = await added(keeps)
    expect((await keeps.pin(SPACE, cid, false)).ok).toBe(true)
    expect((await keeps.pin(OTHER, cid, false)).ok).toBe(true)
    let open: () => void = () => {}
    const holding = keeps.hold(SPACE, async () => { await new Promise<void>((resolve) => { open = resolve }) })
    await vi.waitFor(() => { expect(open).not.toBe(undefined) })
    const letting = keeps.pin(SPACE, cid, true)
    const other = await keeps.pin(OTHER, cid, true)
    expect(other.ok).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 40))
    // Another space's unpin went through; this space's has not reached the node while its blocks are read.
    expect(node.calls.filter((call) => call.method === 'DELETE').map((call) => call.partition)).toEqual([OTHER])
    expect(node.pinsOf(SPACE)).toContain(cid)
    open()
    await holding
    expect((await letting).ok).toBe(true)
    expect(node.calls.filter((call) => call.method === 'DELETE').map((call) => call.partition)).toEqual([OTHER, SPACE])
    expect(node.pinsOf(SPACE)).not.toContain(cid)
  })

  it('holds a space after the holds asked before it, in order, and is not stopped by one that failed', async () => {
    const { keeps } = await started({ features: 'add,pin' })
    const order: string[] = []
    const first = keeps.hold(SPACE, async () => { await new Promise((resolve) => setTimeout(resolve, 20)); order.push('first'); throw new Error('read failed') })
    const second = keeps.hold(SPACE, async () => { order.push('second') })
    await expect(first).rejects.toThrow('read failed')
    await second
    expect(order).toEqual(['first', 'second'])
  })
})
