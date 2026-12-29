import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { startHeliosLightClient } from '../light-client/light-client.js'
import { NoRecentCheckpoint } from '../light-client/helios-errors.js'
import { DIRECT_LIGHT_CLIENT_PACE, lightClientPaceOn } from '../light-client/pace.js'
import type { LightClientPace } from '../light-client/pace.js'
import { RouteMeter, TUNNEL_PROFILE } from '../../../../protocols/route-pace.js'
import type { LightClientReport, LightClientConfig } from '../light-client/protocol.js'
import mainnetShipped from '../mainnet-checkpoint.json'
import sepoliaShipped from '../sepolia-checkpoint.json'
import { MAINNET_GENESIS_SECONDS, SECONDS_PER_SLOT } from '../checkpoint.js'
import { FIRST_BACKOFF_MS } from '../checkpoint-fetch.js'
import { createChainSource } from '../chain-source.js'
import { storedCheckpoints } from '../checkpoints.js'
import { ServersWaiting, effectiveServers } from '../servers.js'
import type { ServerSettings } from '../servers.js'
import { ETHEREUM_ENDPOINTS } from '../endpoints.js'
import type { ServerNotes } from '../server-report.js'

const SHIPPED = mainnetShipped as { root: string, timestamp: number }
const NOW = (SHIPPED.timestamp + 60 * 60) * 1000
const HEX_ROOT = `0x${'ab'.repeat(32)}`

function memory (): Pick<Storage, 'getItem' | 'setItem'> & { readonly values: Map<string, string> } {
  const values = new Map<string, string>()
  return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value) } }
}

interface Started { config: LightClientConfig, report: (message: LightClientReport) => void, renewal: (() => Promise<string | undefined>) | undefined, requests: string[], stopped: number, pace: LightClientPace, fetch: (url: string) => Promise<Response> }

function standIn (): { start: typeof startHeliosLightClient, started: Started[] } {
  const started: Started[] = []
  const start = ((config: LightClientConfig, fetch: Started['fetch'], report: (message: LightClientReport) => void, _route?: unknown, pace?: LightClientPace, renewal?: () => Promise<string | undefined>) => {
    const entry: Started = { config, report, renewal, requests: [], stopped: 0, pace: pace as LightClientPace, fetch }
    started.push(entry)
    return {
      provider: { request: async (args: { method: string }) => { entry.requests.push(args.method); return '0x1' } },
      serverReads: { request: async () => '0x2' },
      status: () => ({ state: 'off' as const }),
      stop: async () => { entry.stopped++ }
    }
  }) as unknown as typeof startHeliosLightClient
  return { start, started }
}

const never = async (): Promise<Response> => { throw new TypeError('no network in this test') }

describe('the source of one network in the page', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('starts nothing until the first call, and then starts one client from the checkpoint the release ships, with Orivon\'s servers', async () => {
    const { start, started } = standIn()
    const source = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start })
    expect(started).toEqual([])
    expect(source.status()).toEqual({ state: 'starting' })
    await source.provider.request({ method: 'eth_blockNumber' })
    await source.provider.request({ method: 'eth_chainId' })
    expect(started).toHaveLength(1)
    expect(started[0]?.config).toMatchObject({ checkpoint: SHIPPED.root, consensusRpc: expect.stringMatching(/^https:\/\//) as string })
    expect(started[0]?.config.network).toBeUndefined()
    expect(started[0]?.config.executionRpcs.every((server) => server.startsWith('https://'))).toBe(true)
    expect(started[0]?.requests).toEqual(['eth_blockNumber', 'eth_chainId'])
  })

  it('waits as long as the route needs on a tunnel, and as on a direct connection without one', async () => {
    for (const [route, expected] of [[undefined, DIRECT_LIGHT_CLIENT_PACE], [new RouteMeter(TUNNEL_PROFILE), lightClientPaceOn(new RouteMeter(TUNNEL_PROFILE))]] as const) {
      const { start, started } = standIn()
      const source = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start, ...(route === undefined ? {} : { route: async () => route }) })
      await source.provider.request({ method: 'eth_blockNumber' })
      expect(started[0]?.pace).toEqual({ ...expected, startAfterMs: 0 })
    }
  })

  it('keeps the client of a newer start when an older one that was given back fails late', async () => {
    const { start, started } = standIn()
    let refuse: ((error: Error) => void) | undefined
    let asked = 0
    const servers = async (): Promise<never> => { if (asked++ === 0) await new Promise((_resolve, reject) => { refuse = reject }); return undefined as never }
    const source = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start, servers })
    const first = source.provider.request({ method: 'eth_blockNumber' }).catch(() => 'failed')
    await vi.advanceTimersByTimeAsync(0)
    source.release()
    await source.provider.request({ method: 'eth_blockNumber' })
    refuse?.(new Error('the first start failed'))
    expect(await first).toBe('failed')
    await source.provider.request({ method: 'eth_chainId' })
    expect(started).toHaveLength(1)
  })

  it('gives the client a fetch that reaches its servers alone and follows no redirect of theirs', async () => {
    const { start, started } = standIn()
    const answered: string[] = []
    const source = createChainSource({ network: 'mainnet', store: storedCheckpoints(memory()), now: () => NOW, start, fetch: async (url) => { answered.push(url); return url.endsWith('/moved') ? new Response(null, { status: 302, headers: { location: 'https://elsewhere.example/' } }) : new Response('{}') } })
    await source.provider.request({ method: 'eth_blockNumber' })
    const server = started[0]?.config.executionRpcs[0] as string
    const fetch = started[0]?.fetch as Started['fetch']
    await expect(fetch(server)).resolves.toMatchObject({ status: 200 })
    await expect(fetch(`${new URL(server).origin}/moved`)).rejects.toThrow('redirect')
    await expect(fetch('https://elsewhere.example/')).rejects.toThrow('may not reach')
    expect(answered).toHaveLength(2)
  })

  it('tells what the client reports of itself, and that it is off once it is given back', async () => {
    const { start, started } = standIn()
    const states: string[] = []
    const source = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start, onState: (state) => { states.push(state.state) } })
    await source.provider.request({ method: 'eth_blockNumber' })
    started[0]?.report({ type: 'status', status: { state: 'failed', reason: 'no server answered', retryAt: undefined } })
    started[0]?.report({ type: 'status', status: { state: 'synced', block: 1, at: 0 } })
    source.release()
    expect(states).toEqual(['failed', 'synced', 'off'])
  })

  it('tells the report\'s facts each state of the client and the counts its servers gave, with whose they are', async () => {
    const { start, started } = standIn()
    const told: unknown[] = []
    const facts = {
      state: (state: { state: string }) => { told.push(state.state) },
      client: (own: unknown) => { told.push(own); return (counts: unknown) => { told.push(counts) } },
      checkpointServer: () => {},
      lead: () => {},
      changed: () => {}
    }
    const source = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start, facts })
    await source.provider.request({ method: 'eth_blockNumber' })
    started[0]?.report({ type: 'status', status: { state: 'synced', block: 1, at: 0 } })
    started[0]?.report({ type: 'eth-servers', servers: [] })
    source.release()
    expect(told).toEqual([{ execution: false, consensus: false }, 'synced', [], 'off'])
  })

  it('keeps the newest checkpoint the client reports, and starts the next client from it', async () => {
    const { start, started } = standIn()
    const store = storedCheckpoints(memory())
    const source = createChainSource({ network: 'mainnet', fetch: never, store, now: () => NOW, start, idleMs: 1000 })
    await source.provider.request({ method: 'eth_blockNumber' })
    started[0]?.report({ type: 'checkpoint', root: HEX_ROOT, timestamp: SHIPPED.timestamp + 1800 })
    await vi.advanceTimersByTimeAsync(1500)
    await source.provider.request({ method: 'eth_blockNumber' })
    expect(started).toHaveLength(2)
    expect(started[1]?.config.checkpoint).toBe(HEX_ROOT)
  })

  it('gives the client back after it has been idle, and starts another at the next call', async () => {
    const { start, started } = standIn()
    const source = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start, idleMs: 1000 })
    await source.provider.request({ method: 'eth_blockNumber' })
    await vi.advanceTimersByTimeAsync(900)
    await source.provider.request({ method: 'eth_blockNumber' })
    await vi.advanceTimersByTimeAsync(900)
    expect(started[0]?.stopped).toBe(0)
    await vi.advanceTimersByTimeAsync(200)
    expect(started[0]?.stopped).toBe(1)
    expect(source.status()).toEqual({ state: 'off' })
    await source.servers?.request({ method: 'eth_getLogs' })
    expect(started).toHaveLength(2)
  })

  it('reports the state its client reports', async () => {
    const { start, started } = standIn()
    const source = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start })
    await source.provider.request({ method: 'eth_blockNumber' })
    started[0]?.report({ type: 'status', status: { state: 'synced', block: 7, at: 1 } })
    expect(source.status()).toEqual({ state: 'synced', block: 7, at: 1 })
  })

  it('does not start a client when no checkpoint is recent and none can be fetched, says why, and tries again at the next call', async () => {
    const { start, started } = standIn()
    const late = (SHIPPED.timestamp + 365 * 24 * 3600) * 1000
    const source = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => late, start })
    await expect(source.provider.request({ method: 'eth_blockNumber' })).rejects.toThrow(/checkpoint/)
    expect(started).toEqual([])
    await expect(source.provider.request({ method: 'eth_blockNumber' })).rejects.toThrow(/checkpoint/)
  })

  it('asks the beacon servers once per back-off when no checkpoint is recent and they are all down, however often a page asks', async () => {
    const { start, started } = standIn()
    let asked = 0
    const fetch = async (): Promise<Response> => { asked += 1; throw new TypeError('no beacon server answers') }
    let clock = (SHIPPED.timestamp + 365 * 24 * 3600) * 1000
    const source = createChainSource({ network: 'mainnet', fetch, store: storedCheckpoints(memory()), now: () => clock, start })
    await expect(source.provider.request({ method: 'eth_blockNumber' })).rejects.toThrow(/checkpoint/)
    const firstRound = asked
    expect(firstRound).toBeGreaterThan(0)
    // A page that polls every second inside the wait after the first failure sends nothing more.
    for (let second = 0; second < 9; second += 1) {
      clock += 1000
      await expect(source.provider.request({ method: 'eth_blockNumber' })).rejects.toThrow(/checkpoint/)
    }
    expect(asked).toBe(firstRound)
    // The wait over, one more round, and again none until the next wait, which is longer.
    clock += FIRST_BACKOFF_MS - 9_000
    await expect(source.provider.request({ method: 'eth_blockNumber' })).rejects.toThrow(/checkpoint/)
    expect(asked).toBe(firstRound * 2)
    await expect(source.provider.request({ method: 'eth_blockNumber' })).rejects.toThrow(/checkpoint/)
    expect(asked).toBe(firstRound * 2)
    expect(started).toEqual([])
  })

  it('asks the servers the person just chose at once, whatever wait the servers before them left', async () => {
    const { start, started } = standIn()
    const asked: string[] = []
    const fetch = async (url: string): Promise<Response> => { asked.push(url); throw new TypeError('no beacon server answers') }
    const clock = (SHIPPED.timestamp + 365 * 24 * 3600) * 1000
    let settings: ServerSettings = { choice: 'orivon', rpcs: '', beacon: '', pending: [] }
    const source = createChainSource({ network: 'mainnet', fetch, store: storedCheckpoints(memory()), now: () => clock, start, servers: async () => effectiveServers(settings, ETHEREUM_ENDPOINTS) })
    await expect(source.provider.request({ method: 'eth_blockNumber' })).rejects.toThrow(/checkpoint/)
    const before = asked.length
    await expect(source.provider.request({ method: 'eth_blockNumber' })).rejects.toThrow(/checkpoint/)
    expect(asked.length).toBe(before)
    settings = { choice: 'custom', rpcs: 'https://rpc.example.com/key', beacon: 'https://beacon.example.com', pending: [] }
    await expect(source.provider.request({ method: 'eth_blockNumber' })).rejects.toThrow(/checkpoint/)
    expect(asked.length).toBeGreaterThan(before)
    expect(asked.slice(before).every((url) => url.startsWith('https://beacon.example.com'))).toBe(true)
    expect(started).toEqual([])
  })

  it('ends the wait of a failed checkpoint fetch when the person asks for a page, at most once in ten seconds, and never for another read', async () => {
    let asked = 0
    const fetch = async (): Promise<Response> => { asked += 1; throw new TypeError('no beacon server answers') }
    let clock = NOW + 30 * 24 * 60 * 60 * 1000
    let person = false
    const source = createChainSource({ network: 'mainnet', fetch, store: storedCheckpoints(memory()), now: () => clock, start: standIn().start, asked: async () => { const now = person; person = false; return now } })
    const read = async (): Promise<unknown> => await source.provider.request({ method: 'eth_blockNumber' }).catch((error: unknown) => error)
    await read()
    const once = asked
    expect(once).toBeGreaterThan(0)
    clock += 5_000
    person = true
    await read()
    expect(asked, 'within ten seconds of the attempt').toBe(once)
    clock += 6_000
    await read()
    expect(asked, 'a read nobody asked for, past the first wait of ten seconds').toBeGreaterThan(once)
    const twice = asked
    clock += 15_000
    await read()
    expect(asked, 'a background read within the second wait').toBe(twice)
    person = true
    await read()
    expect(asked, 'the person asked').toBeGreaterThan(twice)
  })

  it('ends the wait of a failed checkpoint fetch at once when the person signed in to the proxy, however recent the attempt', async () => {
    let asked = 0
    const fetch = async (): Promise<Response> => { asked += 1; throw new TypeError('no beacon server answers') }
    let signed = false
    const source = createChainSource({ network: 'mainnet', fetch, store: storedCheckpoints(memory()), now: () => NOW + 30 * 24 * 60 * 60 * 1000, start: standIn().start, signedIn: async () => { const now = signed; signed = false; return now } })
    const read = async (): Promise<unknown> => await source.provider.request({ method: 'eth_blockNumber' }).catch((error: unknown) => error)
    await read()
    const once = asked
    await read()
    expect(asked, 'no sign-in, and the wait stands').toBe(once)
    signed = true
    await read()
    expect(asked).toBeGreaterThan(once)
  })

  it('tells a client that failed to start to try at once after a sign-in', async () => {
    const stand = standIn()
    let retried = 0
    const start = ((...args: Parameters<typeof startHeliosLightClient>) => ({ ...stand.start(...args), retryNow: () => { retried++ } })) as typeof startHeliosLightClient
    let signed = false
    const source = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start, signedIn: async () => { const now = signed; signed = false; return now } })
    await source.provider.request({ method: 'eth_blockNumber' })
    stand.started[0]!.report({ type: 'status', status: { state: 'failed', reason: 'the server did not answer', retryAt: undefined } })
    await source.provider.request({ method: 'eth_blockNumber' })
    expect(retried).toBe(0)
    signed = true
    await source.provider.request({ method: 'eth_blockNumber' })
    await vi.advanceTimersByTimeAsync(0)
    expect(retried).toBe(1)
  })

  it('asks again at once when the person names only an Ethereum server of their own, whose clock may settle what the beacon servers could not', async () => {
    const { start } = standIn()
    const asked: string[] = []
    const fetch = async (url: string): Promise<Response> => { asked.push(url); throw new TypeError('no beacon server answers') }
    const clock = (SHIPPED.timestamp + 365 * 24 * 3600) * 1000
    let settings: ServerSettings = { choice: 'orivon', rpcs: '', beacon: '', pending: [] }
    const source = createChainSource({ network: 'mainnet', fetch, store: storedCheckpoints(memory()), now: () => clock, start, servers: async () => effectiveServers(settings, ETHEREUM_ENDPOINTS) })
    await expect(source.provider.request({ method: 'eth_blockNumber' })).rejects.toThrow(/checkpoint/)
    const before = asked.length
    settings = { choice: 'custom', rpcs: 'https://rpc.example.com/key', beacon: '', pending: [] }
    await expect(source.provider.request({ method: 'eth_blockNumber' })).rejects.toThrow(/checkpoint/)
    expect(asked.length).toBeGreaterThan(before)
    const after = asked.length
    await expect(source.provider.request({ method: 'eth_blockNumber' })).rejects.toThrow(/checkpoint/)
    expect(asked.length).toBe(after)
  })

  it('starts a test network\'s client for its own network, from a fresh checkpoint asked of the beacon servers and the release\'s when they cannot be reached', async () => {
    const { start, started } = standIn()
    const source = createChainSource({ network: 'sepolia', fetch: never, store: storedCheckpoints(memory()), now: () => ((sepoliaShipped as { timestamp: number }).timestamp + 3600) * 1000, start })
    await source.provider.request({ method: 'eth_blockNumber' })
    expect(started[0]?.config.network).toBe('sepolia')
  })
})

describe('the servers of Ethereum\'s client, read at each start', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  const own: ServerSettings = { choice: 'custom', rpcs: 'https://rpc.example.com/key', beacon: 'https://beacon.example.com', pending: [] }

  it('starts the client on the person\'s servers, tells it they are the person\'s, and asks only the person\'s beacon server for a checkpoint that is too old', async () => {
    const { start, started } = standIn()
    const asked: string[] = []
    const fetch = async (url: string): Promise<Response> => { asked.push(url); throw new TypeError('no network in this test') }
    const late = (SHIPPED.timestamp + 365 * 24 * 3600) * 1000
    const source = createChainSource({ network: 'mainnet', fetch, store: storedCheckpoints(memory()), now: () => late, start, servers: async () => effectiveServers(own, ETHEREUM_ENDPOINTS) })
    await expect(source.provider.request({ method: 'eth_blockNumber' })).rejects.toThrow(/checkpoint/)
    expect(asked.length).toBeGreaterThan(0)
    expect(asked.every((url) => url.startsWith('https://beacon.example.com'))).toBe(true)
    const early = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start, servers: async () => effectiveServers(own, ETHEREUM_ENDPOINTS) })
    await early.provider.request({ method: 'eth_blockNumber' })
    expect(started[0]?.config).toMatchObject({ executionRpcs: ['https://rpc.example.com/key'], consensusRpc: 'https://beacon.example.com', ownServers: { execution: true, consensus: true } })
  })

  it('asks Orivon\'s servers and says nothing of ownership for the choice of Orivon\'s servers', async () => {
    const { start, started } = standIn()
    const source = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start, servers: async () => effectiveServers({ ...own, choice: 'orivon' }, ETHEREUM_ENDPOINTS) })
    await source.provider.request({ method: 'eth_blockNumber' })
    expect(started[0]?.config.executionRpcs).toEqual(ETHEREUM_ENDPOINTS.executionRpcs)
    expect(started[0]?.config.ownServers).toBeUndefined()
  })

  it('starts no client and answers unavailable with the words, never on Orivon\'s servers, while the servers wait, and asks again at the next call', async () => {
    const { start, started } = standIn()
    let waiting = true
    const servers = vi.fn(async () => {
      if (waiting) throw new ServersWaiting('the carry of your servers is not finished')
      return effectiveServers(own, ETHEREUM_ENDPOINTS)
    })
    const source = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start, servers })
    await expect(source.provider.request({ method: 'eth_blockNumber' })).rejects.toMatchObject({ failure: 'unavailable', message: 'the carry of your servers is not finished' })
    expect(started).toEqual([])
    waiting = false
    await source.provider.request({ method: 'eth_blockNumber' })
    expect(servers).toHaveBeenCalledTimes(2)
    expect(started).toHaveLength(1)
  })

  it('reads the servers again after the client was given back, so a changed choice reaches the next client, and gives the client back at once on release', async () => {
    const { start, started } = standIn()
    let settings: ServerSettings = own
    const source = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start, servers: async () => effectiveServers(settings, ETHEREUM_ENDPOINTS) })
    await source.provider.request({ method: 'eth_blockNumber' })
    settings = { ...own, rpcs: 'https://other.example.com' }
    await source.provider.request({ method: 'eth_blockNumber' })
    expect(started).toHaveLength(1)
    source.release()
    await vi.advanceTimersByTimeAsync(0)
    expect(started[0]?.stopped).toBe(1)
    expect(source.status()).toEqual({ state: 'off' })
    await source.provider.request({ method: 'eth_blockNumber' })
    expect(started).toHaveLength(2)
    expect(started[1]?.config.executionRpcs).toEqual(['https://other.example.com'])
  })

  it('leaves a test network\'s client on that network\'s own servers', async () => {
    const { start, started } = standIn()
    const source = createChainSource({ network: 'sepolia', fetch: never, store: storedCheckpoints(memory()), now: () => ((sepoliaShipped as { timestamp: number }).timestamp + 3600) * 1000, start })
    await source.provider.request({ method: 'eth_blockNumber' })
    expect(started).toHaveLength(1)
    expect(started[0]?.config.ownServers).toBeUndefined()
    expect(started[0]?.config.executionRpcs).not.toEqual(ETHEREUM_ENDPOINTS.executionRpcs)
  })
})

describe('renewing a checkpoint the consensus server will not bootstrap', () => {
  const [FIRST, SECOND] = ETHEREUM_ENDPOINTS.checkpointBeaconApis as [string, string]
  const ROOT = `0x${'c'.repeat(64)}`
  const STORED_ROOT = `0x${'d'.repeat(64)}`
  const BOOTSTRAP_404 = 'could not fetch bootstrap: rpc error on method: bootstrap, message: status: 404, message: NOT_FOUND: Sync committee branch for block root not found'
  const DAY = 24 * 60 * 60
  const missing = (at: number): LightClientReport => ({ type: 'status', status: { state: 'failed', reason: BOOTSTRAP_404, retryAt: at + 5000, bootstrapMissing: true } })

  /** The first slot of the epoch a given time before `now`: the block the servers vouch for and bootstrap from. */
  function epochStart (now: number, ageSeconds: number): number {
    const slot = Math.floor((Math.floor(now / 1000) - ageSeconds - MAINNET_GENESIS_SECONDS) / SECONDS_PER_SLOT)
    return slot - slot % 32
  }

  /** The beacon servers: what each URL answers; a served origin answers any other URL 404, and an origin with no answer is unreachable. */
  function beacon () {
    const asked: string[] = []
    const answers = new Map<string, unknown>()
    const fetch = async (url: string): Promise<Response> => {
      asked.push(url)
      const { origin, pathname } = new URL(url)
      const answer = answers.get(url) ?? (pathname === '/eth/v1/beacon/headers/finalized' ? answers.get(origin) : undefined)
      if (answer !== undefined) return new Response(JSON.stringify(answer), { status: 200 })
      if (answers.has(origin)) return new Response('', { status: 404 })
      throw new TypeError('unreachable')
    }
    /** Both servers vouch for `root` as the first block of the epoch `ageSeconds` before `now`, and the consensus server bootstraps it. */
    const serve = (root: string, now: number, ageSeconds: number, vouching: readonly string[] = [FIRST, SECOND], bootstrapping: string = ETHEREUM_ENDPOINTS.consensusRpc): void => {
      const slot = epochStart(now, ageSeconds)
      for (const server of vouching) {
        answers.set(server, { execution_optimistic: false, finalized: true, data: { root, canonical: true, header: { message: { slot: String(slot) } } } })
        answers.set(`${server}/eth/v1/beacon/headers/${String(slot)}`, { execution_optimistic: false, finalized: true, data: { root, canonical: true, header: { message: { slot: String(slot) } } } })
      }
      answers.set(`${bootstrapping}/eth/v1/beacon/light_client/bootstrap/${root}`, { data: { header: { beacon: { slot: String(slot) } } } })
    }
    return { fetch, asked, serve, headers: () => asked.filter((url) => url.endsWith('/headers/finalized')) }
  }

  /** A mainnet source a day after the release's checkpoint, over a clock the test moves. */
  function launch (held?: { root: string, timestamp: number }) {
    const standing = standIn()
    const servers = beacon()
    const clock = { at: (SHIPPED.timestamp + DAY) * 1000 }
    const store = storedCheckpoints(memory())
    if (held !== undefined) store.write('mainnet', held)
    const source = createChainSource({ network: 'mainnet', fetch: servers.fetch, store, now: () => clock.at, start: standing.start })
    return { ...standing, servers, clock, store, source }
  }

  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('says its checkpoint is the release\'s while that stands, and asks the servers a test build lends, with the release taken to be as old as it says, when it has aged out', async () => {
    const { started, servers, clock, source } = launch()
    await source.provider.request({ method: 'eth_blockNumber' })
    expect(source.checkpointReading()).toMatchObject({ ok: true, source: 'release', asked: [...ETHEREUM_ENDPOINTS.checkpointBeaconApis, ...ETHEREUM_ENDPOINTS.checkpointRootApis] })
    expect(started).toHaveLength(1)
    const lent = ['http://127.0.0.1:41001', 'http://127.0.0.1:41002']
    const standing = standIn()
    const beacons = beacon()
    const aged = createChainSource({ network: 'mainnet', fetch: beacons.fetch, store: storedCheckpoints(memory()), now: () => clock.at, start: standing.start, test: { beaconApis: lent, shippedAgeDays: 30 } })
    expect(aged.checkpointReading()).toMatchObject({ ok: false, problem: 'too-old', asked: lent })
    beacons.serve(ROOT, clock.at, 600, lent, lent[0] as string)
    await aged.provider.request({ method: 'eth_blockNumber' })
    expect(standing.started[0]?.config.checkpoint).toBe(ROOT)
    expect(beacons.headers().sort()).toEqual(lent.map((server) => `${server}/eth/v1/beacon/headers/finalized`))
    expect(aged.checkpointReading()).toMatchObject({ ok: true, source: 'fetched', asked: lent })
    expect(servers.asked).toEqual([])
  })

  it('gives a light client started with a clock two days off the lead, from its first request', async () => {
    const real = (SHIPPED.timestamp + 40 * DAY) * 1000
    const local = real - 2 * DAY * 1000
    vi.setSystemTime(local)
    const standing = standIn()
    const servers = beacon()
    servers.serve(ROOT, real, 600)
    // Every server tells the time, one that has nothing for the URL included.
    const fetch = async (url: string): Promise<Response> => {
      const answer = await servers.fetch(url).catch(() => new Response('', { status: 404 }))
      answer.headers.set('date', new Date(real).toUTCString())
      return answer
    }
    const source = createChainSource({ network: 'mainnet', fetch, store: storedCheckpoints(memory()), now: () => Date.now(), start: standing.start })
    await source.provider.request({ method: 'eth_blockNumber' })
    expect(standing.started[0]?.config.checkpoint).toBe(ROOT)
    expect(Math.abs((standing.started[0]?.config.clockLeadMs ?? 0) - 2 * DAY * 1000)).toBeLessThan(2000)
  })

  it('says why no checkpoint is usable when the servers a test build lends disagree', async () => {
    const standing = standIn()
    const beacons = beacon()
    const clock = { at: (SHIPPED.timestamp + DAY) * 1000 }
    const lent = ['http://127.0.0.1:41001', 'http://127.0.0.1:41002']
    beacons.serve(ROOT, clock.at, 600, [lent[0] as string], lent[0] as string)
    beacons.serve(`0x${'cd'.repeat(32)}`, clock.at, 600, [lent[1] as string], lent[1] as string)
    const source = createChainSource({ network: 'mainnet', fetch: beacons.fetch, store: storedCheckpoints(memory()), now: () => clock.at, start: standing.start, test: { beaconApis: lent, shippedAgeDays: 30 } })
    await expect(source.provider.request({ method: 'eth_blockNumber' })).rejects.toThrow(/checkpoint/)
    expect(source.checkpointReading()).toMatchObject({ ok: false, problem: 'too-old', fetchProblem: 'disagree' })
  })

  it('asks nobody while the checkpoint in use stands, and renews at once, from what two servers agree on, when the consensus server has no bootstrap for it', async () => {
    const { started, servers, clock, store, source } = launch()
    await source.provider.request({ method: 'eth_blockNumber' })
    expect(started[0]?.config.checkpoint).toBe(SHIPPED.root)
    expect(await started[0]?.renewal?.()).toBeUndefined()
    expect(servers.asked).toEqual([])
    servers.serve(ROOT, clock.at, 600)
    started[0]?.report(missing(clock.at))
    expect(await started[0]?.renewal?.()).toBe(ROOT)
    expect(servers.headers().sort()).toEqual([FIRST, SECOND].map((server) => `${server}/eth/v1/beacon/headers/finalized`).sort())
    expect(store.read('mainnet')).toMatchObject({ root: ROOT })
  })

  it('asks the servers once for a root whose bootstrap keeps failing, and not again within the wait after a failed renewal, then once more after it', async () => {
    const { started, servers, clock, source } = launch()
    await source.provider.request({ method: 'eth_blockNumber' })
    for (let i = 0; i < 3; i++) {
      started[0]?.report(missing(clock.at))
      expect(await started[0]?.renewal?.()).toBeUndefined()
    }
    expect(servers.headers()).toHaveLength(2)
    clock.at += FIRST_BACKOFF_MS - 1000
    expect(await started[0]?.renewal?.()).toBeUndefined()
    expect(servers.headers()).toHaveLength(2)
    servers.serve(ROOT, clock.at + 2000, 600)
    clock.at += 2000
    expect(await started[0]?.renewal?.()).toBe(ROOT)
    expect(servers.headers()).toHaveLength(4)
  })

  it('does not take a root already given up for the renewal, and so does not move the client when the servers only name such roots', async () => {
    const { started, servers, clock, store, source } = launch()
    await source.provider.request({ method: 'eth_blockNumber' })
    servers.serve(SHIPPED.root, clock.at, 600)
    started[0]?.report(missing(clock.at))
    expect(await started[0]?.renewal?.()).toBeUndefined()
    const asked = servers.asked.length
    expect(asked).toBeGreaterThan(0)
    for (let i = 0; i < 4; i++) expect(await started[0]?.renewal?.()).toBeUndefined()
    expect(servers.asked).toHaveLength(asked)
    expect(store.read('mainnet')?.root).not.toBe(SHIPPED.root)
  })

  it('replaces a stored checkpoint that has no bootstrap, even by one that is not newer', async () => {
    const { started, servers, clock, store, source } = launch({ root: STORED_ROOT, timestamp: Math.floor((SHIPPED.timestamp * 1000 + DAY * 1000) / 1000) - 7200 })
    await source.provider.request({ method: 'eth_blockNumber' })
    expect(started[0]?.config.checkpoint).toBe(STORED_ROOT)
    started[0]?.report(missing(clock.at))
    // The release's own checkpoint is at hand and usable: the servers are not asked for it.
    expect(await started[0]?.renewal?.()).toBe(SHIPPED.root)
    expect(servers.asked).toEqual([])
    started[0]?.report(missing(clock.at))
    servers.serve(ROOT, clock.at, 7300)
    expect(await started[0]?.renewal?.()).toBe(ROOT)
    expect(store.read('mainnet')).toMatchObject({ root: ROOT })
  })

  it('stays on the renewed root after a try from it fails for another reason, and never goes back to the refused one', async () => {
    const { started, servers, clock, source } = launch()
    await source.provider.request({ method: 'eth_blockNumber' })
    servers.serve(ROOT, clock.at, 600)
    started[0]?.report(missing(clock.at))
    expect(await started[0]?.renewal?.()).toBe(ROOT)
    started[0]?.report({ type: 'status', status: { state: 'failed', reason: 'error sending request', retryAt: clock.at + 5000 } })
    expect(await started[0]?.renewal?.()).toBe(ROOT)
  })

  it('gives a client that replaces one which stopped following the newest root that one proved, and asks nobody', async () => {
    const { started, servers, clock, source } = launch()
    await source.provider.request({ method: 'eth_blockNumber' })
    started[0]?.report({ type: 'checkpoint', root: ROOT, timestamp: Math.floor(clock.at / 1000) + 3600 })
    clock.at += 2 * 3600 * 1000
    expect(await started[0]?.renewal?.()).toBe(ROOT)
    expect(servers.asked).toEqual([])
    // It is the one in use now: refused, it is not named again.
    started[0]?.report(missing(clock.at))
    expect(await started[0]?.renewal?.()).toBeUndefined()
  })

  it('fetches a fresh root for a client left running past the age of its own, and starts it from none while there is none', async () => {
    const { started, servers, clock, source } = launch()
    await source.provider.request({ method: 'eth_blockNumber' })
    clock.at += 15 * DAY * 1000
    await expect(started[0]?.renewal?.()).rejects.toThrow(NoRecentCheckpoint)
    clock.at += FIRST_BACKOFF_MS + 1000
    servers.serve(ROOT, clock.at, 600)
    expect(await started[0]?.renewal?.()).toBe(ROOT)
  })

  it('treats a failed bootstrap that is not a missing one as the client\'s own retry, and renews nothing', async () => {
    const { started, servers, clock, source } = launch()
    await source.provider.request({ method: 'eth_blockNumber' })
    for (const reason of ['could not fetch bootstrap: rpc error on method: bootstrap, message: error sending request', 'invalid timestamp']) {
      started[0]?.report({ type: 'status', status: { state: 'failed', reason, retryAt: clock.at + 5000 } })
      expect(await started[0]?.renewal?.()).toBeUndefined()
    }
    expect(servers.asked).toEqual([])
  })
})

describe('what a source tells of its servers, for the bug report', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })
  const own: ServerSettings = { choice: 'custom', rpcs: 'https://a.example.com/key\nhttps://b.example.com/key', beacon: '', pending: [] }
  const recorder = (): { notes: ServerNotes, told: unknown[] } => {
    const told: unknown[] = []
    return { told, notes: { chosen: (chosen) => { told.push(chosen) }, outcome: (problem) => { told.push(problem ?? 'answered') } } }
  }

  it('says which servers a client was started on: Orivon\'s as the kind and no own, the person\'s as the kind with how many execution servers and whether a beacon server', async () => {
    const orivons = recorder()
    const first = standIn()
    await createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start: first.start, servers: async () => effectiveServers({ ...own, choice: 'orivon' }, ETHEREUM_ENDPOINTS), notes: orivons.notes }).provider.request({ method: 'eth_blockNumber' })
    expect(orivons.told).toEqual([{ kind: 'orivon', own: 0, beacon: false }])
    const theirs = recorder()
    const second = standIn()
    await createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start: second.start, servers: async () => effectiveServers({ ...own, beacon: 'https://beacon.example.com' }, ETHEREUM_ENDPOINTS), notes: theirs.notes }).provider.request({ method: 'eth_blockNumber' })
    expect(theirs.told).toEqual([{ kind: 'custom', own: 2, beacon: true }])
    const empty = recorder()
    const third = standIn()
    await createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start: third.start, servers: async () => effectiveServers({ ...own, rpcs: '' }, ETHEREUM_ENDPOINTS), notes: empty.notes }).provider.request({ method: 'eth_blockNumber' })
    expect(empty.told, 'a choice of the person\'s own with nothing filled is Orivon\'s servers').toEqual([{ kind: 'orivon', own: 0, beacon: false }])
  })

  it('passes on each attempt at an execution server the client reports, and says nothing for a start that did not happen', async () => {
    const { notes, told } = recorder()
    const { start, started } = standIn()
    const source = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start, notes })
    await source.provider.request({ method: 'eth_blockNumber' })
    started[0]?.report({ type: 'server', problem: undefined })
    started[0]?.report({ type: 'server', problem: 'answered 429' })
    expect(told).toEqual(['answered', 'answered 429'])
    // A kind of report that is not one of a server's is no attempt at one, whatever else it holds.
    started[0]?.report({ type: 'later-kind', problem: 'answered 500' } as unknown as LightClientReport)
    expect(told).toEqual(['answered', 'answered 429'])
    const waiting = recorder()
    const refused = createChainSource({ network: 'mainnet', fetch: never, store: storedCheckpoints(memory()), now: () => NOW, start, servers: async () => { throw new ServersWaiting('choose servers') }, notes: waiting.notes })
    await expect(refused.provider.request({ method: 'eth_blockNumber' })).rejects.toThrow()
    expect(waiting.told).toEqual([])
  })
})
