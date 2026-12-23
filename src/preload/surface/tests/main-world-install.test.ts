// The slot the installers of window.orivon share (../main-world-install.ts): gone before a page script could look,
// and never one an earlier script made.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { asPage } from './main-world-socket.test-helpers.js'

let executeInMainWorld: ReturnType<typeof vi.fn> | undefined
const exposeInMainWorld = vi.fn()

vi.mock('electron', () => ({
  ipcRenderer: { invoke: vi.fn(), on: vi.fn(), sendSync: vi.fn() },
  contextBridge: {
    exposeInMainWorld: (...args: unknown[]) => exposeInMainWorld(...args),
    get executeInMainWorld () { return executeInMainWorld },
    set executeInMainWorld (fn) { executeInMainWorld = fn }
  }
}))

const { exposeOrivon } = await import('../orivon.js')
const { SURFACE_BUILDERS } = await import('../main-world-install.js')

const SLOT = Symbol.for('orivon.surface-builders')
type Call = { func: (...args: unknown[]) => void, args: unknown[] }
type World = Record<PropertyKey, unknown>

/** A main world that runs what the preload sends it against `target`; call number `failAt` throws, before or after it ran. */
function mainWorld (target: World, failAt = -1, afterRunning = false): void {
  let call = 0
  executeInMainWorld = vi.fn(({ func, args }: Call) => {
    const failing = call++ === failAt
    if (failing && !afterRunning) throw new Error('installer failed')
    // releaseSurfaceBuilders takes only the target; every installer's target follows its arguments.
    func(...args, target)
    if (failing) throw new Error('installer failed')
  })
}

beforeEach(() => {
  exposeInMainWorld.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('the installers\' shared slot', () => {
  it('is gone once window.orivon is built', () => {
    const target: World = {}
    mainWorld(target)
    exposeOrivon()
    expect(Reflect.getOwnPropertyDescriptor(target, SLOT)).toBeUndefined()
    expect(target['orivon']).toBeDefined()
    expect(exposeInMainWorld).not.toHaveBeenCalled()
  })

  // Every installer (the builders, then installOrivon), failing before it runs and after it.
  const positions = Array.from({ length: SURFACE_BUILDERS.length + 1 }, (_, index) => index)
  it.each(positions.flatMap((index) => [[index, false], [index, true]] as const))('is gone when installer %i fails (after running: %s), and the page gets the refusing surface', (index, afterRunning) => {
    const target: World = {}
    mainWorld(target, index, afterRunning)
    exposeOrivon()
    expect(Reflect.getOwnPropertyDescriptor(target, SLOT)).toBeUndefined()
    expect(exposeInMainWorld).toHaveBeenCalledTimes(1)
    // Only the last installer defines window.orivon; a failure before it leaves the name for the fallback.
    if (!(index === SURFACE_BUILDERS.length && afterRunning)) expect(target['orivon']).toBeUndefined()
  })

  it('replaces a slot an earlier script made, and never calls a builder found in it', async () => {
    const planted = vi.fn()
    const target: World = {}
    const names = ['toOrivonError', 'callRevived', 'pageClosed', 'buildSocket', 'buildServer', 'buildUdpSocket', 'buildFile', 'buildDirectory', 'buildWebContext', 'captureCaller', 'callerIsRefused', 'guarded', 'revived', 'creditedReadable', 'makeCodeStream', 'makeUse', 'makeRequestIdentity', 'payRequestCopy', 'buildPayment', 'buildBareWorker', 'linkBody', 'abortOf', 'makeFetch']
    target[SLOT] = Object.fromEntries(names.map((name) => [name, planted]))
    mainWorld(target)
    exposeOrivon()
    expect(Reflect.getOwnPropertyDescriptor(target, SLOT)).toBeUndefined()
    const orivon = asPage(target['orivon']) as { app: { manifest: () => Promise<unknown> } }
    await orivon.app.manifest().catch(() => {})
    expect(planted).not.toHaveBeenCalled()
  })

  it('fails closed on a slot that cannot be replaced: no builder in it is called and it never sees the bridge', () => {
    const planted = vi.fn()
    const target: World = {}
    Reflect.defineProperty(target, SLOT, { value: { toOrivonError: planted, guarded: planted }, writable: true, configurable: false, enumerable: false })
    mainWorld(target)
    exposeOrivon()
    expect(planted).not.toHaveBeenCalled()
    expect(target['orivon']).toBeUndefined()
    expect(exposeInMainWorld).toHaveBeenCalledTimes(1)
    // The first installer threw, so nothing after it ran but the release.
    expect(executeInMainWorld).toHaveBeenCalledTimes(2)
  })
})

describe('each installer, rebuilt from its source alone', () => {
  it.each(SURFACE_BUILDERS.map((install) => [install.name, install]))('%s uses nothing outside itself at install', (_name, install) => {
    const rebuilt = new Function(`"use strict"; return (${install.toString()})`)() as typeof install
    const target: World = {}
    for (const earlier of SURFACE_BUILDERS.slice(0, SURFACE_BUILDERS.indexOf(install))) earlier({ readWindowBytes: 1, writeWindowBytes: 1, inboundDatagramWindow: 1, outboundDatagramWindow: 1 }, target)
    expect(() => { rebuilt({ readWindowBytes: 1, writeWindowBytes: 1, inboundDatagramWindow: 1, outboundDatagramWindow: 1 }, target) }).not.toThrow()
  })
})
