import { EventEmitter } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOAD_ORDER_PLACE, setMode } from '../../../protocols/resolution/load-order.js'
import type { EndpointSource } from '../../../protocols/verifier-host/protocol.js'
import { loadSubsystemGraphOnce } from './subsystem-graph.test-helpers.js'
import { DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID as IPFS_GATEWAYS, NODE_ROW_ID as IPFS_NODE, withIpfsRows } from '../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { ipfsRowSources } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import { lendIpfsNodeOver } from '../../../packages/ipfs/main/tests/ipfs-node-world.test-helpers.js'

/** The instant the test's clock starts at: a fixed day, so the run does not depend on when it is made. */
const FRESH_AT_MS = Date.UTC(2026, 10, 1) + 24 * 60 * 60 * 1000

class FakeProcess extends EventEmitter {
  readonly sent: unknown[] = []
  killed = false
  postMessage (message: unknown): void { this.sent.push(message) }
  kill (): boolean { this.killed = true; return true }
  listens (): void { this.emit('message', { type: 'listening', fingerprint: 'sha256/run=' }) }
}

const electron = vi.hoisted(() => ({ forks: [] as unknown[], userData: '' }))
const seamOf = vi.hoisted(() => ({ current: undefined as object | undefined }))
const registered = vi.hoisted(() => ({ beforeRequest: [] as Array<(details: unknown, current: unknown) => Promise<unknown>> }))

vi.mock('electron', () => ({
  app: { on: vi.fn(), prependListener: vi.fn(), getPath: () => electron.userData, resolveProxy: async () => 'DIRECT', commandLine: { getSwitchValue: () => '', appendSwitch: vi.fn() } },
  session: { defaultSession: { setCertificateVerifyProc: vi.fn() } },
  utilityProcess: { fork: () => { const host = new FakeProcess(); electron.forks.push(host); return host } }
}))

vi.mock('../test-seam.js', async (importOriginal) => ({ ...(await importOriginal<typeof import('../test-seam.js')>()), ethTestSeam: () => seamOf.current }))

vi.mock('../../sessions/web-request-owner.js', () => ({
  RUN_LAST: Number.MAX_SAFE_INTEGER,
  webRequestOwnerFor: () => {
    const none = { remove: vi.fn() }
    return {
      onBeforeSendHeaders: () => none,
      onBeforeRequest: (_order: number, _filter: unknown, _matches: unknown, run: (details: unknown, current: unknown) => Promise<unknown>) => { registered.beforeRequest.push(run); return none },
      onCompleted: () => none,
      onHeadersReceived: () => none,
      onResponseStarted: () => none,
      onBeforeRedirect: () => none,
      onErrorOccurred: () => none
    }
  }
}))

await loadSubsystemGraphOnce()

const forks = (): FakeProcess[] => electron.forks as FakeProcess[]
const started = (index: number): { config?: object } | undefined => (forks()[index]?.sent as Array<{ type: string, config?: object }>).find((message) => message.type === 'start')

async function launch () {
  vi.resetModules()
  vi.setSystemTime(FRESH_AT_MS)
  const subsystem = await import('../verifier-subsystem.js')
  await subsystem.verifierSubsystem.afterReady?.({} as never)
  subsystem.configureVerifier({ windows: () => [], servedFromCache: () => false })
  const gate = registered.beforeRequest[0]
  if (gate === undefined) throw new Error('the listening gate was not registered')
  return { ...subsystem, request: async () => await gate({ url: 'https://vitalik.eth/' }, {}) }
}

describe('the verifier subsystem and the load order', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    electron.forks.length = 0
    electron.userData = mkdtempSync(join(tmpdir(), 'orivon-verifier-order-test-'))
    registered.beforeRequest.length = 0
    seamOf.current = undefined
    delete process.env['ORIVON_ETH_LIGHT_CLIENT']
    delete process.env['ORIVON_TEST_ETH_FIXTURES']
  })
  afterEach(() => { vi.useRealTimers() })

  it('names the table, not the gateways, as the reason when the node row is Off and the gateways row is not On', async () => {
    const off = setMode(setMode(DEFAULT_WITH_IPFS, IPFS_NODE, 'off'), IPFS_GATEWAYS, 'ask')
    const launched = await launch()
    launched.configureVerifier({ windows: () => [], servedFromCache: () => false, protocolRows: () => ipfsRowSources(true), loadOrder: () => off })
    const { ipfsNode } = await lendIpfsNodeOver(() => off, () => ipfsRowSources(true))
    void launched.request()
    await vi.advanceTimersByTimeAsync(0)
    forks()[0]?.listens()
    forks()[0]?.emit('message', { type: 'node-wanted', node: 'ipfs-node' })
    await vi.advanceTimersByTimeAsync(0)
    const state = ipfsNode.state()
    expect(state).toMatchObject({ state: 'off', reason: expect.stringContaining(LOAD_ORDER_PLACE.words) as string })
    expect(state.state === 'off' ? state.reason : '').not.toContain('public gateways')
  })

  it('draws the node\'s reason again when the gateways row changes while the node row stays Off', async () => {
    let order: typeof DEFAULT_WITH_IPFS = withIpfsRows(DEFAULT_WITH_IPFS, 'gateways')
    const launched = await launch()
    launched.configureVerifier({ windows: () => [], servedFromCache: () => false, protocolRows: () => ipfsRowSources(true), loadOrder: () => order })
    const { ipfsNode } = await lendIpfsNodeOver(() => order, () => ipfsRowSources(true))
    void launched.request()
    await vi.advanceTimersByTimeAsync(0)
    forks()[0]?.listens()
    forks()[0]?.emit('message', { type: 'node-wanted', node: 'ipfs-node' })
    await vi.advanceTimersByTimeAsync(0)
    const reason = (): string => { const state = ipfsNode.state(); return state.state === 'off' ? state.reason ?? '' : '' }
    expect(reason()).toContain('public gateways')
    order = setMode(order, IPFS_GATEWAYS, 'ask')
    launched.loadOrderChanged()
    expect(reason()).toContain(LOAD_ORDER_PLACE.words)
    expect(reason()).not.toContain('public gateways')
  })

  describe('a change of the load order', () => {
    async function launchOrdered (initial: typeof DEFAULT_WITH_IPFS, firstEndpoints: readonly EndpointSource[] = []) {
      let order = initial
      let endpoints = firstEndpoints
      const launched = await launch()
      launched.configureVerifier({ windows: () => [], servedFromCache: () => false, protocolRows: () => ipfsRowSources(true), loadOrder: () => order, endpointSources: () => endpoints })
      await lendIpfsNodeOver(() => order, () => ipfsRowSources(true))
      void launched.request()
      await vi.advanceTimersByTimeAsync(0)
      forks()[0]?.listens()
      return { ...launched, set: (next: typeof order) => { order = next }, setEndpoints: (next: readonly EndpointSource[]) => { endpoints = next } }
    }
    const sentOrders = (): unknown[] => (forks()[0]?.sent as Array<{ type: string }>).filter((message) => message.type === 'load-order')

    it('puts the host to sleep and stops the node when the IPFS node row flips to Off, and the next start has no node', async () => {
      const { loadOrderChanged, set } = await launchOrdered(DEFAULT_WITH_IPFS)
      expect(started(0)?.config).toHaveProperty('ipfsNode')
      set(withIpfsRows(DEFAULT_WITH_IPFS, 'gateways'))
      loadOrderChanged()
      expect(forks()[0]?.killed).toBe(true)
      expect(sentOrders()).toEqual([])
    })

    it('puts the host to sleep when the node row comes back from Off', async () => {
      const { loadOrderChanged, set } = await launchOrdered(withIpfsRows(DEFAULT_WITH_IPFS, 'gateways'))
      set(DEFAULT_WITH_IPFS)
      loadOrderChanged()
      expect(forks()[0]?.killed).toBe(true)
    })

    it('tells the running host the new order, and leaves it running, for any other change', async () => {
      const { loadOrderChanged, set } = await launchOrdered(DEFAULT_WITH_IPFS)
      const changed = setMode(DEFAULT_WITH_IPFS, 'https', 'ask')
      set(changed)
      loadOrderChanged()
      expect(forks()[0]?.killed).toBe(false)
      expect(sentOrders()).toEqual([{ type: 'load-order', order: changed }])
    })

    it('tells the host the order it was configured with, the test seam\'s conversion included', async () => {
      seamOf.current = { fixtures: {}, dnsOverHttps: undefined }
      const { loadOrderChanged, set } = await launchOrdered(DEFAULT_WITH_IPFS)
      expect(started(0)?.config).not.toHaveProperty('ipfsNode')
      const changed = setMode(DEFAULT_WITH_IPFS, 'https', 'ask')
      set(changed)
      loadOrderChanged()
      expect(forks()[0]?.killed).toBe(false)
      expect(sentOrders()).toEqual([{ type: 'load-order', order: setMode(changed, IPFS_GATEWAYS, 'on') }])
    })

    describe('and a source that loads by asking a server', () => {
      const MIRROR: EndpointSource = { row: 'https://source.example#mirror', record: 'ipfs', endpoint: 'https://gateway.example', name: 'Example mirror' }
      const withMirror = [...DEFAULT_WITH_IPFS.slice(0, 4), { id: MIRROR.row, mode: 'on' as const }, ...DEFAULT_WITH_IPFS.slice(4)]

      it('is in the config the host starts with', async () => {
        await launchOrdered(withMirror, [MIRROR])
        expect(started(0)?.config).toMatchObject({ endpointSources: [MIRROR] })
      })

      it('puts the host to sleep when one is added, because the host builds its protocols when it starts', async () => {
        const { loadOrderChanged, set, setEndpoints } = await launchOrdered(DEFAULT_WITH_IPFS)
        expect(started(0)?.config).not.toHaveProperty('endpointSources')
        set(withMirror)
        setEndpoints([MIRROR])
        loadOrderChanged()
        expect(forks()[0]?.killed).toBe(true)
        expect(sentOrders()).toEqual([])
      })

      it('puts the host to sleep when one is taken away or points elsewhere, and not when it only changes mode', async () => {
        const { loadOrderChanged, set, setEndpoints } = await launchOrdered(withMirror, [MIRROR])
        set(withMirror.map((row) => row.id === MIRROR.row ? { ...row, mode: 'ask' as const } : row))
        loadOrderChanged()
        expect(forks()[0]?.killed).toBe(false)
        expect(sentOrders()).toHaveLength(1)
        setEndpoints([{ ...MIRROR, endpoint: 'https://other.example' }])
        loadOrderChanged()
        expect(forks()[0]?.killed).toBe(true)
      })
    })

    it('does not read a choice carried to the node row before the verifier was configured as a flip at the first change of the order', async () => {
      let order = DEFAULT_WITH_IPFS
      const launched = await launch()
      await lendIpfsNodeOver(() => order, () => ipfsRowSources(true))
      order = withIpfsRows(DEFAULT_WITH_IPFS, 'gateways')
      launched.configureVerifier({ windows: () => [], servedFromCache: () => false, protocolRows: () => ipfsRowSources(true), loadOrder: () => order })
      void launched.request()
      await vi.advanceTimersByTimeAsync(0)
      forks()[0]?.listens()
      order = setMode(order, 'https', 'ask')
      launched.loadOrderChanged()
      expect(forks()[0]?.killed, 'the node row was already Off when the verifier was configured').toBe(false)
      expect(sentOrders()).toEqual([{ type: 'load-order', order }])
    })

    it('does not restart the host when the node row only goes between On and Ask', async () => {
      const { loadOrderChanged, set } = await launchOrdered(DEFAULT_WITH_IPFS)
      set(setMode(DEFAULT_WITH_IPFS, IPFS_NODE, 'ask'))
      loadOrderChanged()
      expect(forks()[0]?.killed).toBe(false)
      expect(sentOrders()).toHaveLength(1)
    })
  })
})
