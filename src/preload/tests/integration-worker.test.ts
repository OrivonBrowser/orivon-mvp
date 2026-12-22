// The bootstrap of a Worker that hosts an integration, over a fake worker scope whose globals sit on prototypes as a real one's do.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { BARRED_GLOBALS, BARRED_NAVIGATOR, bootWorker } from '../integration-worker-boot.js'
import type { WorkerScope } from '../integration-worker-boot.js'
import type { WorkerSays } from '../../main/integration-host/shared-wire.js'
import { REQUEST_TIMEOUT_MS } from '../integration-host-surface.js'

const CODE = 'ETH_NET_0_1_READONLY'

/** The slice of `orivonIntegration` these tests call. */
interface Api {
  readonly provide: (code: string, implementation: Record<string, (...args: any[]) => unknown>) => void
  readonly use: (code: string) => Promise<any>
  readonly refusal: (reason: string) => Error
  readonly secrets: { available: () => Promise<boolean>, encrypt: (bytes: Uint8Array) => Promise<Uint8Array> }
  readonly testValue?: (name: string) => string | undefined
}

type Script = (self: any, api: Api) => void

function fakeScope (script: Script, stuck?: string) {
  // As in a browser: the reach is on the prototypes, some on the object itself, and navigator's on its prototype's getters.
  const globals: Record<string, unknown> = {}
  for (const name of BARRED_GLOBALS) globals[name] = () => name
  const navigatorProto: Record<string, unknown> = {}
  for (const name of BARRED_NAVIGATOR) Reflect.defineProperty(navigatorProto, name, { get: () => name, configurable: true })
  const said: WorkerSays[] = []
  const imported: string[] = []
  const workerProto = Object.create(Object.create(globals) as object) as Record<string, unknown>
  workerProto.importScripts = (url: string) => {
    imported.push(url)
    script(scope, (scope as unknown as { orivonIntegration: Api }).orivonIntegration)
  }
  const scope = Object.create(workerProto) as Record<string, unknown>
  Object.assign(scope, {
    onmessage: null,
    postMessage: (message: WorkerSays) => { said.push(message) },
    addEventListener: () => {},
    console: { warn: () => {}, error: () => {}, log: () => { said.push({ kind: 'console', level: 'warn', message: 'the engine passed a line on' }) } },
    navigator: Object.create(navigatorProto) as object,
    fetch: () => 'own fetch'
  })
  if (stuck !== undefined) Reflect.defineProperty(scope, stuck, { value: 'held', configurable: false, writable: false })
  return { scope: scope as unknown as WorkerScope & Record<string, any>, said, imported }
}

function channel () {
  const sent: any[] = []
  const port = { start: () => {}, close: () => {}, postMessage: (message: unknown) => { sent.push(message) }, onmessage: null as ((event: { data: unknown }) => void) | null }
  return { port, sent, deliver: (data: unknown) => port.onmessage?.({ data }) }
}

function boot (script: Script, options: { provides?: Record<string, readonly string[]>, testValue?: Record<string, string>, stuck?: string } = {}) {
  const made = fakeScope(script, options.stuck)
  const wire = channel()
  bootWorker(made.scope)
  made.scope.onmessage?.({ data: { script: '/m/k/host.js', provides: options.provides ?? { [CODE]: ['chainId', 'logs'] }, ...(options.testValue === undefined ? {} : { testValue: options.testValue }) }, ports: [wire.port] })
  return { ...made, ...wire }
}

const call = (id: number, fn: string, args: unknown[] = []) => ({ type: 'call', id, code: CODE, fn, args, depth: 1, deadlineAt: 5_000 })

afterEach(() => { vi.useRealTimers() })

describe('a Worker before its script runs', () => {
  it('has nothing of the network, storage, devices or another Worker, on itself or on any prototype', () => {
    let seen: string[] = ['unrun']
    const run = boot((self) => {
      seen = [...BARRED_GLOBALS.filter((name) => name in self && self[name] !== undefined), ...BARRED_NAVIGATOR.filter((name) => name in self.navigator)]
    })
    expect(seen).toEqual([])
    expect(run.imported).toEqual(['/m/k/host.js'])
    expect(run.said).toEqual([{ kind: 'up' }])
  })

  it('takes importScripts away once the script has run', () => {
    const run = boot(() => {})
    expect((run.scope as any).importScripts).toBeUndefined()
  })

  it('runs no script beside something it could not take away', () => {
    const run = boot(() => {}, { stuck: 'indexedDB' })
    expect(run.imported).toEqual([])
    expect(run.said).toEqual([{ kind: 'failed', reason: expect.stringContaining('indexedDB') }])
  })

  it('stays up when its script throws, with the error written and what it provided first answering', async () => {
    const run = boot((_self, api) => {
      api.provide(CODE, { chainId: () => '1' })
      throw new Error('boom')
    })
    expect(run.said).toEqual([{ kind: 'console', level: 'error', message: expect.stringContaining('boom') }, { kind: 'up' }])
    run.deliver(call(7, 'chainId'))
    await vi.waitFor(() => { expect(run.sent.at(-1)).toEqual({ type: 'reply', id: 7, ok: true, value: '1' }) })
  })

  it('writes what its script warns of, cut short', () => {
    const run = boot((self) => { self.console.warn('a', { b: 1 }, 'x'.repeat(5_000)) })
    const written = run.said[0] as { message: string }
    expect(written.message.startsWith('a {"b":1} xxx')).toBe(true)
    expect(written.message.length).toBeLessThanOrEqual(2_003)
  })

  it('cannot fill the queue of the page its siblings start and end through: no way to post, and a bounded console', () => {
    const run = boot((self) => {
      expect(self.postMessage).toBeUndefined()
      for (let index = 0; index < 1_000; index++) {
        self.console.warn('again')
        self.console.log('again')
      }
    })
    expect(run.said.length).toBeLessThanOrEqual(22)
    expect(run.said.at(-1)).toEqual({ kind: 'up' })
  })
})

describe('the surface in a Worker answers as a page\'s does', () => {
  it('answers a call, and refuses a function the code does not list', async () => {
    const run = boot((_self, api) => { api.provide(CODE, { chainId: (context: { deadlineAt: number }, a: number) => `${String(a)}@${String(context.deadlineAt)}` }) })
    run.deliver(call(1, 'chainId', [3]))
    run.deliver(call(2, 'logs'))
    await vi.waitFor(() => {
      expect(run.sent).toContainEqual({ type: 'reply', id: 1, ok: true, value: '3@5000' })
      expect(run.sent).toContainEqual({ type: 'reply', id: 2, ok: false, code: 'unavailable' })
    })
  })

  it('streams one item for each read', async () => {
    const run = boot((_self, api) => { api.provide(CODE, { logs: async function * () { yield 'first'; yield 'second' } }) })
    run.deliver(call(4, 'logs'))
    await vi.waitFor(() => { expect(run.sent).toContainEqual({ type: 'reply', id: 4, ok: true, stream: true }) })
    run.deliver({ type: 'pull', id: 4 })
    await vi.waitFor(() => { expect(run.sent.at(-1)).toEqual({ type: 'step', id: 4, ok: true, done: false, value: 'first' }) })
  })

  it('carries a refusal of its own as one', async () => {
    const run = boot((_self, api) => { api.provide(CODE, { chainId: () => { throw api.refusal('not mine') } }) })
    run.deliver(call(5, 'chainId'))
    await vi.waitFor(() => { expect(run.sent.at(-1)).toMatchObject({ type: 'reply', id: 5, ok: false, code: 'invalid', refused: true }) })
  })

  it('asks the browser for a code it uses, and hands back a handle of its functions', async () => {
    let handle: any
    const run = boot((_self, api) => { handle = api.use(CODE) })
    const asked = run.sent.find((message) => message.type === 'use') as { id: number }
    run.deliver({ type: 'answer', id: asked.id, ok: true, value: [{ code: CODE, functions: ['chainId'] }] })
    expect(typeof (await handle).chainId).toBe('function')
  })

  it('ends a request the browser never answers', async () => {
    vi.useFakeTimers()
    let asked: Promise<unknown> | undefined
    boot((_self, api) => { asked = api.use(CODE); asked.catch(() => {}) })
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS)
    await expect(asked).rejects.toMatchObject({ code: 'timeout' })
  })

  it('keeps no secret, and says so', async () => {
    let secrets: Api['secrets'] | undefined
    boot((_self, api) => { secrets = api.secrets })
    expect(await secrets?.available()).toBe(false)
    await expect(secrets?.encrypt(new Uint8Array(1))).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('holds the value of its own package when the build gives one', () => {
    let value: string | undefined
    boot((_self, api) => { value = api.testValue?.('orivon.x') }, { testValue: { 'orivon.x': 'words' } })
    expect(value).toBe('words')
  })
})
