import { beforeEach, describe, expect, it } from 'vitest'
import { createSwarmStorage, leadState } from '../swarm-storage.js'
import type { SwarmStorage } from '../swarm-storage.js'
import type { LocalNodeState } from '../../../protocols/local-node/protocol.js'

const BATCH = 'cd'.repeat(32)
const ENDPOINT = 'http://127.0.0.1:20001'

const stampBody = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ batchID: BATCH, usable: true, exists: true, depth: 18, bucketDepth: 16, utilization: 0, batchTTL: 30 * 86_400, ...over })

let seen: string[]
let node: LocalNodeState
let ensured: LocalNodeState
let stamps: () => Response
let pushes: number
let storage: SwarmStorage

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  seen = []
  node = { state: 'ready', peers: 12 }
  ensured = node
  pushes = 0
  stamps = () => json({ stamps: [stampBody()] })
  storage = build()
})

function build (uploads?: Parameters<typeof createSwarmStorage>[0]['uploads']): SwarmStorage {
  return createSwarmStorage({
    node: { ensure: async () => ensured, state: () => node, endpoint: () => ENDPOINT },
    fetch: async (url, init) => {
      seen.push(`${init?.method ?? 'GET'} ${url.slice(ENDPOINT.length)}`)
      return url.endsWith('/stamps') ? stamps() : new Response('', { status: 404 })
    },
    changed: () => { pushes += 1 },
    ...(uploads === undefined ? {} : { uploads })
  })
}

describe('the uploads', () => {
  it('shows none when nothing publishes, and the views the publisher gives when it does, in words only', () => {
    expect(storage.view().uploads).toEqual([])
    const uploads = [{ phase: 'paused' as const, words: 'Waiting for credit.', site: 'example.eth', bytes: 4096, files: 3 }]
    expect(build(() => uploads).view().uploads).toEqual(uploads)
  })
})

describe('the node', () => {
  it('is shown as it stands, with no wallet, no balance and no price', () => {
    expect(storage.view()).toEqual({ node: 'ready', batches: [], uploads: [] })
    node = { state: 'failed', reason: 'it could not open its key' }
    expect(storage.view()).toMatchObject({ node: 'failed', nodeWhy: 'it could not open its key' })
    expect(Object.keys(storage.view()).sort()).toEqual(['batches', 'node', 'nodeWhy', 'uploads'])
  })

  it('is asked to start by `start`, and says why when it is not ready', async () => {
    ensured = { state: 'starting', peers: 0 }
    expect((await storage.start()).problem).toBe('The Swarm node is still finding peers. Try again in a moment.')
    ensured = { state: 'ready', peers: 3 }
    expect((await storage.start()).problem).toBeUndefined()
  })

  it('pushes the page each time the batches are read', async () => {
    await storage.read()
    expect(pushes).toBe(1)
  })
})

describe('the batches', () => {
  it('are listed with what they hold, how full they are and how long they last', async () => {
    stamps = () => json({ stamps: [stampBody({ usable: true, utilization: 2, depth: 18, batchTTL: 40 * 86_400 })] })
    const view = await storage.read()
    expect(view.batches).toEqual([{ state: 'usable', words: 'Ready to upload to.', holds: expect.stringMatching(/^Holds about [\d.]+ [KMG]B$/) as string, used: '50% of its fullest part used', left: '40 days left' }])
  })

  it('are not asked of a node that is not ready', async () => {
    node = { state: 'starting', peers: 2 }
    await storage.read()
    expect(seen).toEqual([])
  })

  it('are only read: nothing is sent to the node but a request for the list', async () => {
    await storage.read()
    await storage.start()
    expect(seen).toEqual(['GET /stamps', 'GET /stamps'])
  })

  it('ignore what the node lists that is not a batch', async () => {
    stamps = () => json({ stamps: [{ batchID: 'x' }, null, stampBody()] })
    expect((await storage.read()).batches).toHaveLength(1)
  })

  it('stand for the node in a report by the best of them', () => {
    const stamp = (over: Record<string, unknown>): Parameters<typeof leadState>[0][number] => ({ batchId: BATCH, usable: true, propagating: false, exists: true, depth: 18, bucketDepth: 16, utilization: 0, ttlSeconds: 86_400 * 30, ...over }) as never
    expect(leadState([])).toBe('none')
    expect(leadState([stamp({ utilization: 4 }), stamp({})])).toBe('usable')
    expect(leadState([stamp({ exists: false }), stamp({ usable: false, propagating: true })])).toBe('waiting')
    expect(leadState([stamp({ exists: false })])).toBe('expired')
    expect(leadState([stamp({ utilization: 100 }), stamp({ ttlSeconds: 3600 })])).toBe('nearly-expired')
  })
})

describe('what a report may say', () => {
  it('is the state of the best batch, and nothing else', async () => {
    expect(storage.reading()).toEqual({ batch: 'none' })
    await storage.read()
    const reading = storage.reading()
    expect(Object.keys(reading)).toEqual(['batch'])
    expect(reading.batch).toBe('usable')
    expect(JSON.stringify(reading)).not.toMatch(/0x|cd{20}/)
  })
})
