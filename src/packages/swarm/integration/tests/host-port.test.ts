// What the Swarm node's page does about its API port at each start: the page script is run as the browser runs it, over a surface the test gives it, with the node itself left out. A start asks the browser for the port
// again before anything else, so a program that held it when the page loaded and has let go is no obstacle, and one that still holds it fails the start with words that name the port.
import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { TcpServer } from '../../../../contracts/index.js'
import { SWARM_API_PORT } from '../declaration.js'
import { pageStorage } from '../../reader/tests/page-storage.test-helpers.js'

const wired = vi.hoisted(() => ({ start: undefined as undefined | (() => Promise<unknown>), busy: undefined as undefined | (() => boolean), beforeNodeStarts: vi.fn(async (): Promise<void> => { throw new Error('past the port') }), startSwarmNode: vi.fn(async () => { throw new Error('the node is not run here') }) }))
vi.mock('../lifecycle.js', () => ({ createNodeLifecycle: (deps: { start: () => Promise<unknown>, busy?: () => boolean }) => { wired.start = deps.start; wired.busy = deps.busy; return { ensure: async () => undefined, touch: () => {} } } }))
vi.mock('../node-page.js', () => ({ keptInStorage: () => false, startSwarmNode: wired.startSwarmNode }))
vi.mock('../../node/import-offered.js', () => ({
  KEY_SECRET_NAME: 'key-secret',
  WAITING_CONDITION: 'earlier-node',
  WAITING_CONDITION_WORDS: 'Waiting to carry the earlier node',
  beforeNodeStarts: wired.beforeNodeStarts,
  carryEarlierNode: () => ({})
}))

const TAKEN = `its API port ${String(SWARM_API_PORT)} is taken by another program or integration`

const server = (): TcpServer => ({ id: 'held', closed: new Promise<void>(() => {}), close: async () => {}, localAddress: '127.0.0.1', localPort: SWARM_API_PORT, connections: new ReadableStream({ start () {} }) } as unknown as TcpServer)

async function pageOver (listen: () => Promise<TcpServer>): Promise<{ start: () => Promise<unknown>, listen: ReturnType<typeof vi.fn>, condition: ReturnType<typeof vi.fn> }> {
  const asked = vi.fn(listen)
  const condition = vi.fn()
  const refusal = (reason: string): Error => new Error(reason)
  const surface = { net: { listen: asked }, secrets: {}, condition, refusal, unavailable: refusal, use: async () => null, provide: () => {}, onForget: () => {} }
  vi.stubGlobal('window', { orivonIntegration: surface, localStorage: pageStorage() })
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('the page\'s own fetch is kept from its node') }))
  await import('../host.js')
  return { start: wired.start as () => Promise<unknown>, listen: asked, condition }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
  wired.beforeNodeStarts.mockClear()
  wired.startSwarmNode.mockClear()
})

describe('the Swarm node page at a start of its node', () => {
  it('asks for the API port again before it does anything else, and starts on it once a program that held it let go', async () => {
    let held = true
    const page = await pageOver(async () => { if (held) throw new Error('in use'); return server() })
    await vi.waitFor(() => { expect(page.condition).toHaveBeenCalledWith('port', TAKEN) })
    expect(page.listen).toHaveBeenCalledTimes(1)
    held = false
    await expect(page.start()).rejects.toThrow('past the port')
    expect(page.listen).toHaveBeenCalledTimes(2)
    expect(page.listen).toHaveBeenLastCalledWith({ port: SWARM_API_PORT, scope: 'local' })
    expect(page.condition).toHaveBeenLastCalledWith('port')
    expect(wired.beforeNodeStarts).toHaveBeenCalledTimes(1)
  }, 30_000)

  it('fails the start with words that name the port when the port is still held, and goes no further', async () => {
    const page = await pageOver(async () => { throw new Error('in use') })
    await expect(page.start()).rejects.toThrow(TAKEN)
    expect(page.listen).toHaveBeenCalledTimes(2)
    expect(page.condition).toHaveBeenLastCalledWith('port', TAKEN)
    expect(wired.beforeNodeStarts).not.toHaveBeenCalled()
    expect(wired.startSwarmNode).not.toHaveBeenCalled()
  }, 30_000)

  it('does not ask again while the page holds the port', async () => {
    const page = await pageOver(async () => server())
    await vi.waitFor(() => { expect(page.condition).toHaveBeenCalledWith('port') })
    await expect(page.start()).rejects.toThrow('past the port')
    expect(page.listen).toHaveBeenCalledTimes(1)
  }, 30_000)

  it('holds the node up while an upload is going through it', async () => {
    await pageOver(async () => server())
    expect(wired.busy?.()).toBe(false)
    const { UploadJobs } = await import('../../publisher/uploads.js')
    vi.spyOn(UploadJobs.prototype, 'sendingThroughBuiltIn').mockReturnValue(true)
    expect(wired.busy?.()).toBe(true)
  }, 30_000)
})
