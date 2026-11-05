import { describe, expect, it, vi } from 'vitest'
import { CHAIN_PARAMS } from '../../../protocols/verifier-host/chain-params.js'
import { serverAddressProblem } from '../../../protocols/verifier-host/light-client/server-address.js'
import { chooseRunTimeCheckpoint, slotTimestamp } from '../checkpoint.js'
import { NotFoundAnswer } from '../checkpoint-fetch.js'
import { GNOSIS_ENDPOINTS } from '../endpoints.js'
import { createGnosisCheckpoints, fetchGnosisCheckpoint } from '../gnosis-checkpoint.js'
import { FAILURE_WAIT, REUSE_MS } from '../testnet-checkpoints.js'

const GNOSIS = CHAIN_PARAMS.gnosis
const [GBC, PUBLICNODE] = GNOSIS_ENDPOINTS.checkpointBeaconApis
const ROOT = `0x${'ab'.repeat(32)}`
const OTHER = `0x${'cd'.repeat(32)}`
/** The first slot of an epoch of 16 (the finalized head Gnosis's servers gave when the numbers were measured). */
const EPOCH_FIRST = 30_979_472
const AT = (slot: number): number => slotTimestamp(slot, GNOSIS)
const NOW = AT(EPOCH_FIRST + 10) + 160

interface World {
  /** What each server names as the finalized head. */
  head?: (server: string) => { root: string, slot: number }
  /** The block root a server names at a slot; undefined: it has no block there. */
  rootAt?: (server: string, slot: number) => string | undefined
  /** The slot the consensus server's bootstrap of a root has; undefined: it serves none. */
  bootstrap?: (root: string) => number | undefined
  down?: boolean
  seen?: string[]
}

function beacon (world: World = {}): (url: string) => Promise<unknown> {
  const { head = () => ({ root: ROOT, slot: EPOCH_FIRST + 10 }), rootAt = (_server, slot) => slot === EPOCH_FIRST ? ROOT : undefined, bootstrap = (root) => root === ROOT ? EPOCH_FIRST : undefined } = world
  return async (url) => {
    world.seen?.push(url)
    if (world.down === true) throw new Error('unreachable')
    const server = [GBC, PUBLICNODE, 'https://own.example'].find((s) => s !== undefined && url.startsWith(s))
    if (server === undefined) throw new Error(`unexpected ${url}`)
    const path = url.slice(server.length)
    if (path === '/eth/v1/beacon/headers/finalized') {
      const { root, slot } = head(server)
      return { execution_optimistic: false, finalized: true, data: { root, canonical: true, header: { message: { slot: String(slot) } } } }
    }
    if (path.endsWith('/root')) {
      const root = rootAt(server, Number(path.split('/')[5]))
      if (root === undefined) throw new NotFoundAnswer('404')
      return { execution_optimistic: false, data: { root } }
    }
    const slot = bootstrap(path.split('/')[6] ?? '')
    if (slot === undefined) throw new NotFoundAnswer('404')
    return { data: { header: { beacon: { slot: String(slot) } } } }
  }
}

describe('Gnosis Chain\'s parameters', () => {
  it('counts a slot from its first slot, five seconds each', () => {
    expect(slotTimestamp(0, GNOSIS)).toBe(1_638_993_340)
    // A head block of the live chain, and the first slot of the epoch Shanghai was scheduled at, both as measured.
    expect(slotTimestamp(30_979_527, GNOSIS)).toBe(1_793_890_975)
    expect(slotTimestamp(648_704 * 16, GNOSIS)).toBe(1_690_889_660)
  })

  it('bounds a checkpoint by ten hours, and ships none', () => {
    expect(GNOSIS.maxCheckpointAgeSeconds).toBe(10 * 60 * 60)
    expect(GNOSIS.slotsPerEpoch).toBe(16)
    expect(GNOSIS.checkpointShipped).toBe(false)
  })
})

describe('fetching the checkpoint Gnosis Chain starts from', () => {
  it('is the block at the first slot of the newest finalized epoch, an epoch being sixteen slots, with the time of a slot of five seconds', async () => {
    const outcome = await fetchGnosisCheckpoint(beacon(), NOW)
    expect(outcome).toEqual({ ok: true, checkpoint: { root: ROOT, slot: EPOCH_FIRST, timestamp: AT(EPOCH_FIRST), servers: [GBC, PUBLICNODE] } })
  })

  it('asks both default servers for the finalized head, and the first alone for the bootstrap', async () => {
    const seen: string[] = []
    await fetchGnosisCheckpoint(beacon({ seen }), NOW)
    expect(seen).toContain(`${GBC}/eth/v1/beacon/headers/finalized`)
    expect(seen).toContain(`${PUBLICNODE}/eth/v1/beacon/headers/finalized`)
    expect(seen.filter((url) => url.includes('/bootstrap/'))).toEqual([`${GBC}/eth/v1/beacon/light_client/bootstrap/${ROOT}`])
  })

  it('goes back by an epoch of sixteen slots when the newest epoch\'s first block has no bootstrap', async () => {
    const outcome = await fetchGnosisCheckpoint(beacon({ rootAt: (_s, slot) => slot === EPOCH_FIRST - 16 ? ROOT : undefined, bootstrap: () => EPOCH_FIRST - 16 }), NOW)
    expect(outcome).toMatchObject({ ok: true, checkpoint: { slot: EPOCH_FIRST - 16, timestamp: AT(EPOCH_FIRST - 16) } })
  })

  it('refuses a finalized head the two servers disagree on', async () => {
    const outcome = await fetchGnosisCheckpoint(beacon({ head: (server) => server === GBC ? { root: ROOT, slot: EPOCH_FIRST } : { root: OTHER, slot: EPOCH_FIRST } }), NOW)
    expect(outcome).toEqual({ ok: false, problem: 'disagree' })
  })

  it('refuses a block root the two servers disagree on at the slot', async () => {
    const outcome = await fetchGnosisCheckpoint(beacon({ rootAt: (server, slot) => slot === EPOCH_FIRST ? (server === PUBLICNODE ? OTHER : ROOT) : undefined }), NOW)
    expect(outcome).toEqual({ ok: false, problem: 'disagree' })
  })

  it('refuses when either server cannot be asked', async () => {
    expect(await fetchGnosisCheckpoint(beacon({ down: true }), NOW)).toEqual({ ok: false, problem: 'unreachable' })
  })

  it('takes a head that is exactly ten hours old and refuses one a second older', async () => {
    const head = { head: () => ({ root: ROOT, slot: EPOCH_FIRST }) }
    expect((await fetchGnosisCheckpoint(beacon(head), AT(EPOCH_FIRST) + 36_000)).ok).toBe(true)
    expect(await fetchGnosisCheckpoint(beacon(head), AT(EPOCH_FIRST) + 36_001)).toEqual({ ok: false, problem: 'too-old' })
  })

  it('refuses the epoch\'s block, though the head is young, once that block is past ten hours', async () => {
    const outcome = await fetchGnosisCheckpoint(beacon({ head: () => ({ root: ROOT, slot: EPOCH_FIRST + 15 }) }), AT(EPOCH_FIRST) + 36_001)
    expect(outcome).toEqual({ ok: false, problem: 'too-old' })
  })

  it('refuses a head dated after this computer\'s clock by more than the tolerance', async () => {
    expect(await fetchGnosisCheckpoint(beacon(), AT(EPOCH_FIRST + 10) - 16 * 60)).toEqual({ ok: false, problem: 'future' })
  })

  it('asks the person\'s own beacon server for the block root and the bootstrap, and it must agree with the two that vouch', async () => {
    const own = 'https://own.example'
    const seen: string[] = []
    const agreed = await fetchGnosisCheckpoint(beacon({ seen }), NOW, own)
    expect(agreed).toMatchObject({ ok: true, checkpoint: { root: ROOT, servers: [own, GBC, PUBLICNODE] } })
    expect(seen.filter((url) => url.includes('/bootstrap/'))).toEqual([`${own}/eth/v1/beacon/light_client/bootstrap/${ROOT}`])
    expect(seen).not.toContain(`${own}/eth/v1/beacon/headers/finalized`)
    const disagreed = await fetchGnosisCheckpoint(beacon({ rootAt: (server, slot) => slot === EPOCH_FIRST ? (server === own ? OTHER : ROOT) : undefined, bootstrap: () => EPOCH_FIRST }), NOW, own)
    expect(disagreed).toEqual({ ok: false, problem: 'disagree' })
  })
})

describe('choosing among what was fetched', () => {
  const fetched = { root: ROOT, timestamp: AT(EPOCH_FIRST), fetchedFrom: [GBC, PUBLICNODE] }

  it('takes the fetched checkpoint while it is within ten hours, and says it was fetched', () => {
    expect(chooseRunTimeCheckpoint(fetched, AT(EPOCH_FIRST) + 36_000, GNOSIS.maxCheckpointAgeSeconds)).toEqual({ ok: true, checkpoint: { root: ROOT, timestamp: AT(EPOCH_FIRST) }, source: 'fetched', ageSeconds: 36_000, fetchedFrom: [GBC, PUBLICNODE] })
  })

  it('refuses it a second later: nothing is shipped to fall back on', () => {
    expect(chooseRunTimeCheckpoint(fetched, AT(EPOCH_FIRST) + 36_001, GNOSIS.maxCheckpointAgeSeconds)).toMatchObject({ ok: false, problem: 'too-old', source: 'fetched', ageSeconds: 36_001 })
  })

  it('refuses it when this computer\'s clock is behind it, and when the beacon server would not bootstrap it', () => {
    expect(chooseRunTimeCheckpoint(fetched, AT(EPOCH_FIRST) - 16 * 60, GNOSIS.maxCheckpointAgeSeconds)).toEqual({ ok: false, problem: 'clock-behind' })
    expect(chooseRunTimeCheckpoint(fetched, AT(EPOCH_FIRST) + 60, GNOSIS.maxCheckpointAgeSeconds, new Set([ROOT]))).toMatchObject({ ok: false, problem: 'not-served' })
  })
})

describe('the checkpoint a Gnosis light client is given as it starts', () => {
  function setup (world: World = {}, over: Partial<Parameters<typeof createGnosisCheckpoints>[0]> = {}): { fresh: () => Promise<string | undefined>, clock: { ms: number }, get: ReturnType<typeof vi.fn<(url: string) => Promise<unknown>>>, world: World } {
    const clock = { ms: NOW * 1000 }
    const get = vi.fn(async (url: string) => await beacon(world)(url))
    const { fresh } = createGnosisCheckpoints({ enabled: () => true, get, now: () => clock.ms, ...over })
    return { fresh, clock, get, world }
  }

  it('is the root Orivon\'s two servers agree on', async () => {
    expect(await setup().fresh()).toBe(ROOT)
  })

  it('is none, and asks no server, while nothing needs Gnosis', async () => {
    const { fresh, get } = setup({}, { enabled: () => false })
    expect(await fresh()).toBeUndefined()
    expect(get).not.toHaveBeenCalled()
  })

  it('gives the same root again within moments, asking no server, and a new one to the first ask after', async () => {
    const world: World = {}
    const { fresh, get, clock } = setup(world)
    expect(await fresh()).toBe(ROOT)
    const asked = get.mock.calls.length
    world.head = () => ({ root: OTHER, slot: EPOCH_FIRST })
    world.rootAt = (_s, slot) => slot === EPOCH_FIRST ? OTHER : undefined
    world.bootstrap = () => EPOCH_FIRST
    clock.ms += REUSE_MS - 1
    expect(await fresh()).toBe(ROOT)
    expect(get.mock.calls.length).toBe(asked)
    clock.ms += 1
    expect(await fresh()).toBe(OTHER)
  })

  it('is none when the servers disagree or cannot be asked, and waits before it asks them again', async () => {
    const world: World = { down: true }
    const { fresh, get, clock } = setup(world)
    expect(await fresh()).toBeUndefined()
    const asked = get.mock.calls.length
    world.down = false
    clock.ms += FAILURE_WAIT.firstMs - 1
    expect(await fresh()).toBeUndefined()
    expect(get.mock.calls.length).toBe(asked)
    clock.ms += 1
    expect(await fresh()).toBe(ROOT)
  })

  it('is never a root past ten hours, though the servers are reachable and agree', async () => {
    const { fresh } = setup({ head: () => ({ root: ROOT, slot: EPOCH_FIRST - 16 * 3000 }), rootAt: (_s, slot) => slot === EPOCH_FIRST - 16 * 3000 ? ROOT : undefined, bootstrap: () => EPOCH_FIRST - 16 * 3000 })
    expect(await fresh()).toBeUndefined()
  })

  it('asks again at once, forgetting the wait after a failure, when the person names another beacon server', async () => {
    const world: World = { down: true }
    let own: string | undefined
    const { fresh, get } = setup(world, { consensusRpc: () => own ?? GNOSIS_ENDPOINTS.consensusRpc })
    expect(await fresh()).toBeUndefined()
    world.down = false
    own = 'https://own.example'
    expect(await fresh()).toBe(ROOT)
    expect(get).toHaveBeenCalledWith(`https://own.example/eth/v1/beacon/light_client/bootstrap/${ROOT}`)
  })

  it('leaves the servers\' addresses out of what it prints', async () => {
    const lines: string[] = []
    const log = vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(line) })
    const error = vi.spyOn(console, 'error').mockImplementation((line: string) => { lines.push(line) })
    try {
      await setup().fresh()
      await setup({ down: true }).fresh()
    } finally {
      log.mockRestore()
      error.mockRestore()
    }
    expect(lines).toHaveLength(2)
    for (const line of lines) expect(line).not.toMatch(/https?:/)
  })
})

describe('Gnosis Chain\'s default servers', () => {
  it('ask the Gnosis consensus server first, then publicnode\'s, and vouch for the checkpoint with those two', () => {
    expect(GNOSIS_ENDPOINTS.consensusRpc).toBe('https://rpc-gbc.gnosischain.com')
    expect(GNOSIS_ENDPOINTS.checkpointBeaconApis).toEqual(['https://rpc-gbc.gnosischain.com', 'https://gnosis-beacon-api.publicnode.com'])
    expect(GNOSIS_ENDPOINTS.checkpointBeaconApis[0]).toBe(GNOSIS_ENDPOINTS.consensusRpc)
  })

  it('ask the execution server with the widest proof window first', () => {
    expect(GNOSIS_ENDPOINTS.executionRpcs).toEqual(['https://gnosis-rpc.publicnode.com', 'https://rpc.gnosischain.com', 'https://rpc.gnosis.gateway.fm'])
  })

  it('are addresses a person could name themselves: https on the internet, no key, no query', () => {
    for (const address of GNOSIS_ENDPOINTS.executionRpcs) expect(serverAddressProblem(address, 'execution'), address).toBeUndefined()
    for (const address of [GNOSIS_ENDPOINTS.consensusRpc, ...GNOSIS_ENDPOINTS.checkpointBeaconApis]) expect(serverAddressProblem(address, 'beacon'), address).toBeUndefined()
  })
})
