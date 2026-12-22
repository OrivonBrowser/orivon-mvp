import { describe, expect, it } from 'vitest'
import { CHAIN_PARAMS } from '../chain-params.js'
import { slotTimestamp } from '../checkpoint.js'
import { GNOSIS_ENDPOINTS } from '../endpoints.js'
import { gnosisCheckpoints } from '../gnosis-checkpoints.js'
import type { GnosisCheckpointDeps } from '../gnosis-checkpoints.js'

const CHAIN = CHAIN_PARAMS.gnosis
/** The first slot of an epoch, so the checkpoint the walk finds is the finalized header's own slot. */
const SLOT = 1_600_000
const TIME_OF_SLOT_MS = slotTimestamp(SLOT, CHAIN) * 1000
const HOUR_MS = 60 * 60 * 1000
const root = (digit: string): string => `0x${digit.repeat(64)}`
const ORIVON = [...GNOSIS_ENDPOINTS.checkpointBeaconApis]
const OWN = 'https://beacon.example.com/secret-key'

/** What one beacon server answers: the finalized header and the block at the epoch's first slot, with its bootstrap; `down` answers every request with a failure. */
interface Beacon { readonly finalized?: string, readonly block?: string, readonly down?: boolean, readonly finalizedFlag?: boolean }

/** A `fetch` that plays the beacon servers by address, and the addresses it was asked. */
function beacons (servers: Readonly<Record<string, Beacon>>): { readonly fetch: GnosisCheckpointDeps['fetch'], readonly asked: string[] } {
  const asked: string[] = []
  const json = (body: unknown): Response => new Response(JSON.stringify(body), { status: 200 })
  const fetch: GnosisCheckpointDeps['fetch'] = async (url) => {
    asked.push(url)
    const server = Object.keys(servers).find((address) => url.startsWith(address))
    const beacon = server === undefined ? undefined : servers[server]
    if (server === undefined || beacon === undefined || beacon.down === true) return new Response('{}', { status: 503 })
    const path = url.slice(server.length)
    if (path === '/eth/v1/beacon/headers/finalized') return json({ data: { root: beacon.finalized ?? root('a'), canonical: true, header: { message: { slot: String(SLOT) } } }, finalized: beacon.finalizedFlag ?? true, execution_optimistic: false })
    if (path === `/eth/v1/beacon/headers/${String(SLOT)}`) return json({ data: { root: beacon.block ?? root('a'), canonical: true, header: { message: { slot: String(SLOT) } } }, finalized: beacon.finalizedFlag ?? true, execution_optimistic: false })
    if (path === `/eth/v1/beacon/blocks/${String(SLOT)}/root`) return json({ data: { root: beacon.block ?? root('a') }, execution_optimistic: false })
    if (path.startsWith('/eth/v1/beacon/light_client/bootstrap/')) return json({ data: { header: { beacon: { slot: String(SLOT) } } } })
    return new Response('{}', { status: 404 })
  }
  return { fetch, asked }
}

const both = (beacon: Beacon = {}): Record<string, Beacon> => Object.fromEntries(ORIVON.map((address) => [address, beacon]))

function clock (at: number): { now: () => number, set: (value: number) => void, advance: (ms: number) => void } {
  let current = at
  return { now: () => current, set: (value) => { current = value }, advance: (ms) => { current += ms } }
}

const servers = (checkpointBeaconApis: readonly string[], sole = false): ReturnType<GnosisCheckpointDeps['servers']> =>
  ({ executionRpcs: GNOSIS_ENDPOINTS.executionRpcs, consensusRpc: checkpointBeaconApis[0] ?? '', checkpointBeaconApis, ...(sole ? { sole: true } : {}) })

describe('the checkpoint Gnosis Chain\'s client starts from (T30)', () => {
  it('starts from the root Orivon\'s two beacon servers agree on, asking the first for the bootstrap', async () => {
    const world = beacons(both())
    const time = clock(TIME_OF_SLOT_MS + 10 * 60_000)
    const source = gnosisCheckpoints({ fetch: world.fetch, now: time.now, servers: () => servers(ORIVON) })
    expect(await source.start()).toBe(root('a'))
    for (const address of ORIVON) expect(world.asked.some((url) => url.startsWith(address) && url.endsWith('/headers/finalized')), `${address} was not asked for its finalized header`).toBe(true)
    expect(world.asked.filter((url) => url.includes('/light_client/bootstrap/')).every((url) => url.startsWith(ORIVON[0] as string))).toBe(true)
  })

  it('refuses to start when the two servers name different roots, or one of them fails to answer', async () => {
    for (const second of [{ finalized: root('b') }, { block: root('b') }, { down: true }]) {
      const world = beacons({ [ORIVON[0] as string]: {}, [ORIVON[1] as string]: second })
      const source = gnosisCheckpoints({ fetch: world.fetch, now: clock(TIME_OF_SLOT_MS + 10 * 60_000).now, servers: () => servers(ORIVON) })
      await expect(source.start(), JSON.stringify(second)).rejects.toMatchObject({ failure: 'unavailable' })
      expect(await source.renew()).toBeUndefined()
    }
  })

  it('needs two servers: one of Orivon\'s alone gives nothing, however well it answers', async () => {
    const world = beacons(both())
    const source = gnosisCheckpoints({ fetch: world.fetch, now: clock(TIME_OF_SLOT_MS + 10 * 60_000).now, servers: () => servers([ORIVON[0] as string]) })
    await expect(source.start()).rejects.toMatchObject({ failure: 'unavailable' })
    expect(world.asked).toEqual([])
  })

  it('takes the person\'s own server alone as the voice, and asks no other', async () => {
    const world = beacons({ ...both(), [OWN]: { finalized: root('c'), block: root('c'), finalizedFlag: false } })
    const source = gnosisCheckpoints({ fetch: world.fetch, now: clock(TIME_OF_SLOT_MS + 10 * 60_000).now, servers: () => servers([OWN], true) })
    expect(await source.start()).toBe(root('c'))
    expect(world.asked.length).toBeGreaterThan(0)
    expect(world.asked.every((url) => url.startsWith(OWN)), world.asked.join(' ')).toBe(true)
  })

  it('never falls back to Orivon\'s servers when the person\'s own fails', async () => {
    const world = beacons({ ...both(), [OWN]: { down: true } })
    const source = gnosisCheckpoints({ fetch: world.fetch, now: clock(TIME_OF_SLOT_MS + 10 * 60_000).now, servers: () => servers([OWN], true) })
    await expect(source.start()).rejects.toMatchObject({ failure: 'unavailable' })
    expect(world.asked.every((url) => url.startsWith(OWN))).toBe(true)
  })

  it('starts from a root at most ten hours old and from none older', async () => {
    expect(CHAIN.maxCheckpointAgeSeconds).toBe(10 * 60 * 60)
    const young = beacons(both())
    expect(await gnosisCheckpoints({ fetch: young.fetch, now: clock(TIME_OF_SLOT_MS + 10 * HOUR_MS - 1000).now, servers: () => servers(ORIVON) }).start()).toBe(root('a'))
    const old = beacons(both())
    const source = gnosisCheckpoints({ fetch: old.fetch, now: clock(TIME_OF_SLOT_MS + 10 * HOUR_MS + 1000).now, servers: () => servers(ORIVON) })
    await expect(source.start()).rejects.toMatchObject({ failure: 'unavailable' })
    expect(await source.renew()).toBeUndefined()
  })

  it('gives the root it has fetched to a client that asks again within seconds, and asks the servers again after that', async () => {
    const world = beacons(both())
    const time = clock(TIME_OF_SLOT_MS)
    const source = gnosisCheckpoints({ fetch: world.fetch, now: time.now, servers: () => servers(ORIVON) })
    await source.start()
    const asks = world.asked.length
    time.advance(4_000)
    expect(await source.renew()).toBe(root('a'))
    expect(world.asked.length, 'a client that retries cost the servers an attempt each time').toBe(asks)
    time.advance(2_000)
    expect(await source.renew()).toBe(root('a'))
    expect(world.asked.length).toBeGreaterThan(asks)
  })

  describe('after a failed attempt', () => {
    const attempts = (asked: readonly string[]): number => asked.filter((url) => url.endsWith('/headers/finalized') && url.startsWith(ORIVON[0] as string)).length

    it('asks no server again until the wait has passed, and the wait doubles to a longest of a minute', async () => {
      const world = beacons(both({ down: true }))
      const time = clock(TIME_OF_SLOT_MS)
      const source = gnosisCheckpoints({ fetch: world.fetch, now: time.now, servers: () => servers(ORIVON) })
      expect(await source.renew()).toBeUndefined()
      expect(attempts(world.asked)).toBe(1)
      // The first wait is ten seconds.
      time.advance(9_000)
      expect(await source.renew()).toBeUndefined()
      expect(attempts(world.asked), 'asked again within the first wait').toBe(1)
      time.advance(1_000)
      await source.renew()
      expect(attempts(world.asked)).toBe(2)
      // The second is twenty, the third forty, and then no more than sixty.
      for (const [wait, expected] of [[20_000, 3], [40_000, 4], [60_000, 5], [60_000, 6]] as const) {
        time.advance(wait - 1)
        await source.renew()
        expect(attempts(world.asked), `asked before ${String(wait)} ms had passed`).toBe(expected - 1)
        time.advance(1)
        await source.renew()
        expect(attempts(world.asked), `not asked after ${String(wait)} ms`).toBe(expected)
      }
    })

    it('forgets the failures and the wait when the servers change, and asks the new ones at once', async () => {
      const own = 'https://other.example.com/key'
      const world = beacons({ ...both({ down: true }), [own]: { finalized: root('d'), block: root('d') } })
      const time = clock(TIME_OF_SLOT_MS)
      let asking = servers(ORIVON)
      const source = gnosisCheckpoints({ fetch: world.fetch, now: time.now, servers: () => asking })
      expect(await source.renew()).toBeUndefined()
      time.advance(1_000)
      expect(await source.renew(), 'still within the wait of the servers that failed').toBeUndefined()
      asking = servers([own], true)
      expect(await source.renew(), 'the new servers were held to the old ones\' wait').toBe(root('d'))
    })

    it('does not give a root fetched from the earlier servers to the new ones', async () => {
      const other = 'https://other.example.com/key'
      const world = beacons({ ...both(), [other]: { finalized: root('e'), block: root('e') } })
      const time = clock(TIME_OF_SLOT_MS)
      let asking = servers(ORIVON)
      const source = gnosisCheckpoints({ fetch: world.fetch, now: time.now, servers: () => asking })
      expect(await source.renew()).toBe(root('a'))
      time.advance(1_000)
      asking = servers([other], true)
      expect(await source.renew()).toBe(root('e'))
    })
  })

  it('keeps nothing between starts and reads no checkpoint', () => {
    const source = gnosisCheckpoints({ fetch: beacons(both()).fetch, now: clock(TIME_OF_SLOT_MS).now, servers: () => servers(ORIVON) })
    expect(source.reading()).toEqual({ ok: false, problem: 'none-kept', asked: ORIVON })
  })
})
