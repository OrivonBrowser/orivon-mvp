// Whether the IPFS node is read, configured and allowed to run is decided from the rows the integrations declare, and an order with no row that reaches a node reads nothing from it:
// on the first start after an update the packet that brings the node's row may not be in the registry yet, and a person who had the node Off must not find it on.
import { EventEmitter } from 'node:events'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_LOAD_ORDER, LOAD_ORDER_PLACE } from '../../../protocols/resolution/load-order.js'
import type { LoadRow } from '../../../protocols/resolution/load-order.js'
import shippedCheckpoint from '../mainnet-checkpoint.json'
import { MAINNET_GENESIS_SECONDS, SECONDS_PER_SLOT } from '../checkpoint.js'
import type { SchemeRowSource } from '../../../protocols/verifier-host/scheme-row-source.js'
import { loadSubsystemGraphOnce } from './subsystem-graph.test-helpers.js'

const FRESH_AT_MS = (MAINNET_GENESIS_SECONDS + shippedCheckpoint.slot * SECONDS_PER_SLOT) * 1000 + 24 * 60 * 60 * 1000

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

/** The files of Gnosis Chain's light client are read from the disk, which a test on fake time cannot wait for. */
vi.mock('../gnosis-client.js', () => ({ gnosisClientFiles: [], locateGnosisClient: async () => ({ ok: false, reason: 'the files are not in a test' }) }))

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
  subsystem.configureVerifier({ lightClientEnabled: () => true, windows: () => [], servedFromCache: () => false })
  const gate = registered.beforeRequest[0]
  if (gate === undefined) throw new Error('the listening gate was not registered')
  return { ...subsystem, request: async () => await gate({ url: 'https://vitalik.eth/' }, {}) }
}


const NODE = 'https://ipfs.example#ipfs@ipfs.node'
const SOURCES: readonly SchemeRowSource[] = [{ row: NODE, record: 'ipfs', scheme: 'ipfs', reachesNode: true } as never]
/** The order an earlier build's file gave, once the node's old id is dropped: nothing in it names the node, or only the old word does. */
const EARLIER_NODE_OFF: readonly LoadRow[] = [...DEFAULT_LOAD_ORDER, { id: 'ipfs-node', mode: 'off' }]
const withNode = (mode: LoadRow['mode']): readonly LoadRow[] => [...DEFAULT_LOAD_ORDER, { id: NODE, mode }]

describe('the IPFS node on the first start after an update', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    electron.forks.length = 0
    electron.userData = mkdtempSync(join(tmpdir(), 'orivon-verifier-node-row-test-'))
    registered.beforeRequest.length = 0
    seamOf.current = undefined
    delete process.env['ORIVON_ETH_LIGHT_CLIENT']
    delete process.env['ORIVON_TEST_ETH_FIXTURES']
  })
  afterEach(() => { vi.useRealTimers() })

  async function launchWith (order: () => readonly LoadRow[], sources: () => readonly SchemeRowSource[]) {
    const launched = await launch()
    launched.configureVerifier({ lightClientEnabled: () => true, windows: () => [], servedFromCache: () => false, loadOrder: order, protocolRows: sources })
    const { ipfsNodeState } = await import('../ipfs-node.js')
    void launched.request()
    await vi.advanceTimersByTimeAsync(0)
    forks()[0]?.listens()
    forks()[0]?.emit('message', { type: 'node-wanted', node: 'ipfs-node' })
    await vi.advanceTimersByTimeAsync(0)
    return { ...launched, ipfsNodeState }
  }
  const nodeOf = (index: number): unknown => (started(index)?.config as { ipfsNode?: unknown } | undefined)?.ipfsNode

  it('configures no node and lets none run while the old id is dropped and the packet\'s row is not in the registry yet', async () => {
    const launched = await launchWith(() => EARLIER_NODE_OFF, () => [])
    expect(started(0), 'the host started').toBeDefined()
    expect(nodeOf(0)).toBeUndefined()
    expect(launched.ipfsNodeState()).toMatchObject({ state: 'off', reason: expect.stringContaining(LOAD_ORDER_PLACE.words) as string })
    expect(forks()).toHaveLength(1)
  })

  it('keeps the node out when the carry has run and the row is Off, in the host that starts after the row arrived', async () => {
    let order: readonly LoadRow[] = EARLIER_NODE_OFF
    let sources: readonly SchemeRowSource[] = []
    const launched = await launchWith(() => order, () => sources)
    order = withNode('off')
    sources = SOURCES
    launched.loadOrderChanged()
    await vi.advanceTimersByTimeAsync(0)
    expect(launched.ipfsNodeState()).toMatchObject({ state: 'off', reason: expect.stringContaining(LOAD_ORDER_PLACE.words) as string })
    // The row that arrived puts the host to sleep, as any new row does; the host that starts for the next request still reads no node.
    forks()[0]?.emit('exit', 0)
    void launched.request()
    await vi.advanceTimersByTimeAsync(0)
    expect(started(1), 'a host started again').toBeDefined()
    expect(nodeOf(1)).toBeUndefined()
    expect(nodeOf(0)).toBeUndefined()
  })

  it('configures no node when no row of an integration reaches one, as when the package was removed', async () => {
    const launched = await launchWith(() => DEFAULT_LOAD_ORDER, () => [])
    expect(nodeOf(0)).toBeUndefined()
    expect(launched.ipfsNodeState()).toMatchObject({ state: 'off' })
  })

  it('configures no node and lets none run while the person\'s node row is Off and another integration\'s row for the same record reaches a node and is On', async () => {
    const other = { row: 'https://other.example#mynet@ipfs.local', record: 'ipfs', scheme: 'mynet', reachesNode: true } as never as SchemeRowSource
    const launched = await launchWith(() => [...withNode('off'), { id: other.row, mode: 'on' }], () => [...SOURCES, other])
    expect(started(0), 'the host started').toBeDefined()
    expect(nodeOf(0)).toBeUndefined()
    expect(launched.ipfsNodeState()).toMatchObject({ state: 'off', reason: expect.stringContaining(LOAD_ORDER_PLACE.words) as string })
  })

  it('gives the host the node once a row that reaches it is in the order and is not Off', async () => {
    const launched = await launchWith(() => withNode('on'), () => SOURCES)
    expect(nodeOf(0)).toMatchObject({ endpoint: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+$/) as string })
    expect(launched.ipfsNodeState()).not.toMatchObject({ reason: expect.stringContaining(LOAD_ORDER_PLACE.words) as string })
  })
})
