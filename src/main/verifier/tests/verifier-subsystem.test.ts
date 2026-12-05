import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_LOAD_ORDER, LOAD_ORDER_PLACE } from '../../../protocols/resolution/load-order.js'
import { IDLE_STOP_MS, REFRESH_DELAY_MS, REFRESH_WHEN_OLDER_THAN_SECONDS } from '../host-lifecycle.js'
import shippedCheckpoint from '../mainnet-checkpoint.json'
import { swarmChunkFile } from '../../../protocols/verifier-host/swarm-chunk-files.js'
import { MAINNET_GENESIS_SECONDS, SECONDS_PER_SLOT } from '../checkpoint.js'
import { loadSubsystemGraphOnce } from './subsystem-graph.test-helpers.js'
import { withIpfsRows } from '../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { ipfsRowSources } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'

/** Puts `.eth` on the integration path of the router the subsystem imported next reads: a reset registry holds a router of its own. */
const routeEth = async (): Promise<void> => { (await import('../../../protocols/tests/name-router.test-helpers.js')).routeDomains('eth') }

const SHIPPED_AT_MS = (MAINNET_GENESIS_SECONDS + shippedCheckpoint.slot * SECONDS_PER_SLOT) * 1000
const DAY_MS = 24 * 60 * 60 * 1000
const MIN = 60_000

class FakeProcess extends EventEmitter {
  readonly sent: unknown[] = []
  killed = false
  postMessage (message: unknown): void { this.sent.push(message) }
  kill (): boolean { this.killed = true; return true }
  listens (): void { this.emit('message', { type: 'listening', fingerprint: 'sha256/run=' }) }
}

const electron = vi.hoisted(() => ({ forks: [] as unknown[], userData: '' }))
const remove = vi.hoisted(() => vi.fn())
const devNames = vi.hoisted(() => ({ names: [] as string[] }))
const registered = vi.hoisted(() => ({ headersReceived: [] as Array<{ order: number, filter: { urls: string[], types?: string[] } }>, beforeRequest: [] as Array<(details: unknown, current: unknown) => Promise<unknown>>, beforeSendHeaders: 0, stamps: [] as Array<(details: unknown, current: { requestHeaders: Record<string, string> }) => Promise<{ requestHeaders: Record<string, string> }>> }))

/** The files of Gnosis Chain's light client are read from the disk, which a test on fake time cannot wait for. */
vi.mock('../gnosis-client.js', () => ({ gnosisClientFiles: [], locateGnosisClient: async () => ({ ok: false, reason: 'the files are not in a test' }) }))

vi.mock('electron', () => ({
  app: {
    on: vi.fn(),
    prependListener: vi.fn(),
    getPath: () => electron.userData,
    resolveProxy: async () => 'DIRECT',
    commandLine: { getSwitchValue: () => '', appendSwitch: vi.fn() }
  },
  session: { defaultSession: { setCertificateVerifyProc: vi.fn() } },
  utilityProcess: { fork: () => { const host = new FakeProcess(); electron.forks.push(host); return host } }
}))

vi.mock('../../sessions/web-request-owner.js', () => ({
  RUN_LAST: Number.MAX_SAFE_INTEGER,
  webRequestOwnerFor: () => ({
    onBeforeSendHeaders: (_order: number, _filter: unknown, _matches: unknown, run: (typeof registered.stamps)[number]) => { registered.beforeSendHeaders += 1; registered.stamps.push(run); return { remove } },
    onBeforeRequest: (_order: number, _filter: unknown, _matches: unknown, run: (details: unknown, current: unknown) => Promise<unknown>) => { registered.beforeRequest.push(run); return { remove } },
    onHeadersReceived: (order: number, filter: { urls: string[], types?: string[] }) => { registered.headersReceived.push({ order, filter }); return { remove } },
    onCompleted: () => ({ remove }),
    onResponseStarted: () => ({ remove }),
    onBeforeRedirect: () => ({ remove }),
    onErrorOccurred: () => ({ remove })
  })
}))

/** What the beacon servers answer: by exact URL, or by origin for the finalized header. Any other URL under a served origin is a 404; an origin with no answer is unreachable. */
const beacon = vi.hoisted(() => ({ asked: [] as string[], answers: new Map<string, unknown>(), origins: new Set<string>() }))

vi.mock('../checkpoint-fetch-net.js', () => ({
  beaconJson: async (url: string) => {
    beacon.asked.push(url)
    const { origin, pathname } = new URL(url)
    const answer = beacon.answers.get(url) ?? (pathname === '/eth/v1/beacon/headers/finalized' ? beacon.answers.get(origin) : undefined)
    if (answer !== undefined) return answer
    if (beacon.origins.has(origin) || beacon.answers.has(origin)) throw new (await import('../checkpoint-fetch.js')).NotFoundAnswer('404')
    throw new Error('unreachable')
  }
}))

vi.mock('../../dev/eth-resolver.js', () => ({
  devEthNames: () => ({ names: devNames.names, rules: '', secureOrigins: '' }),
  isDevEthName: (host: string) => devNames.names.includes(host)
}))

await loadSubsystemGraphOnce()

const forks = (): FakeProcess[] => electron.forks as FakeProcess[]

async function launch (now = SHIPPED_AT_MS + DAY_MS, ctx: object = {}) {
  vi.resetModules()
  vi.setSystemTime(now)
  const subsystem = await import('../verifier-subsystem.js')
  await routeEth()
  const access = await import('../verifier-access.js')
  // The registry's rows of `.eth`, as the browser feeds the router: Orivon's ENS resolver above the engine, so a `.eth` name is on the integration path.
  const { NAME_ROUTER } = await import('../../../protocols/name-router.js')
  NAME_ROUTER.setGroups([{ key: '.eth', rows: [{ kind: 'integration', id: 'builtin:ens', state: 'on' }, { kind: 'engine', id: 'builtin:engine', state: 'on' }] }])
  await subsystem.verifierSubsystem.afterReady?.(ctx as never)
  subsystem.configureVerifier({ lightClientEnabled: () => true, windows: () => tabs.open, servedFromCache: () => false })
  const gate = registered.beforeRequest[0]
  if (gate === undefined) throw new Error('the listening gate was not registered')
  return { ...subsystem, access, gate, request: async () => await gate({ url: 'https://vitalik.eth/' }, {}) }
}

const tabs = { open: [] as Array<{ tabs: { ids: () => string[], liveWebContents: () => { getURL: () => string } }, window: { isDestroyed: () => boolean } }> }
const tabOn = (url: string): void => {
  tabs.open = [{ tabs: { ids: () => ['t'], liveWebContents: () => ({ getURL: () => url }) }, window: { isDestroyed: () => false } }]
}

describe('the verifier subsystem', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    electron.forks.length = 0
    electron.userData = mkdtempSync(join(tmpdir(), 'orivon-verifier-test-'))
    registered.beforeRequest.length = 0
    registered.beforeSendHeaders = 0
    registered.stamps.length = 0
    registered.headersReceived.length = 0
    remove.mockClear()
    tabs.open = []
    delete process.env['ORIVON_ETH_LIGHT_CLIENT']
    delete process.env['ORIVON_TEST_ETH_FIXTURES']
    devNames.names = []
    beacon.asked.length = 0
    beacon.answers.clear()
    beacon.origins.clear()
  })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

  it('starts no host at launch when the checkpoint is fresh, however long nothing needs it', async () => {
    await launch()
    await vi.advanceTimersByTimeAsync(60 * MIN)
    expect(forks()).toHaveLength(0)
  })

  // No checkpoint is renewed at launch: the host runs no light client of its own, and the Ethereum package's page chooses a fresh checkpoint, or says why it cannot, when it starts a client
  // (`src/packages/helios/integration/tests/chain-source.test.ts`).
  it('starts no host at launch even when the newest checkpoint is 8 days old, since no client of the host needs it', async () => {
    await launch(SHIPPED_AT_MS + 8 * DAY_MS)
    await vi.advanceTimersByTimeAsync(REFRESH_DELAY_MS + IDLE_STOP_MS + 2 * MIN)
    expect(forks()).toHaveLength(0)
  })

  it('does nothing at launch when the light client is switched off, whatever the checkpoint says', async () => {
    process.env['ORIVON_ETH_LIGHT_CLIENT'] = 'off'
    await launch(SHIPPED_AT_MS + (REFRESH_WHEN_OLDER_THAN_SECONDS * 1000) + DAY_MS)
    await vi.advanceTimersByTimeAsync(10 * MIN)
    expect(forks()).toHaveLength(0)
  })

  it('starts the host on the first request to a verifier-served host, and holds that request until it listens', async () => {
    const { request } = await launch()
    let done = false
    void request().then(() => { done = true })
    await vi.advanceTimersByTimeAsync(0)
    expect(forks()).toHaveLength(1)
    expect(done).toBe(false)
    forks()[0]?.listens()
    await vi.advanceTimersByTimeAsync(0)
    expect(done).toBe(true)
  })

  it('lets the first request to a host connect before the others, until its certificate is accepted', async () => {
    const { gate } = await launch()
    const { session } = await import('electron')
    const verifyProc = vi.mocked(session.defaultSession.setCertificateVerifyProc).mock.calls.at(-1)?.[0] as unknown as (request: unknown, callback: (verdict: number) => void) => void
    const request = (id: number): Promise<unknown> => gate({ url: `https://pic.eth/file${String(id)}`, id }, {})
    const first = request(1)
    await vi.advanceTimersByTimeAsync(0)
    forks()[0]?.listens()
    await vi.advanceTimersByTimeAsync(0)
    await first
    let second = false
    void request(2).then(() => { second = true })
    await vi.advanceTimersByTimeAsync(10)
    expect(second).toBe(false)
    const certificate = { fingerprint: 'sha256/run=', data: '' }
    verifyProc({ hostname: 'pic.eth', certificate, validatedCertificate: certificate, errorCode: -202 }, () => {})
    await vi.advanceTimersByTimeAsync(49)
    expect(second).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(second).toBe(true)
  })

  describe('where IPFS is read from', () => {
    type StartMessage = { type: string, config?: { ipfsNode?: { endpoint: string, partitionSalt: string, lookupService: boolean }, gateways: string[] } }
    const started = (index: number): StartMessage | undefined => (forks()[index]?.sent as StartMessage[]).find((message) => message.type === 'start')

    async function launchWith (source: () => 'node' | 'gateways') {
      const launched = await launch()
      launched.configureVerifier({ lightClientEnabled: () => true, windows: () => tabs.open, servedFromCache: () => false, protocolRows: () => ipfsRowSources(true), loadOrder: () => withIpfsRows(DEFAULT_LOAD_ORDER, source()), ipfsLookupService: () => true })
      return launched
    }

    it('gives the host the node\'s loopback endpoint, and keeps the gateways for the node that cannot run, when the person reads IPFS from the node', async () => {
      const { request } = await launchWith(() => 'node')
      void request()
      await vi.advanceTimersByTimeAsync(0)
      const config = started(0)?.config
      expect(config?.ipfsNode?.endpoint).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
      expect(config?.gateways.length).toBeGreaterThan(0)
    })

    it('gives the host no node, and the gateways as before, when the person chose gateways', async () => {
      const { request } = await launchWith(() => 'gateways')
      void request()
      await vi.advanceTimersByTimeAsync(0)
      expect(started(0)?.config).not.toHaveProperty('ipfsNode')
      expect(started(0)?.config?.gateways.length).toBeGreaterThan(0)
    })

    it('puts the host to sleep when the choice changes, and its next start follows the new choice', async () => {
      let source: 'node' | 'gateways' = 'node'
      const { request, ipfsSettingsChanged } = await launchWith(() => source)
      void request()
      await vi.advanceTimersByTimeAsync(0)
      forks()[0]?.listens()
      expect(started(0)?.config).toHaveProperty('ipfsNode')
      source = 'gateways'
      ipfsSettingsChanged('source')
      expect(forks()[0]?.killed).toBe(true)
      forks()[0]?.emit('exit', 0)
      void request()
      await vi.advanceTimersByTimeAsync(0)
      expect(forks()).toHaveLength(2)
      expect(started(1)?.config).not.toHaveProperty('ipfsNode')
    })

    it('starts the IPFS node with the switch for keeping published sites announced as the person has it now, on until it is read', async () => {
      let keep = true
      const launched = await launchWith(() => 'node')
      expect(launched.ipfsKeepAnnounced()).toBe(true)
      launched.configureVerifier({ lightClientEnabled: () => true, windows: () => tabs.open, servedFromCache: () => false, ipfsKeepAnnounced: () => keep })
      keep = false
      expect(launched.ipfsKeepAnnounced()).toBe(false)
      keep = true
      expect(launched.ipfsKeepAnnounced()).toBe(true)
    })

    it('stops the IPFS node whether it is held or not when a setting that decides its arguments changes, and when the tunnel setting does', async () => {
      const launched = await launchWith(() => 'node')
      const { ipfsNode } = await import('../ipfs-node.js')
      const recycled = vi.spyOn(ipfsNode, 'recycle')
      const slept = vi.spyOn(ipfsNode, 'verifierIdle')
      launched.ipfsSettingsChanged('relay')
      expect(recycled).toHaveBeenCalledTimes(1)
      launched.tunnelDefaultChanged()
      expect(recycled).toHaveBeenCalledTimes(2)
      expect(slept).not.toHaveBeenCalled()
    })

    it('tells those who hold what was opened while the nodes served a tunnel, when either tunnel setting flips', async () => {
      const launched = await launchWith(() => 'node')
      const { onNodeServingChanged } = await import('../node-route.js')
      const heard = vi.fn()
      const stop = onNodeServingChanged(heard)
      try {
        launched.tunnelDefaultChanged()
        expect(heard).toHaveBeenCalledTimes(1)
      } finally {
        stop()
      }
    })

    it('puts a running host to sleep when "Use tunnel to run network nodes" flips or the browser-wide tunnel moves, so its next start says what a tunnelled website may read now', async () => {
      let follow = true
      let everywhere = true
      const launched = await launchWith(() => 'node')
      const { setOwnRequests } = await import('../../route/own-requests.js')
      const own = (): Parameters<typeof setOwnRequests>[0] => ({ everywhere: () => everywhere, isRouted: () => everywhere, tunnel: async () => new Response(), direct: async () => new Response(), directSession: () => ({}) })
      setOwnRequests(own())
      launched.configureVerifier({ lightClientEnabled: () => true, windows: () => tabs.open, servedFromCache: () => false, nodesFollowTunnel: () => follow })
      const readsNodes = (index: number): unknown => (forks()[index]?.sent as Array<{ type: string, config?: { tunnelSitesReadNodes?: unknown } }>).find((message) => message.type === 'start')?.config?.tunnelSitesReadNodes
      const up = async (index: number): Promise<void> => {
        void launched.request()
        for (let tick = 0; tick < 50 && !(forks()[index]?.sent ?? []).some((message) => (message as { type: string }).type === 'start'); tick++) await vi.advanceTimersByTimeAsync(20)
        forks()[index]?.listens()
      }
      await up(0)
      expect(readsNodes(0), 'nodes on the tunnel the browser is on').toEqual({ nym: true, socks5: false, integration: false })
      follow = false
      launched.tunnelDefaultChanged()
      expect(forks()[0]?.killed, 'the running host is not kept with the value it started with').toBe(true)
      forks()[0]?.emit('exit', 0)
      await up(1)
      expect(readsNodes(1), 'a node left direct serves no tunnelled website').toEqual({ nym: false, socks5: false, integration: false })
      follow = true
      launched.tunnelDefaultChanged()
      expect(forks()[1]?.killed).toBe(true)
      forks()[1]?.emit('exit', 0)
      everywhere = false
      launched.tunnelDefaultChanged()
      await up(2)
      expect(readsNodes(2), 'a browser off the tunnel runs its nodes direct').toEqual({ nym: false, socks5: false, integration: false })
      setOwnRequests(undefined)
    })

    /** The whole browser on or off the tunnel, as the routes would say. */
    const wholeBrowser = async (on: () => boolean): Promise<() => void> => {
      const { setOwnRequests } = await import('../../route/own-requests.js')
      setOwnRequests({ everywhere: on, isRouted: () => false, tunnel: async () => new Response(''), direct: async () => new Response(''), directSession: () => ({}) })
      return () => { setOwnRequests(undefined) }
    }

    it('stops the nodes and the host when the answer about a proxy of the system moves while it decides their route, as when the tunnel setting does, so a node started on the old answer never stays refusing every dial or dialling around the tunnel', async () => {
      const launched = await launchWith(() => 'node')
      launched.configureVerifier({ lightClientEnabled: () => true, windows: () => tabs.open, servedFromCache: () => false, nodesFollowTunnel: () => false })
      const { ipfsNode } = await import('../ipfs-node.js')
      const { setSystemProxyProbe, systemProxyAppliesNow } = await import('../../route/system-proxy.js')
      const recycled = vi.spyOn(ipfsNode, 'recycle')
      const leaveOwnRequests = await wholeBrowser(() => true)
      let answer = 'DIRECT'
      // With the whole browser on the tunnel the host reads the answer when it builds its config, on the clock the tests run on: the questions are asked from there.
      const start = Date.now()
      const ask = async (at: number): Promise<void> => {
        systemProxyAppliesNow(() => start + at)
        await vi.advanceTimersByTimeAsync(0)
      }
      setSystemProxyProbe(async () => answer)
      void launched.request()
      await vi.advanceTimersByTimeAsync(0)
      forks()[0]?.listens()
      try {
        await ask(0)
        expect(recycled, 'a proxy was taken to apply until the first answer, which says none does: the whole browser is on the tunnel and the nodes do not follow it, so the answer decides their route').toHaveBeenCalledTimes(1)
        expect(forks()[0]?.killed, 'the host that was started on the unknown answer sleeps').toBe(true)
        await ask(10_000)
        expect(recycled, 'the same answer again').toHaveBeenCalledTimes(1)
        answer = 'PROXY corp.example:3128'
        await ask(20_000)
        expect(recycled, 'a proxy appeared').toHaveBeenCalledTimes(2)
      } finally {
        setSystemProxyProbe(undefined)
        leaveOwnRequests()
      }
    })

    it('restarts nothing at the first answer when that answer decides no route, a start with no proxy and the whole browser off, and still restarts at each change after it', async () => {
      const launched = await launchWith(() => 'node')
      launched.configureVerifier({ lightClientEnabled: () => true, windows: () => tabs.open, servedFromCache: () => false, nodesFollowTunnel: () => false })
      const { ipfsNode } = await import('../ipfs-node.js')
      const { setSystemProxyProbe, systemProxyAppliesNow } = await import('../../route/system-proxy.js')
      const recycled = vi.spyOn(ipfsNode, 'recycle')
      let wide = false
      const leaveOwnRequests = await wholeBrowser(() => wide)
      let answer = 'DIRECT'
      // With the whole browser on the tunnel the host reads the answer when it builds its config, on the clock the tests run on: the questions are asked from there.
      const start = Date.now()
      const ask = async (at: number): Promise<void> => {
        systemProxyAppliesNow(() => start + at)
        await vi.advanceTimersByTimeAsync(0)
      }
      setSystemProxyProbe(async () => answer)
      void launched.request()
      await vi.advanceTimersByTimeAsync(0)
      forks()[0]?.listens()
      try {
        await ask(0)
        expect(recycled, 'no proxy, the whole browser off: no route was decided by the unknown answer').not.toHaveBeenCalled()
        expect(forks()[0]?.killed, 'the host keeps running').toBe(false)
        answer = 'PROXY corp.example:3128'
        await ask(10_000)
        expect(recycled, 'a later change still acts').toHaveBeenCalledTimes(1)
        wide = true
        answer = 'DIRECT'
        await ask(20_000)
        expect(recycled).toHaveBeenCalledTimes(2)
      } finally {
        setSystemProxyProbe(undefined)
        leaveOwnRequests()
      }
    })

    it('stops only the IPFS node when the lookup service changes, tells the running host, and leaves it and the light client running', async () => {
      let allowed = true
      const launched = await launchWith(() => 'node')
      launched.configureVerifier({ lightClientEnabled: () => true, windows: () => tabs.open, servedFromCache: () => false, loadOrder: () => withIpfsRows(DEFAULT_LOAD_ORDER, 'node'), ipfsLookupService: () => allowed })
      void launched.request()
      await vi.advanceTimersByTimeAsync(0)
      forks()[0]?.listens()
      expect(started(0)?.config?.ipfsNode?.lookupService).toBe(true)
      allowed = false
      launched.ipfsSettingsChanged('lookupService')
      expect(forks()[0]?.killed).toBe(false)
      expect(forks()).toHaveLength(1)
      expect(forks()[0]?.sent.at(-1)).toEqual({ type: 'ipfs-lookup', allowed: false })
    })

    it('hands the host a per-profile salt for the node\'s partition keys, the same at every start', async () => {
      const { request, ipfsSettingsChanged } = await launchWith(() => 'node')
      void request()
      await vi.advanceTimersByTimeAsync(0)
      forks()[0]?.listens()
      const salt = started(0)?.config?.ipfsNode?.partitionSalt
      expect(salt).toMatch(/^[0-9a-f]{64}$/)
      ipfsSettingsChanged('source')
      forks()[0]?.emit('exit', 0)
      void request()
      await vi.advanceTimersByTimeAsync(0)
      expect(started(1)?.config?.ipfsNode?.partitionSalt).toBe(salt)
    })

    it('replaces the salt and puts the host to sleep when the nodes\' data is forgotten, so the next start keys its reads anew', async () => {
      const { request, forgetNodeData } = await launchWith(() => 'node')
      void request()
      await vi.advanceTimersByTimeAsync(0)
      forks()[0]?.listens()
      const salt = started(0)?.config?.ipfsNode?.partitionSalt
      const forgotten = forgetNodeData()
      await vi.waitFor(() => { expect(forks()[0]?.killed).toBe(true) })
      forks()[0]?.emit('exit', 0)
      await forgotten
      void request()
      await vi.advanceTimersByTimeAsync(0)
      const next = started(1)?.config?.ipfsNode?.partitionSalt
      expect(next).toMatch(/^[0-9a-f]{64}$/)
      expect(next).not.toBe(salt)
    })

    it('deletes every Swarm chunk file an earlier build kept when the verifier starts, whatever salt named it, and leaves every other file', async () => {
      const directory = join(electron.userData, 'verifier')
      mkdirSync(directory, { recursive: true })
      const earlier = [swarmChunkFile('ab'.repeat(32)), swarmChunkFile('cd'.repeat(32))]
      for (const name of [...earlier, ...earlier.map((file) => `${file}-wal`), 'checkpoint.json']) writeFileSync(join(directory, name), 'x')
      await launchWith(() => 'node')
      await vi.waitFor(() => { expect(readdirSync(directory).filter((name) => name.startsWith('swarm-chunks-'))).toEqual([]) })
      expect(existsSync(join(directory, 'checkpoint.json'))).toBe(true)
    })

    it('never forks the IPFS node for a host that asks for it while IPFS is read from public gateways, and says where to switch it on', async () => {
      let source: 'node' | 'gateways' = 'gateways'
      const { request } = await launchWith(() => source)
      const { ipfsNodeState } = await import('../ipfs-node.js')
      void request()
      await vi.advanceTimersByTimeAsync(0)
      forks()[0]?.listens()
      forks()[0]?.emit('message', { type: 'node-wanted', node: 'ipfs-node' })
      await vi.advanceTimersByTimeAsync(0)
      expect(forks()).toHaveLength(1)
      expect(ipfsNodeState()).toMatchObject({ state: 'off', reason: expect.stringContaining('public gateways') as string })
      expect(ipfsNodeState()).toMatchObject({ state: 'off', reason: expect.stringContaining(LOAD_ORDER_PLACE.words) as string })
      source = 'node'
    })

    it('lets the node run again, with the refusal forgotten, once the person reads IPFS from it', async () => {
      let source: 'node' | 'gateways' = 'gateways'
      const { request, ipfsSettingsChanged } = await launchWith(() => source)
      const { ipfsNodeState, IPFS_NODE_MISSING } = await import('../ipfs-node.js')
      void request()
      await vi.advanceTimersByTimeAsync(0)
      forks()[0]?.listens()
      forks()[0]?.emit('message', { type: 'node-wanted', node: 'ipfs-node' })
      await vi.advanceTimersByTimeAsync(0)
      source = 'node'
      ipfsSettingsChanged('source')
      // The gateways' refusal is gone: what is left is that no node is installed in this test.
      expect(ipfsNodeState()).toEqual({ state: 'off', reason: IPFS_NODE_MISSING })
    })

    it('says in the view what the node is doing while IPFS is read from it, and nothing when it is not', async () => {
      let source: 'node' | 'gateways' = 'node'
      const { verifierView } = await launchWith(() => source)
      expect(verifierView().ipfsNode?.state).toBe('off')
      expect(verifierView().endpoints.map((group) => group.label)).toContain('IPFS node, on this computer')
      source = 'gateways'
      expect(verifierView().ipfsNode).toBeUndefined()
      expect(verifierView().endpoints.map((group) => group.label)).toContain('IPFS gateways')
    })
  })

  // A `.eth` name is read through the Ethereum nodes of the person's order, so the host serves one only while a node is in it; with no standards there is none
  // (`ethereum-nodes.test.ts` lists the nodes; the package that runs Ethereum's light client is one, `src/packages/helios/tests/packet.test.ts`).
  it('serves no .eth name of its own while no Ethereum node is in the order', async () => {
    const { access } = await launch()
    expect(access.verifierServesName('vitalik.eth')).toBe(false)
  })

  it('serves no .eth name through the light client when the environment or the person switches it off', async () => {
    process.env['ORIVON_ETH_LIGHT_CLIENT'] = 'off'
    const { access } = await launch()
    expect(access.verifierServesName('vitalik.eth')).toBe(false)
    delete process.env['ORIVON_ETH_LIGHT_CLIENT']
    const person = await launch()
    person.configureVerifier({ lightClientEnabled: () => false, windows: () => [], servedFromCache: () => false })
    expect(person.access.verifierServesName('vitalik.eth')).toBe(false)
  })

  it('serves a developer-mode name and a test-build fixture name with the light client off', async () => {
    process.env['ORIVON_ETH_LIGHT_CLIENT'] = 'off'
    process.env['ORIVON_TEST_ETH_FIXTURES'] = JSON.stringify({ 'site.eth': 'ipfs://bafy' })
    vi.stubGlobal('__ORIVON_DEV_GRANT_ENABLED__', true)
    devNames.names = ['dev.eth']
    const { access } = await launch()
    expect(access.verifierServesName('dev.eth')).toBe(true)
    expect(access.verifierServesName('site.eth')).toBe(true)
    expect(access.verifierServesName('vitalik.eth')).toBe(false)
  })

  it('starts the host when an address bar input names a .eth host, and not for other text', async () => {
    const { access } = await launch()
    access.prewarmVerifier('example.com')
    access.prewarmVerifier('weather in rome')
    expect(forks()).toHaveLength(0)
    access.prewarmVerifier('vitalik.eth')
    expect(forks()).toHaveLength(1)
  })

  it('puts the host to sleep after ten minutes with no .eth tab and no request, and starts a fresh one for the next request', async () => {
    const { request } = await launch()
    void request()
    await vi.advanceTimersByTimeAsync(0)
    forks()[0]?.listens()
    await vi.advanceTimersByTimeAsync(IDLE_STOP_MS + 2 * MIN)
    const first = forks()[0]
    expect(first?.killed).toBe(true)
    first?.emit('exit', 0)
    let done = false
    void request().then(() => { done = true })
    await vi.advanceTimersByTimeAsync(0)
    expect(forks()).toHaveLength(2)
    expect(done).toBe(false)
    forks()[1]?.listens()
    await vi.advanceTimersByTimeAsync(0)
    expect(done).toBe(true)
  })

  it('keeps the host while a tab shows a .eth page', async () => {
    const { request } = await launch()
    tabOn('https://vitalik.eth/')
    void request()
    await vi.advanceTimersByTimeAsync(0)
    forks()[0]?.listens()
    await vi.advanceTimersByTimeAsync(3 * 60 * MIN)
    expect(forks()[0]?.killed).toBe(false)
  })

  it('does not report an idle host as down, and does not restart it after it exits', async () => {
    const { request, verifierView } = await launch()
    void request()
    await vi.advanceTimersByTimeAsync(0)
    forks()[0]?.listens()
    await vi.advanceTimersByTimeAsync(IDLE_STOP_MS + 2 * MIN)
    forks()[0]?.emit('exit', 0)
    await vi.advanceTimersByTimeAsync(5 * 60 * MIN)
    expect(forks()).toHaveLength(1)
    const view = verifierView()
    expect(view.state).toBe('waiting')
    expect(view.summary).toMatch(/^On, and waiting/)
  })

  it('follows the light client switch at once: the view says off, and the host\'s next start is told it is off', async () => {
    vi.resetModules()
    vi.setSystemTime(SHIPPED_AT_MS + DAY_MS)
    const subsystem = await import('../verifier-subsystem.js')
    await routeEth()
    await subsystem.verifierSubsystem.afterReady?.({} as never)
    let enabled = true
    subsystem.configureVerifier({ lightClientEnabled: () => enabled, windows: () => tabs.open, servedFromCache: () => false })
    expect(subsystem.verifierView()).toMatchObject({ state: 'waiting' })
    enabled = false
    expect(subsystem.verifierView()).toMatchObject({ state: 'off', summary: expect.stringMatching(/^Switched off/) })
  })

  it('puts the host to sleep when the light client is switched, so its next start builds its config from the new choice', async () => {
    vi.resetModules()
    vi.setSystemTime(SHIPPED_AT_MS + DAY_MS)
    const subsystem = await import('../verifier-subsystem.js')
    await routeEth()
    await subsystem.verifierSubsystem.afterReady?.({} as never)
    const started = (index: number): { config?: { lightClient?: unknown, lightClientOff?: string, gnosis?: { off?: string } } } | undefined => (forks()[index]?.sent as Array<{ type: string, config?: { lightClient?: unknown, lightClientOff?: string, gnosis?: { off?: string } } }>).find((message) => message.type === 'start')
    let enabled = true
    subsystem.configureVerifier({ lightClientEnabled: () => enabled, windows: () => tabs.open, servedFromCache: () => false })
    void subsystem.verifierContentAddress('https://vitalik.eth').catch(() => {})
    await vi.advanceTimersByTimeAsync(0)
    forks()[0]?.listens()
    expect(started(0)?.config?.lightClient, 'the host runs no Ethereum light client of its own').toBeUndefined()
    expect(started(0)?.config?.gnosis?.off ?? '').not.toMatch(/switched off/)
    enabled = false
    subsystem.lightClientSettingChanged()
    expect(forks()[0]?.killed).toBe(true)
    forks()[0]?.emit('exit', 0)
    void subsystem.verifierContentAddress('https://vitalik.eth').catch(() => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(forks()).toHaveLength(2)
    expect(started(1)?.config?.lightClient).toBeUndefined()
    expect(started(1)?.config?.gnosis?.off).toMatch(/switched off/)
  })

  it('puts the host to sleep when the Swarm node\'s row is switched off in the load order, so what it mounted from Swarm does not outlive the switch', async () => {
    vi.resetModules()
    vi.setSystemTime(SHIPPED_AT_MS + DAY_MS)
    const subsystem = await import('../verifier-subsystem.js')
    await routeEth()
    await subsystem.verifierSubsystem.afterReady?.({} as never)
    let swarmOn = true
    subsystem.configureVerifier({ lightClientEnabled: () => true, windows: () => tabs.open, servedFromCache: () => false, swarmNodeEnabled: () => swarmOn })
    void subsystem.verifierContentAddress('https://vitalik.eth').catch(() => {})
    await vi.advanceTimersByTimeAsync(0)
    forks()[0]?.listens()
    subsystem.loadOrderChanged()
    expect(forks()[0]?.killed, 'a load order change that leaves the Swarm row as it was does not sleep the host').toBe(false)
    swarmOn = false
    subsystem.loadOrderChanged()
    expect(forks()[0]?.killed).toBe(true)
  })

  it('keeps what the host counted of the nodes it knows and forgets any other name, which a hostile host could send for ever', async () => {
    const { request, nodeTraffic } = await launch()
    void request()
    await vi.advanceTimersByTimeAsync(0)
    forks()[0]?.listens()
    forks()[0]?.emit('message', { type: 'node-traffic', node: 'ipfs-node', active: 2, bytes: 500 })
    forks()[0]?.emit('message', { type: 'node-traffic', node: 'made-up-node', active: 9, bytes: 9_000 })
    expect(nodeTraffic('ipfs-node')).toEqual({ active: 2, bytes: 500 })
    expect(nodeTraffic('made-up-node')).toEqual({ active: 0, bytes: 0 })
    forks()[0]?.emit('exit', 1)
    expect(nodeTraffic('ipfs-node')).toEqual({ active: 0, bytes: 500 })
  })

  it('does not count a report twice that a host sends after it failed and before it exited, and counts the next host', async () => {
    const { request, nodeTraffic } = await launch()
    void request()
    await vi.advanceTimersByTimeAsync(0)
    forks()[0]?.listens()
    forks()[0]?.emit('message', { type: 'node-traffic', node: 'ipfs-node', active: 2, bytes: 500 })
    forks()[0]?.emit('message', { type: 'failed', stage: 'listen', message: 'port taken' })
    forks()[0]?.emit('message', { type: 'node-traffic', node: 'ipfs-node', active: 2, bytes: 600 })
    forks()[0]?.emit('exit', 1)
    expect(nodeTraffic('ipfs-node')).toEqual({ active: 0, bytes: 500 })
    await vi.advanceTimersByTimeAsync(60_000)
    forks()[1]?.listens()
    forks()[1]?.emit('message', { type: 'node-traffic', node: 'ipfs-node', active: 1, bytes: 40 })
    expect(nodeTraffic('ipfs-node')).toEqual({ active: 1, bytes: 540 })
  })

  it('says the light client is on and waiting before any .eth address was opened', async () => {
    const { verifierView } = await launch()
    expect(verifierView()).toMatchObject({ state: 'waiting', summary: expect.stringMatching(/^On, and waiting/) })
  })

  it('keeps the partition stamp and the listening gate registered on the default session through start and sleep', async () => {
    const { request } = await launch()
    expect(registered.beforeSendHeaders).toBe(1)
    expect(registered.beforeRequest).toHaveLength(1)
    void request()
    await vi.advanceTimersByTimeAsync(0)
    forks()[0]?.listens()
    await vi.advanceTimersByTimeAsync(IDLE_STOP_MS + 2 * MIN)
    forks()[0]?.emit('exit', 0)
    void request()
    await vi.advanceTimersByTimeAsync(0)
    expect(registered.beforeSendHeaders).toBe(1)
    expect(registered.beforeRequest).toHaveLength(1)
    expect(remove).not.toHaveBeenCalled()
  })

  it('listens, first among a session\'s handlers, to every answer the verifier gives a tab, a file as well as a page, on each session a website can load in', async () => {
    await launch()
    const { announceWebsiteSession } = await import('../../sessions/website-sessions.js')
    announceWebsiteSession({} as never, 'nym')
    // On each of the two sessions: the mark of a document the shell answered and the record of a document's load, both first, and the guard of a worker script, last.
    expect(registered.headersReceived.filter(({ order }) => order === 0)).toHaveLength(4)
    expect(registered.headersReceived.filter(({ order }) => order === Number.MAX_SAFE_INTEGER)).toHaveLength(2)
    expect(registered.headersReceived).toHaveLength(6)
    for (const { filter } of registered.headersReceived) {
      expect(filter.types, 'a file of an unprotected mount is heard as well as a page').toBeUndefined()
      expect(filter.urls, 'every https request is heard, and the owner asks the name router of each, because the table changes while the browser runs').toEqual(['https://*/*'])
    }
  })

  it('stamps the requests of every website session, the tunnel profiles\' as well, and puts no route on any: the verifier takes the route from the listener the connection arrived on', async () => {
    const ownRoad = { controller: { settled: async () => {}, askRouteOf: () => ({ route: undefined }) }, hub: { isRouted: () => false, front: async () => ({ port: 1, username: 'orivon', secret: 'secret' }), profileFor: () => undefined }, defaultKind: () => 'nym' }
    await launch(undefined, { routes: ownRoad })
    const { announceWebsiteSession } = await import('../../sessions/website-sessions.js')
    announceWebsiteSession({} as never, 'nym')
    announceWebsiteSession({} as never, undefined)
    announceWebsiteSession({} as never, 'socks5')
    expect(registered.stamps).toHaveLength(4)
    const { NAME_ROUTER } = await import('../../../protocols/name-router.js')
    NAME_ROUTER.record('a.eth', 'content', undefined)
    const stamped = await Promise.all(registered.stamps.map(async (stamp) => (await stamp({ url: 'https://a.eth/', resourceType: 'mainFrame', frame: undefined }, { requestHeaders: { accept: '*/*' } })).requestHeaders))
    expect(stamped.map((headers) => headers['x-orivon-partition'])).toEqual(['https://a.eth', 'https://a.eth', 'https://a.eth', 'https://a.eth'])
    expect(stamped.map((headers) => Object.keys(headers).filter((name) => name.toLowerCase() === 'x-orivon-route').length)).toEqual([0, 0, 0, 0])
  })

  describe('with the tunnel profile', () => {
    const FRONT = { port: 4242, username: 'orivon', secret: 'profile-secret' }
    const frontsAsked: string[] = []
    const routes = (profile: 'nym' | 'socks5' | 'direct' | undefined, kind: 'nym' | 'socks5' = 'nym') => ({
      controller: { settled: async () => {} },
      hub: { isRouted: () => false, front: async (origin: string) => { frontsAsked.push(origin); return FRONT }, profileFor: () => profile },
      defaultKind: () => kind
    })
    type Sent = { type: string, config?: { profileFronts?: unknown }, request?: { kind: string, route?: string, partition: string } }
    const sent = (): Sent[] => forks()[0]?.sent as Sent[]

    async function launchWithRoutes (profile: 'nym' | 'socks5' | 'direct' | undefined, kind: 'nym' | 'socks5' = 'nym') {
      vi.resetModules()
      vi.setSystemTime(SHIPPED_AT_MS + DAY_MS)
      const subsystem = await import('../verifier-subsystem.js')
      await routeEth()
      await subsystem.verifierSubsystem.afterReady?.({ routes: routes(profile, kind) } as never)
      subsystem.configureVerifier({ lightClientEnabled: () => true, windows: () => tabs.open, servedFromCache: () => false })
      const gate = registered.beforeRequest[0]
      void gate?.({ url: 'https://vitalik.eth/' }, {})
      await vi.advanceTimersByTimeAsync(0)
      forks()[0]?.listens()
      await vi.advanceTimersByTimeAsync(0)
      return subsystem
    }

    it('gives the host the front of each tunnel\'s profile to fetch through for its websites, whatever the whole-browser setting is and whichever tunnel is the default', async () => {
      for (const kind of ['nym', 'socks5'] as const) {
        frontsAsked.length = 0
        forks().length = 0
        registered.beforeRequest.length = 0
        await launchWithRoutes('nym', kind)
        const front = { port: 4242, username: 'orivon', password: 'profile-secret' }
        expect(sent().find((message) => message.type === 'start')?.config?.profileFronts, kind).toEqual({ nym: front, socks5: front, integration: front })
        expect(frontsAsked.sort(), kind).toEqual(['orivon-proxy-profile', 'orivon-third-party-tunnel-profile', 'orivon-tunnel-profile'])
      }
    })

    it('asks the host about a tunnel-profile website through the tunnel, and about any other website the ordinary way', async () => {
      const tunnelled = await launchWithRoutes('nym')
      void tunnelled.siteProvenance('https://a.eth')
      await vi.advanceTimersByTimeAsync(0)
      expect(sent().filter((message) => message.type === 'request').map((message) => message.request)).toEqual([{ kind: 'provenance', host: 'a.eth', partition: 'https://a.eth', route: 'nym' }])
      forks().length = 0
      registered.beforeRequest.length = 0
      const proxied = await launchWithRoutes('socks5')
      void proxied.siteProvenance('https://a.eth')
      await vi.advanceTimersByTimeAsync(0)
      expect(sent().filter((message) => message.type === 'request').map((message) => message.request)).toEqual([{ kind: 'provenance', host: 'a.eth', partition: 'https://a.eth', route: 'socks5' }])
      forks().length = 0
      registered.beforeRequest.length = 0
      const direct = await launchWithRoutes('direct')
      void direct.siteProvenance('https://a.eth')
      await vi.advanceTimersByTimeAsync(0)
      expect(sent().filter((message) => message.type === 'request').map((message) => message.request)).toEqual([{ kind: 'provenance', host: 'a.eth', partition: 'https://a.eth' }])
    })
  })

  it('shows a name by the scheme the host reports, tells the windows when it changes, and forgets it on request', async () => {
    const { request, forgetNameSchemes } = await launch()
    const { onNameSchemeChange } = await import('../name-scheme-events.js')
    const { BUILTIN_ADDRESSES } = await import('../../../protocols/builtin.js')
    const changed = vi.fn()
    onNameSchemeChange(changed)
    void request()
    await vi.advanceTimersByTimeAsync(0)
    forks()[0]?.listens()
    expect(BUILTIN_ADDRESSES.displayUrl('https://swarm.eth/')).toBe('swarm.eth')
    forks()[0]?.emit('message', { type: 'name-scheme', host: 'swarm.eth', scheme: 'bzz' })
    expect(BUILTIN_ADDRESSES.displayUrl('https://swarm.eth/')).toBe('bzz://swarm.eth/')
    expect(changed).toHaveBeenCalledTimes(1)
    forks()[0]?.emit('message', { type: 'name-scheme', host: 'swarm.eth', scheme: 'bzz' })
    expect(changed).toHaveBeenCalledTimes(1)
    forks()[0]?.emit('message', { type: 'name-scheme', host: 'swarm.eth', scheme: 'https' })
    expect(BUILTIN_ADDRESSES.displayUrl('https://swarm.eth/')).toBe('https://swarm.eth/')
    expect(changed).toHaveBeenCalledTimes(2)
    forks()[0]?.emit('message', { type: 'name-scheme', host: 'swarm.eth', scheme: 'bzz' })
    forks()[0]?.emit('message', { type: 'name-scheme', host: 'swarm.eth', scheme: '' })
    expect(BUILTIN_ADDRESSES.displayUrl('https://swarm.eth/')).toBe('swarm.eth')
    expect(changed).toHaveBeenCalledTimes(4)
    forks()[0]?.emit('message', { type: 'name-scheme', host: 'swarm.eth', scheme: 'bzz' })
    expect(changed).toHaveBeenCalledTimes(5)
    await forgetNameSchemes()
    expect(BUILTIN_ADDRESSES.displayUrl('https://swarm.eth/')).toBe('swarm.eth')
    expect(changed).toHaveBeenCalledTimes(6)
    expect(forks()[0]?.sent).toContainEqual({ type: 'name-schemes', schemes: {} })
  })
})
