import { describe, expect, it, vi } from 'vitest'
import sepoliaShipped from '../sepolia-checkpoint.json'
import { FAILURE_WAIT, REUSE_MS, createTestnetCheckpoints } from '../testnet-checkpoints.js'
import { TESTNET_ENDPOINTS } from '../endpoints.js'
import type { TestnetCheckpointDeps } from '../testnet-checkpoints.js'

const ROOT = `0x${'ab'.repeat(32)}`
const OTHER = `0x${'cd'.repeat(32)}`
const SLOT = sepoliaShipped.slot + 32 * 100

/** A network every server of which agrees on a finalized head at `SLOT`, and whose bootstrap is served; `root` is what they name. */
function beacon (state: { root: string, down: boolean }): ReturnType<typeof vi.fn<(url: string) => Promise<unknown>>> {
  return vi.fn(async (url: string): Promise<unknown> => {
    if (state.down) throw new Error('unreachable')
    if (url.endsWith('/eth/v1/beacon/headers/finalized')) return { data: { root: state.root, header: { message: { slot: String(SLOT) } } } }
    if (url.includes('/blocks/')) return { data: { root: state.root } }
    if (url.includes('/bootstrap/')) return { data: { header: { beacon: { slot: String(SLOT - SLOT % 32) } } } }
    throw new Error(`unexpected ${url}`)
  })
}

function setup (over: Partial<TestnetCheckpointDeps> = {}): { fresh: ReturnType<typeof createTestnetCheckpoints>['fresh'], get: ReturnType<typeof beacon>, state: { root: string, down: boolean }, clock: { ms: number } } {
  const state = { root: ROOT, down: false }
  const get = beacon(state)
  const clock = { ms: (TESTNET_ENDPOINTS.sepolia.genesisSeconds + SLOT * 12 + 60) * 1000 }
  const { fresh } = createTestnetCheckpoints({ enabled: () => true, get, now: () => clock.ms, ...over })
  return { fresh, get, state, clock }
}

describe('the checkpoint a test network\'s light client starts from', () => {
  it('is the one the network\'s beacon servers agree on, counted from that network\'s own first slot', async () => {
    const { fresh, get } = setup()
    expect(await fresh('sepolia')).toBe(ROOT)
    expect(get).toHaveBeenCalledWith(`${TESTNET_ENDPOINTS.sepolia.consensusRpc}/eth/v1/beacon/headers/finalized`)
    expect(get).toHaveBeenCalledWith(`${TESTNET_ENDPOINTS.sepolia.checkpointBeaconApis[1]}/eth/v1/beacon/headers/finalized`)
  })

  it('is a new one at each ask once the last has aged, though the servers answered before', async () => {
    const { fresh, state, clock } = setup()
    expect(await fresh('sepolia')).toBe(ROOT)
    state.root = OTHER
    clock.ms += REUSE_MS
    expect(await fresh('sepolia')).toBe(OTHER)
  })

  it('gives the same one again, asking no server, to an ask that follows within moments, and a new one to the first ask after', async () => {
    const { fresh, get, state, clock } = setup()
    expect(await fresh('sepolia')).toBe(ROOT)
    const asked = get.mock.calls.length
    state.root = OTHER
    clock.ms += REUSE_MS - 1
    expect(await fresh('sepolia')).toBe(ROOT)
    expect(get.mock.calls.length).toBe(asked)
    clock.ms += 1
    expect(await fresh('sepolia')).toBe(OTHER)
  })

  it('shares one attempt among asks that arrive while it is in flight', async () => {
    const { fresh, get } = setup()
    const [a, b] = await Promise.all([fresh('sepolia'), fresh('sepolia')])
    expect(a).toBe(ROOT)
    expect(b).toBe(ROOT)
    expect(get.mock.calls.filter(([url]) => url.endsWith('/headers/finalized'))).toHaveLength(2)
  })

  it('is none when the servers cannot be asked, and none is asked again until the wait after a failure has passed', async () => {
    const { fresh, get, state, clock } = setup()
    state.down = true
    expect(await fresh('sepolia')).toBeUndefined()
    const asked = get.mock.calls.length
    state.down = false
    clock.ms += FAILURE_WAIT.firstMs - 1
    expect(await fresh('sepolia')).toBeUndefined()
    expect(get.mock.calls.length).toBe(asked)
    clock.ms += 1
    expect(await fresh('sepolia')).toBe(ROOT)
  })

  it('is none when the servers disagree, as the config\'s fetch refuses them', async () => {
    const get = vi.fn(async (url: string): Promise<unknown> => {
      const root = url.startsWith(TESTNET_ENDPOINTS.sepolia.consensusRpc) ? ROOT : OTHER
      if (url.endsWith('/eth/v1/beacon/headers/finalized')) return { data: { root, header: { message: { slot: String(SLOT) } } } }
      throw new Error(`unexpected ${url}`)
    })
    const { fresh } = setup({ get })
    expect(await fresh('sepolia')).toBeUndefined()
  })

  it('is none when it is older than a checkpoint may be, whatever the servers say', async () => {
    const { fresh, clock } = setup()
    clock.ms += 15 * 86_400 * 1000
    expect(await fresh('sepolia')).toBeUndefined()
  })

  it('asks the servers of the network named and no other', async () => {
    const { fresh, get } = setup()
    await fresh('hoodi')
    const hosts = new Set(get.mock.calls.map(([url]) => new URL(url).origin))
    expect([...hosts].sort()).toEqual([...TESTNET_ENDPOINTS.hoodi.checkpointBeaconApis].sort())
  })

  it('asks no server, and is none, while test networks are off, the light client is off or this is a test build', async () => {
    let enabled = false
    const { fresh, get } = setup({ enabled: () => enabled })
    expect(await fresh('sepolia')).toBeUndefined()
    expect(await fresh('hoodi')).toBeUndefined()
    expect(get).not.toHaveBeenCalled()
    enabled = true
    expect(await fresh('sepolia')).toBe(ROOT)
  })

  it('is none when the setting is switched off while the servers are being asked', async () => {
    let enabled = true
    const { fresh } = setup({ enabled: () => enabled, get: vi.fn(async (url: string) => { enabled = false; throw new Error(`late ${url}`) }) })
    expect(await fresh('sepolia')).toBeUndefined()
  })

  it('writes one line to the log for each attempt that reached the servers, and none for an ask answered without them', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined)
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { fresh, state, clock } = setup()
    await fresh('sepolia')
    await fresh('sepolia')
    expect(log.mock.calls.map(([line]) => line)).toEqual([`[verifier] fetched a checkpoint for the sepolia light client (${ROOT.slice(0, 12)}, slot ${String(SLOT)})`])
    state.down = true
    clock.ms += REUSE_MS
    await fresh('sepolia')
    await fresh('sepolia')
    expect(error.mock.calls.map(([line]) => line)).toEqual(['[verifier] could not fetch a checkpoint for the sepolia light client: unreachable; it starts from the one it has'])
    vi.restoreAllMocks()
  })

  it('is the release\'s own checkpoint when the servers name a slot older than it, which stays the age bound', async () => {
    const { fresh, get } = setup()
    get.mockImplementation(async (url: string): Promise<unknown> => {
      const slot = sepoliaShipped.slot - 64
      if (url.endsWith('/eth/v1/beacon/headers/finalized')) return { data: { root: ROOT, header: { message: { slot: String(slot) } } } }
      if (url.includes('/blocks/')) return { data: { root: ROOT } }
      return { data: { header: { beacon: { slot: String(slot) } } } }
    })
    expect(await fresh('sepolia')).toBe(sepoliaShipped.root)
  })
})
