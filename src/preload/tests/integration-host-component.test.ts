import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OrivonUse } from '../../contracts/standards.js'
import type { ComponentLaunch } from '../../main/integration-host/component-launch.js'
import type { ComponentWorker, ProvidedCallContext } from '@orivon/shim/worker/integration-component-host.js'
import type { FromComponent, ToComponent } from '@orivon/shim/worker/integration-component-protocol.js'
import { createHostRuntime } from '../integration-host-surface.js'
import type { HostBridge, HostDispatch } from '../integration-host-surface.js'
import { provideComponent } from '../integration-host-component.js'

const LAUNCH: ComponentLaunch = {
  glue: 'https://calc.example/logic/calc.p2/calc.js',
  base: 'https://calc.example/logic/calc.p2/',
  egress: false,
  background: false,
  codes: { 'CALC_0_1@calc.example': ['add', 'multiply'], 'OTHER_0_1@calc.example': ['ping'] }
}

class FakeWorker implements ComponentWorker {
  onmessage: ComponentWorker['onmessage'] = null
  onerror: ComponentWorker['onerror'] = null
  onmessageerror: ComponentWorker['onmessageerror'] = null
  posted: ToComponent[] = []
  /** Whether the component says it exports something to run between calls. */
  hasBackground = false
  postMessage (message: ToComponent): void {
    this.posted.push(message)
    if (message.type === 'integration-component') queueMicrotask(() => { this.emit({ type: 'component-ready', background: this.hasBackground }) })
    if (message.type === 'component-call') queueMicrotask(() => { this.emit({ type: 'component-result', id: message.id, outcome: { ok: true, value: { nodes: [{ tag: 'text', val: `${message.code}:${message.function}` }], root: 0 } } }) })
  }

  terminate (): void {}
  emit (message: FromComponent): void { this.onmessage?.({ data: message }) }
}

/** The runtime's bridge, remembering the dispatcher each code was provided with: what the channel calls a function through. */
function recordingRuntime (): { runtime: ReturnType<typeof createHostRuntime>, bridge: HostBridge, dispatchers: Map<string, HostDispatch> } {
  const runtime = createHostRuntime(LAUNCH.codes)
  const dispatchers = new Map<string, HostDispatch>()
  const bridge: HostBridge = { ...runtime.bridge, provide: (code, names, dispatch, abort, pull) => { dispatchers.set(code, dispatch); runtime.bridge.provide(code, names, dispatch, abort, pull) } }
  return { runtime, bridge, dispatchers }
}

const context = (): ProvidedCallContext => ({ depth: 1, deadlineAt: Date.now() + 5000, signal: new AbortController().signal, use: (async () => null) as unknown as OrivonUse, progress: () => {} })

/** A Worker whose component says something of the answer before it returns: `says` is called with the call's id, and the call then ends with `outcome`. */
class SayingWorker extends FakeWorker {
  constructor (private readonly says: (emit: (message: FromComponent) => void, id: number) => void, private readonly outcome: Extract<FromComponent, { type: 'component-result' }>['outcome']) { super() }
  override postMessage (message: ToComponent): void {
    if (message.type !== 'component-call') { super.postMessage(message); return }
    this.posted.push(message)
    queueMicrotask(() => {
      this.says((event) => { this.emit(event) }, message.context.id)
      this.emit({ type: 'component-result', id: message.id, outcome: this.outcome })
    })
  }
}

const TEXT = { ok: true as const, value: { nodes: [{ tag: 'text' as const, val: 'fine' }], root: 0 } }

describe('what a component says of its answer through the answer import', () => {
  it('reaches the channel as the proof of the call, beside the value, as a function of a page-hosted integration says it', async () => {
    const { runtime, bridge, dispatchers } = recordingRuntime()
    provideComponent({ bridge, backgroundEnded: runtime.backgroundEnded }, LAUNCH, () => new SayingWorker((emit, id) => { emit({ type: 'component-prove', serving: id, block: 19_000_000 }) }, TEXT))
    expect(await dispatchers.get('CALC_0_1@calc.example')?.(1, 'add', 1, Date.now() + 5000, [1, 2])).toEqual({ ok: true, value: 'fine', proven: true, block: 19_000_000 })
  })

  it('leaves the answer unproven for a mark that names another call', async () => {
    const { runtime, bridge, dispatchers } = recordingRuntime()
    provideComponent({ bridge, backgroundEnded: runtime.backgroundEnded }, LAUNCH, () => new SayingWorker((emit, id) => { emit({ type: 'component-prove', serving: id + 999 }) }, TEXT))
    expect(await dispatchers.get('CALC_0_1@calc.example')?.(1, 'add', 1, Date.now() + 5000, [1, 2])).toEqual({ ok: true, value: 'fine' })
  })

  it('carries the words a component gave for a call that ends unavailable, as the words of the failure, and no words for another failure', async () => {
    const { runtime, bridge, dispatchers } = recordingRuntime()
    provideComponent({ bridge, backgroundEnded: runtime.backgroundEnded }, LAUNCH, () => new SayingWorker((emit, id) => { emit({ type: 'component-unavailable', serving: id, words: 'a sentence' }) }, { ok: false, failure: 'unavailable' }))
    expect(await dispatchers.get('CALC_0_1@calc.example')?.(1, 'add', 1, Date.now() + 5000, [1, 2])).toMatchObject({ ok: false, code: 'unavailable', words: 'a sentence' })
    const other = recordingRuntime()
    provideComponent({ bridge: other.bridge, backgroundEnded: other.runtime.backgroundEnded }, LAUNCH, () => new SayingWorker((emit, id) => { emit({ type: 'component-unavailable', serving: id, words: 'a sentence' }) }, { ok: false, failure: 'limit' }))
    const outcome = await other.dispatchers.get('CALC_0_1@calc.example')?.(1, 'add', 1, Date.now() + 5000, [1, 2]) as Record<string, unknown>
    expect(outcome).toMatchObject({ ok: false, code: 'limit' })
    expect(outcome).not.toHaveProperty('words')
  })
})

describe('what a component is told of the proof its caller asked for', () => {
  it('reaches the Worker in the context of the call as the caller asked it, and the call of a caller that asked none carries none', async () => {
    const { runtime, bridge, dispatchers } = recordingRuntime()
    const worker = new FakeWorker()
    provideComponent({ bridge, backgroundEnded: runtime.backgroundEnded }, LAUNCH, () => worker)
    const dispatch = dispatchers.get('CALC_0_1@calc.example') as (...rest: unknown[]) => Promise<unknown>
    await dispatch(1, 'add', 1, Date.now() + 5000, [1, 2], 'with')
    await dispatch(2, 'add', 1, Date.now() + 5000, [1, 2], 'only')
    await dispatch(3, 'add', 1, Date.now() + 5000, [1, 2])
    await dispatch(4, 'add', 1, Date.now() + 5000, [1, 2], 'always')
    const contexts = worker.posted.filter((message): message is Extract<ToComponent, { type: 'component-call' }> => message.type === 'component-call').map((message) => message.context)
    expect(contexts.map((one) => one.proof)).toEqual(['with', 'only', undefined, undefined])
    expect(contexts.map((one) => 'proof' in one)).toEqual([true, true, false, false])
  })
})

describe('a component\'s host document', () => {
  it('provides each code of its launch with the functions the module names, and no other', () => {
    const runtime = createHostRuntime(LAUNCH.codes)
    const provided = provideComponent(runtime, LAUNCH, () => new FakeWorker())
    expect([...runtime.provided().keys()].sort()).toEqual(['CALC_0_1@calc.example', 'OTHER_0_1@calc.example'])
    expect(runtime.provided().get('CALC_0_1@calc.example')).toEqual(['add', 'multiply'])
    expect(Object.keys(provided.implementations.get('CALC_0_1@calc.example') ?? {}).sort()).toEqual(['add', 'multiply'])
  })

  it('starts no Worker until a function is called, then answers through the one Worker', async () => {
    const runtime = createHostRuntime(LAUNCH.codes)
    const workers: FakeWorker[] = []
    const provided = provideComponent(runtime, LAUNCH, () => { const worker = new FakeWorker(); workers.push(worker); return worker })
    expect(workers).toHaveLength(0)
    const add = provided.implementations.get('CALC_0_1@calc.example')?.add as (context: ProvidedCallContext, ...args: unknown[]) => Promise<unknown>
    expect(await add(context(), 1, 2)).toBe('CALC_0_1@calc.example:add')
    const ping = provided.implementations.get('OTHER_0_1@calc.example')?.ping as (context: ProvidedCallContext, ...args: unknown[]) => Promise<unknown>
    expect(await ping(context())).toBe('OTHER_0_1@calc.example:ping')
    expect(workers).toHaveLength(1)
  })

  it('hands the Worker the glue, the folder of its core modules and whether sockets may be named', async () => {
    const runtime = createHostRuntime(LAUNCH.codes)
    const worker = new FakeWorker()
    const provided = provideComponent(runtime, LAUNCH, () => worker)
    await (provided.implementations.get('CALC_0_1@calc.example')?.add as (context: ProvidedCallContext, ...args: unknown[]) => Promise<unknown>)(context(), 1, 2)
    expect(worker.posted[0]).toMatchObject({ type: 'integration-component', role: 'provider', glue: LAUNCH.glue, base: LAUNCH.base, egress: false })
  })

  it('answers a call the browser dispatches through the channel with the Worker\'s value', async () => {
    const { runtime, bridge, dispatchers } = recordingRuntime()
    provideComponent({ bridge, backgroundEnded: runtime.backgroundEnded }, LAUNCH, () => new FakeWorker())
    expect([...runtime.provided().keys()].sort()).toEqual(['CALC_0_1@calc.example', 'OTHER_0_1@calc.example'])
    const outcome = await dispatchers.get('CALC_0_1@calc.example')?.(1, 'multiply', 1, Date.now() + 5000, [2, 3])
    expect(outcome).toEqual({ ok: true, value: 'CALC_0_1@calc.example:multiply' })
  })
})

describe('the lines a component says of a call, in the document', () => {
  /** A component that says a line, naming the call it serves, before it answers. */
  class TalkingWorker extends FakeWorker {
    lines: Array<{ detail: string, fraction?: number }> = [{ detail: '3 of 5 chunks', fraction: 0.6 }, { detail: 'x'.repeat(2_000) }]
    override postMessage (message: ToComponent): void {
      if (message.type === 'component-call') for (const line of this.lines) this.emit({ type: 'component-progress', serving: message.id, ...line })
      super.postMessage(message)
    }
  }

  const callMessage = (id: number) => ({ type: 'call', id, code: 'CALC_0_1@calc.example', fn: 'add', args: [], depth: 1, deadlineAt: Date.now() + 5000 })
  const progressOf = (posted: unknown[]) => posted.filter((message) => (message as { type?: unknown }).type === 'progress')

  it('reach the browser as progress messages of the call, cleaned and cut', async () => {
    const runtime = createHostRuntime(LAUNCH.codes)
    provideComponent(runtime, LAUNCH, () => new TalkingWorker())
    const { port, posted } = recordedPort()
    runtime.accept(port)
    port.onmessage?.({ data: callMessage(9) })
    await flush()
    const lines = progressOf(posted) as Array<{ id: number, detail: string, fraction?: number }>
    expect(lines).toHaveLength(2)
    expect(lines[0]).toEqual({ type: 'progress', id: 9, detail: '3 of 5 chunks', fraction: 0.6 })
    expect(lines[1]?.detail).toHaveLength(100)
    expect(posted.at(-1)).toMatchObject({ type: 'reply', id: 9, ok: true })
  })
})

/** The end of a channel that remembers what the document sent. */
function recordedPort (): { port: Parameters<ReturnType<typeof createHostRuntime>['accept']>[0], posted: unknown[] } {
  const posted: unknown[] = []
  return { posted, port: { start () {}, close () {}, postMessage: (message: unknown) => { posted.push(message) }, onmessage: null } }
}

const flush = async (): Promise<void> => { for (let turn = 0; turn < 6; turn++) await Promise.resolve() }

describe('a component\'s background instance', () => {
  afterEach(() => { vi.useRealTimers() })

  it('is not started when the person did not allow Background execution', async () => {
    const workers: FakeWorker[] = []
    provideComponent(createHostRuntime(LAUNCH.codes), LAUNCH, () => { const worker = new FakeWorker(); workers.push(worker); return worker })
    await flush()
    expect(workers).toHaveLength(0)
  })

  it('is started at once when Background execution is on, as the role of its own Worker', async () => {
    const workers: FakeWorker[] = []
    provideComponent(createHostRuntime(LAUNCH.codes), { ...LAUNCH, background: true }, () => { const worker = new FakeWorker(); worker.hasBackground = true; workers.push(worker); return worker })
    await flush()
    expect(workers).toHaveLength(1)
    expect(workers[0]?.posted[0]).toMatchObject({ type: 'integration-component', role: 'background' })
  })

  it('leaves a component that exports nothing to run there with no Worker running', async () => {
    const workers: FakeWorker[] = []
    const terminated: number[] = []
    provideComponent(createHostRuntime(LAUNCH.codes), { ...LAUNCH, background: true }, () => { const worker = new FakeWorker(); worker.terminate = () => { terminated.push(workers.length) }; workers.push(worker); return worker })
    await flush()
    expect(workers).toHaveLength(1)
    expect(terminated).toHaveLength(1)
  })

  it('tells the browser each time the run ends, and starts it again after a wait', async () => {
    vi.useFakeTimers()
    const runtime = createHostRuntime(LAUNCH.codes)
    const { port, posted } = recordedPort()
    runtime.accept(port)
    const workers: FakeWorker[] = []
    provideComponent(runtime, { ...LAUNCH, background: true }, () => { const worker = new FakeWorker(); worker.hasBackground = true; workers.push(worker); return worker })
    await flush()
    workers[0]?.emit({ type: 'component-background-ended', failure: 'limit' })
    expect(posted).toContainEqual({ type: 'background-ended', failure: 'limit' })
    expect(workers).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1_000)
    await flush()
    expect(workers).toHaveLength(2)
    expect(workers[1]?.posted[0]).toMatchObject({ role: 'background' })
    workers[1]?.emit({ type: 'component-background-ended', failure: undefined })
    expect(posted).toContainEqual({ type: 'background-ended' })
  })
})
