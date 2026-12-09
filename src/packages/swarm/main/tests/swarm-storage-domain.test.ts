import { describe, expect, it } from 'vitest'
import { peersOf, swarmStorageDomain, withNodeFacts } from '../swarm-storage-domain.js'
import type { StorageView, SwarmStorage } from '../../../../main/verifier/swarm-storage.js'
import type { InternalCaller } from '../../../../main/pages/internal-ipc.js'

const VIEW: StorageView = { node: 'ready', batches: [], uploads: [] }
const CALLER = { contents: {} } as unknown as InternalCaller

interface Harness { readonly calls: string[], readonly domain: ReturnType<typeof swarmStorageDomain> }

const NO_FACTS = { peers: undefined, plainKeyLeft: false }

function harness (isPrivate = false, earlierWalletLeft = false, nodeFacts: () => { readonly peers: number | undefined, readonly plainKeyLeft: boolean } = () => NO_FACTS): Harness {
  const calls: string[] = []
  const storage: SwarmStorage = {
    view: () => { calls.push('view'); return VIEW },
    read: async () => { calls.push('read'); return VIEW },
    start: async () => { calls.push('start'); return VIEW },
    reading: () => ({ batch: 'none' })
  }
  return { calls, domain: swarmStorageDomain({ storage, isPrivate, nodeFacts, earlierWalletLeft: () => earlierWalletLeft }) }
}

describe('the storage domain', () => {
  it('serves the package page of the browser\'s own Swarm package, and nothing else', () => {
    expect(harness().domain.pages).toEqual(['package-gui'])
  })

  it('answers each command with the storage\'s view, and ignores what it does not know', async () => {
    const { domain, calls } = harness()
    for (const type of ['view', 'read', 'start']) expect(await domain.handle({ type }, CALLER)).toBe(VIEW)
    expect(calls).toEqual(['view', 'read', 'start'])
    for (const command of [undefined, null, 'view', { type: 'sell' }, {}]) expect(await domain.handle(command, CALLER)).toBeUndefined()
  })

  it('buys nothing and asks for no price: a quote or a purchase is not a command of the page', async () => {
    const { domain, calls } = harness()
    for (const type of ['quote', 'buy']) expect(await domain.handle({ type, size: 'medium', days: 30 }, CALLER), type).toBeUndefined()
    expect(calls).toEqual([])
  })

  it('says in its first view, and only there, that an earlier version\'s wallet was left where it was, when the move into the node\'s page failed', async () => {
    const left = harness(false, true)
    expect(await left.domain.handle({ type: 'view' }, CALLER)).toEqual({ ...VIEW, earlierWalletLeft: true })
    expect(await left.domain.handle({ type: 'read' }, CALLER)).toBe(VIEW)
    const carried = harness()
    expect(await carried.domain.handle({ type: 'view' }, CALLER)).toBe(VIEW)
  })

  it('adds what the node reports to every view it answers: its peers, and a key of an earlier version still kept in plain hex', async () => {
    const { domain } = harness(false, false, () => ({ peers: 8, plainKeyLeft: true }))
    for (const type of ['view', 'read', 'start']) expect(await domain.handle({ type }, CALLER), type).toEqual({ ...VIEW, peers: 8, plainKeyLeft: true })
    const earlier = harness(false, true, () => ({ peers: 3, plainKeyLeft: false }))
    expect(await earlier.domain.handle({ type: 'view' }, CALLER)).toEqual({ ...VIEW, peers: 3, earlierWalletLeft: true })
  })

  it('reads the node again at each answer, so a count that moved is the count the page gets', async () => {
    let peers = 1
    const { domain } = harness(false, false, () => ({ peers: peers++, plainKeyLeft: false }))
    expect(await domain.handle({ type: 'view' }, CALLER)).toEqual({ ...VIEW, peers: 1 })
    expect(await domain.handle({ type: 'read' }, CALLER)).toEqual({ ...VIEW, peers: 2 })
  })

  it('is unavailable in a private window, and does nothing there', async () => {
    const { domain, calls } = harness(true)
    for (const command of [{ type: 'view' }, { type: 'read' }, { type: 'start' }]) {
      expect(await domain.handle(command, CALLER)).toEqual({ unavailable: 'private' })
    }
    expect(calls).toEqual([])
  })
})

describe('the node\'s facts beside the storage', () => {
  it('counts peers only while the node starts or runs', () => {
    expect(peersOf({ state: 'ready', peers: 12 })).toBe(12)
    expect(peersOf({ state: 'starting', peers: 2 })).toBe(2)
    expect(peersOf({ state: 'starting' })).toBeUndefined()
    expect(peersOf({ state: 'off' })).toBeUndefined()
    expect(peersOf({ state: 'failed', reason: 'it stopped' })).toBeUndefined()
  })

  it('leaves out a fact that does not hold, and returns a view with nothing to add as it is', () => {
    expect(withNodeFacts(VIEW, NO_FACTS)).toBe(VIEW)
    expect(withNodeFacts(VIEW, { peers: 0, plainKeyLeft: false })).toEqual({ ...VIEW, peers: 0 })
    expect(withNodeFacts(VIEW, { peers: undefined, plainKeyLeft: true })).toEqual({ ...VIEW, plainKeyLeft: true })
    expect(Object.keys(withNodeFacts(VIEW, { peers: 4, plainKeyLeft: false }))).not.toContain('plainKeyLeft')
  })
})
