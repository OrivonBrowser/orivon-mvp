import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OrivonUse } from '../../contracts/standards.js'
import type { ComponentLaunch } from '../../main/integration-host/component-launch.js'
import type { ComponentWorker, ProvidedCallContext } from '../../shim/worker/integration-component-host.js'
import type { FromComponent, ToComponent } from '../../shim/worker/integration-component-protocol.js'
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
  const bridge: HostBridge = { ...runtime.bridge, provide: (code, names, dispatch, abort) => { dispatchers.set(code, dispatch); runtime.bridge.provide(code, names, dispatch, abort) } }
  return { runtime, bridge, dispatchers }
}

const context = (): ProvidedCallContext => ({ depth: 1, deadlineAt: Date.now() + 5000, signal: new AbortController().signal, use: (async () => null) as unknown as OrivonUse, progress: () => {} })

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

  const callMessage = (id: number, progress: boolean) => ({ type: 'call', id, code: 'CALC_0_1@calc.example', fn: 'add', args: [], depth: 1, deadlineAt: Date.now() + 5000, ...(progress ? { progress: true } : {}) })
  const progressOf = (posted: unknown[]) => posted.filter((message) => (message as { type?: unknown }).type === 'progress')

  it('reach the browser as progress messages of the call, cleaned and cut, when the browser asked for them', async () => {
    const runtime = createHostRuntime(LAUNCH.codes)
    provideComponent(runtime, LAUNCH, () => new TalkingWorker())
    const { port, posted } = recordedPort()
    runtime.accept(port)
    port.onmessage?.({ data: callMessage(9, true) })
    await flush()
    const lines = progressOf(posted) as Array<{ id: number, detail: string, fraction?: number }>
    expect(lines).toHaveLength(2)
    expect(lines[0]).toEqual({ type: 'progress', id: 9, detail: '3 of 5 chunks', fraction: 0.6 })
    expect(lines[1]?.detail).toHaveLength(100)
    expect(posted.at(-1)).toMatchObject({ type: 'reply', id: 9, ok: true })
  })

  it('go nowhere when the browser did not ask for them, and the component is not told', async () => {
    const runtime = createHostRuntime(LAUNCH.codes)
    provideComponent(runtime, LAUNCH, () => new TalkingWorker())
    const { port, posted } = recordedPort()
    runtime.accept(port)
    port.onmessage?.({ data: callMessage(9, false) })
    await flush()
    expect(progressOf(posted)).toEqual([])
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
