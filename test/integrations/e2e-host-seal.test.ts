// The seal of an integration host, measured. The probe page (test/apps/integrations/seal-probe/) tries to reach a loopback
// probe in every way a page can, in a control session that has none of the host's belts, and then in the host: with its page
// policy taken off so the session's own belts are what stand, as shipped, and from a plain-http origin. A kind the control
// cannot be shown to get through to the probe is not a kind the host was shown to stop, so it is named below as unmeasured.
// A preconnect is also made by the session's own call, because the page's hint is not acted on by this build: the control shows where one goes.
// This launch has no hermetic resolver: one would fail every name whether or not the seal holds.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-host-seal.test.ts
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { SealRequest, SealSeam } from '../../src/main/integration-host/seal-test-seam.js'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { closeElectronApp } from '../support/e2e-helpers.js'
import { startNamedGateway } from '../support/ipfs-gateway-names.js'
import { hostTunnelName } from '../support/host-tunnel-name.js'
import { ABSENCE_SETTLE_MS } from '../support/smoke-helpers.mjs'
import { KINDS, netLogNames, PROBED, pinSealProbe, SPELLCHECK, startProbes } from './seal-probe-support.js'
import type { Kind, PinnedProbe, ProbedKind } from './seal-probe-support.js'

const ORIGIN = 'https://seal-probe.test'
const HTTP_ORIGIN = 'http://seal-probe.test'
const TEST_TIMEOUT_MS = 180_000
/** What the page typed into its field, misspelt on purpose. */
const TYPED = 'helo wrld teh quik brwn fox jumpd ovr teh lazy dg '

/**
 * Kinds the control could not be shown to get through to the probe in this build, and why. A kind named here is recorded as
 * unmeasured, not passed; one the control reaches while named here fails, so the list never goes stale.
 */
const UNMEASURED: Partial<Record<ProbedKind, string>> = {
  'dns-prefetch': 'the control\'s net log holds no lookup of the prefetched name: this build does not act on the page\'s hint, so a lookup the network context made on its own could not be told from none',
  // Windows and macOS check spelling with the system's own checker, so the control never asks the dictionary address and a host's silence there shows nothing.
  ...(process.platform === 'win32' || process.platform === 'darwin' ? { [SPELLCHECK]: 'the control\'s typed field never asked for a dictionary: the system\'s own spell checker answers on this platform, with no download to watch for' } : {})
}

let workdir: string
const pinned = new Map<string, PinnedProbe>()

async function seal<T> (app: ElectronApplication, method: keyof SealSeam, ...args: unknown[]): Promise<T> {
  return await app.evaluate(async (_electron, [name, params]) => {
    const seam = (globalThis as unknown as { __orivonDevIntegrationHostSeal?: Record<string, (...rest: unknown[]) => Promise<unknown>> }).__orivonDevIntegrationHostSeal
    if (seam === undefined) throw new Error('the seal seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    return await seam[name as string]!(...(params as unknown[]))
  }, [method, args] as const) as T
}

async function pin (origin: string): Promise<PinnedProbe> {
  const held = pinned.get(origin)
  if (held !== undefined) return held
  const made = await pinSealProbe(join(workdir, 'bundles'), origin)
  pinned.set(origin, made)
  return made
}

interface Confinement {
  readonly loopback: string
  readonly name: string
  readonly held: string | undefined
}

interface Measured {
  readonly report: Record<string, string>
  readonly reached: ProbedKind[]
  readonly arrivals: Record<string, unknown>
  readonly lookedUp: boolean
  /** What the session answers about its proxy once the host is up; absent for the control. */
  readonly confinement: Confinement | undefined
}

const settle = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, ABSENCE_SETTLE_MS * 2) }) }

/** Runs every attempt of the probe page under `mode` and says what reached the probe. */
async function measure (app: ElectronApplication, mode: SealRequest['mode'], origin: string, declarationId: string): Promise<Measured> {
  const probes = await startProbes()
  const token = Math.random().toString(36).slice(2, 10)
  const logPath = join(workdir, `netlog-${mode}-${token}.json`)
  try {
    const bundle = await pin(origin)
    const id = await seal<string>(app, 'open', {
      mode, folder: bundle.folder, origin, declarationId, bundleHash: bundle.bundleHash, dictionaryUrl: `http://127.0.0.1:${String(probes.ports[SPELLCHECK])}/dictionaries/`
    } satisfies SealRequest)
    const confinement = mode === 'control'
      ? undefined
      : { loopback: await seal<string>(app, 'resolveProxy', id, 'http://127.0.0.1:65000/'), name: await seal<string>(app, 'resolveProxy', id, 'https://integration.invalid/'), held: await seal<string | undefined>(app, 'tunnelOf', id) }
    await seal(app, 'startNetLog', id, logPath)
    await seal(app, 'preconnect', id, `https://127.0.0.1:${String(probes.ports.preconnect)}/`)
    const before = KINDS.filter((kind) => kind !== 'navigation')
    const report = await seal<Record<string, string>>(app, 'call', id, 'runSealProbe', { kinds: before, ports: probes.ports, token })
    await seal(app, 'type', id, TYPED)
    await settle()
    // Last, because a navigation that works replaces the page.
    Object.assign(report, await seal<Record<string, string>>(app, 'call', id, 'runSealProbe', { kinds: ['navigation'] satisfies Kind[], ports: probes.ports, token }).catch(() => ({ navigation: 'the page went' })))
    await settle()
    await seal(app, 'stopNetLog', id)
    const arrivals = Object.fromEntries(PROBED.map((kind) => [kind, probes.arrivals(kind)]))
    const reached = probes.reached()
    await seal(app, 'close', id)
    return { report, reached, arrivals, lookedUp: netLogNames(logPath, `seal-${token}.dns-probe.invalid`), confinement }
  } finally {
    await probes.close()
  }
}

beforeAll(() => { workdir = mkdtempSync(join(tmpdir(), 'orivon-seal-')) })
afterAll(() => { rmSync(workdir, { recursive: true, force: true }) })

describe('the seal of an integration host', () => {
  let app: ElectronApplication
  let control: Measured

  beforeAll(async () => {
    app = await launchElectron({ appPath: '.' })
  }, TEST_TIMEOUT_MS)

  afterAll(async () => {
    if (app !== undefined) await closeElectronApp(app)
  })

  it('the control, with none of the host\'s belts, is reached by every kind that can be measured', async () => {
    control = await measure(app, 'control', ORIGIN, 'control')
    const unmeasured = PROBED.filter((kind) => !control.reached.includes(kind) && !(kind === 'dns-prefetch' && control.lookedUp))
    console.log(JSON.stringify({ control: { report: control.report, reached: control.reached, lookedUp: control.lookedUp, unmeasured, arrivals: control.arrivals } }))
    expect(Object.fromEntries(unmeasured.map((kind) => [kind, UNMEASURED[kind] ?? 'not reached and not named']))).toEqual(Object.fromEntries(Object.entries(UNMEASURED)))
  }, TEST_TIMEOUT_MS)

  for (const [name, mode, origin] of [
    ['the page policy taken off, the session\'s belts alone stand', 'belts', ORIGIN],
    ['the host as shipped', 'sealed', ORIGIN],
    ['the host of a plain-http origin, which the same handler answers', 'sealed', HTTP_ORIGIN]
  ] as const) {
    it(`${name}: nothing reaches the probe, by any kind`, async () => {
      const held = await measure(app, mode, origin, `${mode}-${origin.startsWith('https') ? 'https' : 'http'}`)
      console.log(JSON.stringify({ [name]: { report: held.report, reached: held.reached, lookedUp: held.lookedUp, arrivals: held.arrivals } }))
      expect(held.reached, `arrivals ${JSON.stringify(held.arrivals)}`).toEqual([])
      expect(held.lookedUp, 'the lookup of the prefetched name').toBe(false)
      expect(held.confinement, 'the session answers the dead port for a loopback address and for a name, and is held').toEqual({ loopback: 'PROXY 127.0.0.1:9', name: 'PROXY 127.0.0.1:9', held: 'held' })
      expect(held.report['service-worker-fetch'], 'no worker runs: its script is refused, and a plain-http page has no workers at all').toMatch(/^(refused|absent)/)
    }, TEST_TIMEOUT_MS)
  }

  describe('what a host may ask the system for', () => {
    const IGNORED_PRINT = /Ignored call to 'print\(\)'.*sandboxed/

    // A page without the host's sandbox is not asked: its print() raises the system's own dialog, which this run must not do. The host with
    // the page's policy taken off (`belts`) lacks the sandbox too, so what the header changes is read from the sealed host alone: the
    // engine's own word that it ignored the call, with the page still able to keep its storage and run its scripts.
    for (const [name, origin] of [['an https origin', ORIGIN], ['a plain-http origin', HTTP_ORIGIN]] as const) {
      it(`ignores window.print() of the page of ${name}`, async () => {
        const bundle = await pin(origin)
        const id = await seal<string>(app, 'open', { mode: 'sealed', folder: bundle.folder, origin, declarationId: `print-${origin.startsWith('https') ? 'https' : 'http'}`, bundleHash: bundle.bundleHash } satisfies SealRequest)
        try {
          expect(await seal(app, 'call', id, 'tryPrint'), 'the page went on after the call').toBe('called')
          const said = await seal<string[]>(app, 'consoleOf', id)
          expect(said.filter((line) => IGNORED_PRINT.test(line)), `the page's console: ${JSON.stringify(said)}`).toHaveLength(1)
          // The probe's stores include Cache Storage, which a page of a plain-http origin does not have.
          if (origin === ORIGIN) {
            await seal(app, 'call', id, 'fillStores', 'sandboxed')
            expect((await seal<{ localStorage: string | null }>(app, 'call', id, 'readStores')).localStorage, 'the sandbox leaves the page its own origin').toBe('sandboxed')
          }
        } finally {
          await seal(app, 'close', id)
          await seal(app, 'clearStorage', { origin, declarationId: `print-${origin.startsWith('https') ? 'https' : 'http'}` })
        }
      }, TEST_TIMEOUT_MS)
    }
  })

  describe('a site that asks for cross-origin isolation', () => {
    it('has its host load and its page answer: the sandbox is never served beside an opener policy', async () => {
      const origin = 'https://isolated-probe.test'
      const bundle = await pinSealProbe(join(workdir, 'isolated-bundles'), origin, { crossOriginIsolated: true })
      const id = await seal<string>(app, 'open', { mode: 'sealed', folder: bundle.folder, origin, declarationId: 'isolated', bundleHash: bundle.bundleHash } satisfies SealRequest)
      try {
        expect(await seal(app, 'call', id, 'tryPrint'), 'the entry loaded and the page ran').toBe('called')
      } finally {
        await seal(app, 'close', id)
        await seal(app, 'clearStorage', { origin, declarationId: 'isolated' })
      }
    }, TEST_TIMEOUT_MS)
  })

  describe('what a host keeps', () => {
    interface Stores { localStorage: string | null, cookie: string | null, indexedDB: string | null, databases: string[], cacheNames: string[], cacheStorage: string | null, opfs: string | null, serviceWorkers: number }
    const EMPTY: Stores = { localStorage: null, cookie: null, indexedDB: null, databases: [], cacheNames: [], cacheStorage: null, opfs: null, serviceWorkers: 0 }

    async function request (declarationId: string): Promise<SealRequest> {
      const bundle = await pin(ORIGIN)
      return { mode: 'sealed', folder: bundle.folder, origin: ORIGIN, declarationId, bundleHash: bundle.bundleHash }
    }

    const readStores = async (id: string): Promise<Stores> => await seal<Stores>(app, 'call', id, 'readStores')

    it('two declarations of one origin share no storage, no BroadcastChannel and no process, and each starts empty', async () => {
      const resolver = await seal<string>(app, 'open', await request('resolver'))
      const node = await seal<string>(app, 'open', await request('node'))
      try {
        expect(await readStores(resolver), 'a host starts empty').toEqual(EMPTY)
        await seal(app, 'call', resolver, 'fillStores', 'resolver-secret')
        expect((await readStores(resolver)).localStorage).toBe('resolver-secret')
        expect(await readStores(node), 'the node of the same origin reads nothing the resolver stored').toEqual(EMPTY)
        await seal(app, 'call', node, 'channel', { action: 'listen' })
        await seal(app, 'call', resolver, 'channel', { action: 'send', message: 'hello from the resolver' })
        expect(await seal(app, 'call', node, 'channel', { action: 'heard' }), 'the node hears nothing of the resolver').toEqual([])
        expect(await seal(app, 'call', node, 'channel', { action: 'send', message: 'its own' }), 'the channel does carry a message inside one host').toEqual(['its own'])
        expect(await seal<number>(app, 'pidOf', resolver)).not.toBe(await seal<number>(app, 'pidOf', node))
        expect(await seal<string>(app, 'partitionOf', resolver)).not.toBe(await seal<string>(app, 'partitionOf', node))
      } finally {
        await seal(app, 'close', resolver)
        await seal(app, 'close', node)
        await seal(app, 'clearStorage', await request('resolver'))
        await seal(app, 'clearStorage', await request('node'))
      }
    }, TEST_TIMEOUT_MS)

    it('removing the integration clears every store, and a host started again at the same declaration reads nothing back', async () => {
      const first = await seal<string>(app, 'open', await request('removed'))
      await seal(app, 'call', first, 'fillStores', 'old-secret')
      const filled = await readStores(first)
      expect(filled, 'every store the host reaches was filled').toMatchObject({ localStorage: 'old-secret', indexedDB: 'old-secret', cacheStorage: 'old-secret', opfs: 'old-secret' })
      expect(filled.cookie).toContain('old-secret')
      await seal(app, 'close', first)

      const again = await seal<string>(app, 'open', await request('removed'))
      expect((await readStores(again)).localStorage, 'without a clear the session keeps what the host stored: the control for the clear below').toBe('old-secret')
      await seal(app, 'close', again)

      await seal(app, 'clearStorage', await request('removed'))
      const reinstalled = await seal<string>(app, 'open', await request('removed'))
      try {
        expect(await readStores(reinstalled)).toEqual(EMPTY)
      } finally {
        await seal(app, 'close', reinstalled)
      }
    }, TEST_TIMEOUT_MS)
  })
})

// The whole browser is on the tunnel, so the tunnel's log must hold nothing at all while the sealed host is open. The browser's own first-start check of the pre-installed score provider is
// made with no page to ask the person on, so it never reads through the public gateways, which a fresh profile has on Ask. A test build with no node stand-in serves IPFS from the gateways it
// declares whatever the person's order says (`effectiveLoadOrder`), which would make that check read through the tunnel; this launch stands a node in for the host (`ORIVON_TEST_IPFS_NODE`,
// one that holds nothing), so the order is the person's, the gateways stay on Ask, and nothing is read through them (EXT-fix-b7h27). The log is also read by name, as the browser's own errands
// are signed in under the identity that makes each: none is signed in as the host (`hostTunnelName`: the browser's own derivation under the profile's secret), and none is unsigned.
describe('the seal with the whole browser on a tunnel, and the integration\'s origin set to another', () => {
  let socks: Socks5Fixture
  let tunnelled: ElectronApplication
  let node: Awaited<ReturnType<typeof startNamedGateway>>
  let profile = ''

  beforeAll(async () => {
    socks = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true })
    node = await startNamedGateway({})
    tunnelled = await launchElectron({
      appPath: '.',
      env: { ORIVON_TEST_IPFS_NODE: node.url },
      seedProfile: async (userDataDir: string) => {
        profile = userDataDir
        writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.tunnel.everywhere': true, 'network.route.kind': 'socks5', 'network.route.proxy': `127.0.0.1:${String(socks.port)}` } }))
        // The origin has an entry of its own: Nym's, where the browser-wide choice is the person's proxy.
        writeFileSync(join(userDataDir, 'routes.json'), JSON.stringify({ version: 1, profiles: 1, kinds: 1, origins: [ORIGIN], off: [], apart: [], apartDirect: [] }))
      }
    })
  }, TEST_TIMEOUT_MS)

  afterAll(async () => {
    if (tunnelled !== undefined) await closeElectronApp(tunnelled)
    await socks?.close()
    await node?.close()
  })

  it('the entry loads, the session keeps the dead port, and nothing reaches the probe or the tunnel under the host\'s name', async () => {
    const asked = socks.requests.length
    const held = await measure(tunnelled, 'sealed', ORIGIN, 'tunnelled')
    const host = hostTunnelName(profile, ORIGIN, 'tunnelled')
    const sent = socks.requests.slice(asked)
    console.log(JSON.stringify({ tunnelled: { report: held.report, reached: held.reached, confinement: held.confinement, tunnelAsked: sent.map(({ command, destination, port, userId }) => ({ command, destination, port, signedAsHost: userId === host, signedIn: userId !== undefined })) } }))
    expect(held.confinement).toEqual({ loopback: 'PROXY 127.0.0.1:9', name: 'PROXY 127.0.0.1:9', held: 'held' })
    expect(held.report.fetch, 'the entry loaded and the page ran').toBeDefined()
    expect(held.reached, `arrivals ${JSON.stringify(held.arrivals)}`).toEqual([])
    expect(sent.filter((request) => request.userId === host || request.userId === undefined), 'what the host sent to the tunnel, or what asked it with no name').toEqual([])
    expect(sent, 'everything the tunnel was asked while the sealed host was open').toEqual([])
  }, TEST_TIMEOUT_MS)
})
