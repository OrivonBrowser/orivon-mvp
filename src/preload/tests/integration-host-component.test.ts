import { describe, expect, it } from 'vitest'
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
  codes: { 'CALC_0_1@calc.example': ['add', 'multiply'], 'OTHER_0_1@calc.example': ['ping'] }
}

class FakeWorker implements ComponentWorker {
  onmessage: ComponentWorker['onmessage'] = null
  onerror: ComponentWorker['onerror'] = null
  onmessageerror: ComponentWorker['onmessageerror'] = null
  posted: ToComponent[] = []
  postMessage (message: ToComponent): void {
    this.posted.push(message)
    if (message.type === 'integration-component') queueMicrotask(() => { this.emit({ type: 'component-ready', background: false }) })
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

const context = (): ProvidedCallContext => ({ depth: 1, deadlineAt: Date.now() + 5000, signal: new AbortController().signal, use: (async () => null) as unknown as OrivonUse })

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
    provideComponent({ bridge }, LAUNCH, () => new FakeWorker())
    expect([...runtime.provided().keys()].sort()).toEqual(['CALC_0_1@calc.example', 'OTHER_0_1@calc.example'])
    const outcome = await dispatchers.get('CALC_0_1@calc.example')?.(1, 'multiply', 1, Date.now() + 5000, [2, 3])
    expect(outcome).toEqual({ ok: true, value: 'CALC_0_1@calc.example:multiply' })
  })
})
