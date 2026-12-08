import { describe, expect, it } from 'vitest'
import { swarmStorageDomain } from '../swarm-storage-domain.js'
import type { StorageView, SwarmStorage } from '../../../../main/verifier/swarm-storage.js'
import type { InternalCaller } from '../../../../main/pages/internal-ipc.js'

const VIEW: StorageView = { node: 'ready', batches: [], uploads: [] }
const CALLER = { contents: {} } as unknown as InternalCaller

interface Harness { readonly calls: string[], readonly domain: ReturnType<typeof swarmStorageDomain> }

function harness (isPrivate = false, earlierWalletLeft = false): Harness {
  const calls: string[] = []
  const storage: SwarmStorage = {
    view: () => { calls.push('view'); return VIEW },
    read: async () => { calls.push('read'); return VIEW },
    start: async () => { calls.push('start'); return VIEW },
    reading: () => ({ batch: 'none' })
  }
  return { calls, domain: swarmStorageDomain({ storage, isPrivate, earlierWalletLeft: () => earlierWalletLeft }) }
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

  it('is unavailable in a private window, and does nothing there', async () => {
    const { domain, calls } = harness(true)
    for (const command of [{ type: 'view' }, { type: 'read' }, { type: 'start' }]) {
      expect(await domain.handle(command, CALLER)).toEqual({ unavailable: 'private' })
    }
    expect(calls).toEqual([])
  })
})
