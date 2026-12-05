// What the browser retiring a site's space does to a component's background instance: the instance shares the component's files, so an erasure stops it and a fresh one starts after, and that is
// no ending of the component's own. The browser is told no ending, so no strike counts against the host; no instance starts while an erasure runs or waits.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createStrikes } from '../../integrations/strikes.js'
import type { ComponentLaunch } from '../../main/integration-host/component-launch.js'
import type { ComponentWorker } from '@orivon/shim/worker/integration-component-host.js'
import type { FromComponent, ToComponent } from '@orivon/shim/worker/integration-component-protocol.js'
import { provideComponent } from '../integration-host-component.js'
import { createHostRuntime } from '../integration-host-surface.js'
import type { ChannelEnd, HostBridge, HostDispatch } from '../integration-host-surface.js'

const CODE = 'CALC_0_1@calc.example'
const LAUNCH: ComponentLaunch = { glue: 'https://calc.example/logic/calc.p2/calc.js', base: 'https://calc.example/logic/calc.p2/', egress: false, background: true, codes: { [CODE]: ['add'] } }

/** What every Worker of the document has seen, in the order it happened: the starts of instances and the erasures posted. */
type Event = { readonly at: 'start', readonly role: 'provider' | 'background' } | { readonly at: 'erasure', readonly type: 'component-forget' | 'component-clear', readonly background: number }

/** A component that exports `forgetting`, `clearing` unless `clearing` is false, and something to run in the background: every Worker is ready, an erasure returns after `eachMs` (at once by default), and a background run never ends by itself. */
class Instance implements ComponentWorker {
  onmessage: ComponentWorker['onmessage'] = null
  onerror: ComponentWorker['onerror'] = null
  onmessageerror: ComponentWorker['onmessageerror'] = null
  role: 'provider' | 'background' | undefined
  terminated = false
  constructor (private readonly events: Event[], private readonly alive: () => number, private readonly clearing: boolean, private readonly eachMs: number) {}
  postMessage (message: ToComponent): void {
    if (message.type === 'integration-component') {
      this.role = message.role
      this.events.push({ at: 'start', role: message.role })
      queueMicrotask(() => { this.emit({ type: 'component-ready', background: true }) })
    } else if (message.type === 'component-forget' || message.type === 'component-clear') {
      this.events.push({ at: 'erasure', type: message.type, background: this.alive() })
      const erased = (): void => { this.emit({ type: 'component-erased', id: message.id, outcome: message.type === 'component-clear' && !this.clearing ? 'unsupported' : 'done' }) }
      if (this.eachMs === 0) queueMicrotask(erased)
      else setTimeout(erased, this.eachMs)
    } else if (message.type === 'component-call') {
      queueMicrotask(() => { this.emit({ type: 'component-result', id: message.id, outcome: { ok: true, value: { nodes: [{ tag: 'integer', val: 1n }], root: 0 } } }) })
    }
  }

  terminate (): void { this.terminated = true }
  emit (message: FromComponent): void { if (!this.terminated) this.onmessage?.({ data: message }) }
}

interface FakeEnd extends ChannelEnd { sent: unknown[], arrive: (data: unknown) => void }
const end = (): FakeEnd => {
  const port: FakeEnd = { sent: [], onmessage: null, start: () => {}, close: () => {}, postMessage: (message) => { port.sent.push(message) }, arrive: (data) => { port.onmessage?.({ data }) } }
  return port
}

const settle = async (): Promise<void> => { for (let turn = 0; turn < 80; turn += 1) await Promise.resolve() }

/** A component's host document on a fake channel with Background execution on: the browser's side sends `forget` messages, and `handed` makes a call that serves the site of a stamp. */
function document (clearing = true, eachMs = 0): { port: FakeEnd, workers: Instance[], events: Event[], retire: (id: number, ...stamps: string[]) => void, clear: (id: number) => void, handed: (stamp: string) => Promise<unknown>, backgroundRunning: () => number } {
  const runtime = createHostRuntime(LAUNCH.codes)
  const port = end()
  runtime.accept(port)
  const dispatchers = new Map<string, HostDispatch>()
  const bridge: HostBridge = { ...runtime.bridge, provide: (code, names, dispatch, abort, pull) => { dispatchers.set(code, dispatch); runtime.bridge.provide(code, names, dispatch, abort, pull) } }
  const workers: Instance[] = []
  const events: Event[] = []
  const backgroundRunning = (): number => workers.filter((worker) => worker.role === 'background' && !worker.terminated).length
  provideComponent({ bridge, backgroundEnded: runtime.backgroundEnded }, LAUNCH, () => {
    const worker = new Instance(events, backgroundRunning, clearing, eachMs)
    workers.push(worker)
    return worker
  })
  let next = 100
  return {
    port,
    workers,
    events,
    retire: (id, ...stamps) => { port.arrive({ type: 'forget', id, partitions: stamps }) },
    clear: (id) => { port.arrive({ type: 'forget', id, partitions: [], all: true }) },
    handed: async (stamp) => { next += 1; return await (dispatchers.get(CODE) as HostDispatch)(next, 'add', 1, Date.now() + 5000, [1, 2], undefined, undefined, stamp) },
    backgroundRunning
  }
}

const endings = (port: FakeEnd): unknown[] => port.sent.filter((message) => (message as { type?: string }).type === 'background-ended')
const forgot = (port: FakeEnd): number[] => port.sent.filter((message) => (message as { type?: string }).type === 'forgot').map((message) => (message as { id: number }).id)

describe('a component\'s background instance when the browser retires stamps', () => {
  afterEach(() => { vi.useRealTimers() })

  it('is no ending of the component\'s own: three Deletes in ten minutes tell the browser no ending, so no strike counts and the host stays awake', async () => {
    const { port, workers, retire, backgroundRunning } = document()
    const strikes = createStrikes()
    await settle()
    expect(backgroundRunning()).toBe(1)
    for (let n = 1; n <= 3; n += 1) {
      retire(n, `stamp-${String(n)}`)
      await settle()
    }
    // What the browser counts against a host is each ending it is told.
    for (let at = 0; at < endings(port).length; at += 1) strikes.record('host', 'crash')
    expect(forgot(port)).toEqual([1, 2, 3])
    expect(endings(port)).toEqual([])
    expect(strikes.failing('host')).toBeUndefined()
    expect(strikes.count('host')).toBe(0)
    // Each Delete stopped the instance and started a fresh one: one is running, and three were stopped.
    expect(backgroundRunning()).toBe(1)
    expect(workers.filter((worker) => worker.role === 'background' && worker.terminated)).toHaveLength(3)
  })

  it('is no ending of the component\'s own at a start with stamps owed: they arrive as the instance starts, and nothing is counted', async () => {
    const { port, workers, retire, backgroundRunning } = document()
    // The browser tells what a host that slept missed as soon as it can, before the instance has said it is ready.
    retire(1, 'owed-a', 'owed-b')
    await settle()
    expect(forgot(port)).toEqual([1])
    expect(endings(port)).toEqual([])
    expect(backgroundRunning()).toBe(1)
    expect(workers.filter((worker) => worker.role === 'background')).toHaveLength(2)
  })

  it('still reports an ending the component chose, which counts as it always did', async () => {
    const { port, workers } = document()
    await settle()
    workers.find((worker) => worker.role === 'background')!.emit({ type: 'component-background-ended', failure: 'limit' })
    expect(endings(port)).toEqual([{ type: 'background-ended', failure: 'limit' }])
  })

  it('starts no instance between the batches of stamps a Clear tells a component with no clearing export, which are asked together and run one after the other, and at most the one that the clear\'s own return lets start before them', async () => {
    const { port, workers, events, clear, handed, backgroundRunning } = document(false)
    await settle()
    for (let at = 0; at < 130; at += 1) await handed(`stamp-${String(at)}`)
    clear(9)
    await settle()
    expect(forgot(port)).toEqual([9])
    const erasures = events.filter((event) => event.at === 'erasure')
    expect(erasures.map((event) => event.at === 'erasure' ? event.type : undefined)).toEqual(['component-clear', 'component-forget', 'component-forget', 'component-forget'])
    // No instance runs while any of them is in the component, and none starts between the first batch and the last.
    expect(erasures.every((event) => event.at === 'erasure' && event.background === 0)).toBe(true)
    const between = events.slice(events.indexOf(erasures[1]!), events.indexOf(erasures[3]!))
    expect(between.filter((event) => event.at === 'start')).toEqual([])
    // The stamps are asked only once the clear said the component has none, so an instance may start in that one gap; the first batch stops it again before it enters the component.
    const gap = events.slice(events.indexOf(erasures[0]!), events.indexOf(erasures[1]!))
    expect(gap.filter((event) => event.at === 'start')).toEqual([{ at: 'start', role: 'background' }])
    expect(workers.filter((worker) => worker.role === 'background' && worker.terminated)).toHaveLength(2)
    // Afterwards the instance is running again.
    expect(backgroundRunning()).toBe(1)
    expect(endings(port)).toEqual([])
  })

  it('acknowledges every message of a Clear when the component takes a second for each batch, though the 64 Deletes and the clear together outlast the minute a page\'s handler is given', async () => {
    vi.useFakeTimers()
    const { port, retire, clear } = document(true, 1_000)
    await vi.advanceTimersByTimeAsync(0)
    for (let id = 1; id <= 64; id += 1) retire(id, `stamp-${String(id)}`)
    clear(65)
    // 64 batches one after the other, then the clear: 65 seconds, past the 60 s from the arrival of each message that a page's handler is given.
    await vi.advanceTimersByTimeAsync(70_000)
    expect([...forgot(port)].sort((a, b) => a - b)).toEqual(Array.from({ length: 65 }, (_, at) => at + 1))
  })
})
