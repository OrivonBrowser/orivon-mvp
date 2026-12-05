// What a component's host document does when the browser retires a site's space or every space: it tells the component's Worker, and the browser is told it was handled only
// once the component's export has returned. A failure acknowledges nothing, so the browser keeps owing the stamps.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComponentLaunch } from '../../main/integration-host/component-launch.js'
import { ERASE_MS } from '@orivon/shim/worker/integration-component-host.js'
import type { ComponentWorker } from '@orivon/shim/worker/integration-component-host.js'
import type { ComponentErasure, FromComponent, ToComponent } from '@orivon/shim/worker/integration-component-protocol.js'
import { MAX_HANDED_STAMPS, clearUnsupportedLine, forgetUnsupportedLine } from '../component-forgetting.js'
import { provideComponent } from '../integration-host-component.js'
import { createHostRuntime } from '../integration-host-surface.js'
import type { ChannelEnd, HostBridge, HostDispatch } from '../integration-host-surface.js'

const CODE = 'CALC_0_1@calc.example'
const LAUNCH: ComponentLaunch = { glue: 'https://calc.example/logic/calc.p2/calc.js', base: 'https://calc.example/logic/calc.p2/', egress: false, background: false, codes: { [CODE]: ['add'] } }

type Erase = Extract<ToComponent, { type: 'component-forget' | 'component-clear' }>

/**
 * A component that exports what `exports` says (`forgetting`, `clearing`), and answers an erasure by `answer`, held until a test lets it go. A call it is handed is answered at once.
 */
class ErasingWorker implements ComponentWorker {
  onmessage: ComponentWorker['onmessage'] = null
  onerror: ComponentWorker['onerror'] = null
  onmessageerror: ComponentWorker['onmessageerror'] = null
  posted: ToComponent[] = []
  /** Every erasure the component was asked, in order. */
  erasures: Erase[] = []
  /** What the next erasures are answered, in order, whatever the component exports; when it is empty the exports and `outcome` decide. */
  script: ComponentErasure[] = []
  /** The erasures asked and not yet answered. */
  private readonly held: Erase[] = []
  constructor (private readonly exports: { forgetting: boolean, clearing: boolean }, private readonly hold = true, private readonly outcome: ComponentErasure = 'done') {}
  postMessage (message: ToComponent): void {
    this.posted.push(message)
    if (message.type === 'integration-component') queueMicrotask(() => { this.emit({ type: 'component-ready', background: false }) })
    else if (message.type === 'component-call') queueMicrotask(() => { this.emit({ type: 'component-result', id: message.id, outcome: { ok: true, value: { nodes: [{ tag: 'integer', val: 1n }], root: 0 } } }) })
    else if (message.type === 'component-forget' || message.type === 'component-clear') {
      this.erasures.push(message)
      if (this.hold) this.held.push(message)
      else this.answer(message)
    }
  }

  terminate (): void {}
  emit (message: FromComponent): void { this.onmessage?.({ data: message }) }
  /** The Worker's answer to one erasure: unsupported when the component lacks the export, else the outcome it was given. */
  private answer (message: Erase): void {
    const has = message.type === 'component-forget' ? this.exports.forgetting : this.exports.clearing
    const outcome = this.script.shift() ?? (has ? this.outcome : 'unsupported')
    queueMicrotask(() => { this.emit({ type: 'component-erased', id: message.id, outcome, ...(outcome === 'failed' ? { reason: 'a trap' } : {}) }) })
  }

  /** Lets the oldest held erasure return. */
  release (): void { const next = this.held.shift(); if (next !== undefined) this.answer(next) }
}

interface FakeEnd extends ChannelEnd { sent: unknown[], arrive: (data: unknown) => void }
const end = (): FakeEnd => {
  const port: FakeEnd = { sent: [], onmessage: null, start: () => {}, close: () => {}, postMessage: (message) => { port.sent.push(message) }, arrive: (data) => { port.onmessage?.({ data }) } }
  return port
}

const settle = async (): Promise<void> => { for (let turn = 0; turn < 30; turn += 1) await Promise.resolve() }
const forgot = (port: FakeEnd): number[] => port.sent.filter((message) => (message as { type?: string }).type === 'forgot').map((message) => (message as { id: number }).id)
const conditions = (port: FakeEnd): unknown[] => port.sent.filter((message) => (message as { type?: string }).type === 'condition')

/**
 * The lines the host document wrote of what the component could not be told (`lines`) and of the erasures it did not finish (`unfinished`), which the browser relays to its log for the report; the component host's own
 * lines about a failed export are not among them.
 */
let lines: string[] = []
let unfinished: string[] = []
beforeEach(() => {
  lines = []
  unfinished = []
  vi.spyOn(console, 'warn').mockImplementation((line: unknown) => {
    const text = String(line)
    if (text.startsWith('[orivon] the component has no ')) lines.push(text)
    else if (text.startsWith('[orivon] the component did not finish ')) unfinished.push(text)
  })
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

/** A component's host document on a fake channel: the browser's side sends `forget` messages, and the dispatchers are what a call reaches a function through. */
function document (worker: ErasingWorker): { port: FakeEnd, dispatch: HostDispatch, retire: (id: number, ...stamps: string[]) => void, clear: (id: number) => void, handed: (stamp: string) => Promise<unknown> } {
  const runtime = createHostRuntime(LAUNCH.codes)
  const port = end()
  runtime.accept(port)
  const dispatchers = new Map<string, HostDispatch>()
  const bridge: HostBridge = { ...runtime.bridge, provide: (code, names, dispatch, abort, pull) => { dispatchers.set(code, dispatch); runtime.bridge.provide(code, names, dispatch, abort, pull) } }
  provideComponent({ bridge, backgroundEnded: runtime.backgroundEnded }, LAUNCH, () => worker)
  const dispatch = dispatchers.get(CODE) as HostDispatch
  let next = 100
  return {
    port,
    dispatch,
    retire: (id, ...stamps) => { port.arrive({ type: 'forget', id, partitions: stamps }) },
    clear: (id) => { port.arrive({ type: 'forget', id, partitions: [], all: true }) },
    handed: async (stamp) => { next += 1; return await dispatch(next, 'add', 1, Date.now() + 5000, [1, 2], undefined, undefined, stamp) }
  }
}

describe('a Delete that reaches a component\'s host', () => {
  it('tells the component the stamp, and the browser stops owing it only once the component has returned', async () => {
    const worker = new ErasingWorker({ forgetting: true, clearing: true })
    const { port, retire, handed } = document(worker)
    await handed('stamp-a')
    retire(1, 'stamp-a')
    await settle()
    expect(worker.erasures).toMatchObject([{ type: 'component-forget', partitions: ['stamp-a'] }])
    expect(forgot(port)).toEqual([])
    worker.release()
    await settle()
    expect(forgot(port)).toEqual([1])
  })

  it('acknowledges nothing when the component trapped or threw, so the stamp stays owed', async () => {
    const worker = new ErasingWorker({ forgetting: true, clearing: true }, false, 'failed')
    const { port, retire, handed } = document(worker)
    await handed('stamp-a')
    retire(1, 'stamp-a')
    await settle()
    expect(worker.erasures).toHaveLength(1)
    expect(forgot(port)).toEqual([])
  })

  it('acknowledges a component that does not export forgetting: it can be told nothing more, and one line of counts says what stays', async () => {
    const worker = new ErasingWorker({ forgetting: false, clearing: false }, false)
    const { port, retire, handed } = document(worker)
    await handed('stamp-a')
    await handed('stamp-b')
    retire(1, 'stamp-a', 'stamp-b')
    await settle()
    expect(forgot(port)).toEqual([1])
    expect(lines).toEqual([forgetUnsupportedLine(2)])
    expect(conditions(port)).toEqual([])
  })

  it('says nothing of a Delete the component heard', async () => {
    const worker = new ErasingWorker({ forgetting: true, clearing: true }, false)
    const { port, retire, handed } = document(worker)
    await handed('stamp-a')
    retire(1, 'stamp-a')
    await settle()
    expect(forgot(port)).toEqual([1])
    expect(lines).toEqual([])
  })

  it('tells each batch in the order the browser sent it, one at a time', async () => {
    const worker = new ErasingWorker({ forgetting: true, clearing: true })
    const { port, retire } = document(worker)
    retire(1, 'a', 'b')
    retire(2, 'c')
    await settle()
    expect(worker.erasures.map((erasure) => erasure.type === 'component-forget' ? erasure.partitions : [])).toEqual([['a', 'b']])
    worker.release()
    await settle()
    expect(worker.erasures.map((erasure) => erasure.type === 'component-forget' ? erasure.partitions : [])).toEqual([['a', 'b'], ['c']])
    expect(forgot(port)).toEqual([1])
    worker.release()
    await settle()
    expect(forgot(port)).toEqual([1, 2])
  })
})

describe('a Clear that reaches a component\'s host', () => {
  it('calls the component\'s clear, and the browser stops owing only once it has returned', async () => {
    const worker = new ErasingWorker({ forgetting: true, clearing: true })
    const { port, clear, handed } = document(worker)
    await handed('stamp-a')
    clear(4)
    await settle()
    expect(worker.erasures).toEqual([{ type: 'component-clear', id: expect.any(Number) as unknown as number }])
    expect(forgot(port)).toEqual([])
    worker.release()
    await settle()
    expect(forgot(port)).toEqual([4])
    expect(conditions(port)).toEqual([])
  })

  it('acknowledges nothing when the component\'s clear trapped, and tells it again at the next Clear', async () => {
    const worker = new ErasingWorker({ forgetting: true, clearing: true }, false, 'failed')
    const { port, clear } = document(worker)
    clear(4)
    await settle()
    expect(forgot(port)).toEqual([])
    clear(5)
    await settle()
    expect(worker.erasures.filter((erasure) => erasure.type === 'component-clear')).toHaveLength(2)
  })

  it('tells a component with no clear export every stamp it was handed, and says so in one line of counts once it has returned, never as a note on its row', async () => {
    const worker = new ErasingWorker({ forgetting: true, clearing: false })
    const { port, clear, handed } = document(worker)
    await handed('stamp-a')
    await handed('stamp-b')
    await handed('stamp-a')
    clear(4)
    await settle()
    expect(worker.erasures.map((erasure) => erasure.type)).toEqual(['component-clear'])
    worker.release()
    await settle()
    expect(worker.erasures[1]).toMatchObject({ type: 'component-forget', partitions: ['stamp-b', 'stamp-a'] })
    expect(forgot(port)).toEqual([])
    expect(lines).toEqual([])
    worker.release()
    await settle()
    expect(forgot(port)).toEqual([4])
    expect(lines).toEqual([clearUnsupportedLine(2, 2)])
    expect(conditions(port)).toEqual([])
  })

  it('says it was told nothing when the host was handed no stamp since it started, which is what a host that slept through more than the browser keeps owed hears', async () => {
    const worker = new ErasingWorker({ forgetting: true, clearing: false }, false)
    const { port, clear } = document(worker)
    clear(1)
    await settle()
    expect(forgot(port)).toEqual([1])
    expect(worker.erasures.map((erasure) => erasure.type)).toEqual(['component-clear'])
    expect(lines).toEqual([clearUnsupportedLine(0, 0)])
    expect(conditions(port)).toEqual([])
  })

  it('says it told nothing of the stamps handed when the component has neither export, and still acknowledges', async () => {
    const worker = new ErasingWorker({ forgetting: false, clearing: false }, false)
    const { port, clear, handed } = document(worker)
    await handed('stamp-a')
    await handed('stamp-b')
    await handed('stamp-c')
    clear(1)
    await settle()
    expect(forgot(port)).toEqual([1])
    expect(lines).toEqual([clearUnsupportedLine(3, 0)])
  })

  it('words each case so a person reads what stays: the counts are in the line and no stamp is', () => {
    expect(forgetUnsupportedLine(5)).toContain('5 stamps')
    expect(clearUnsupportedLine(0, 0)).toContain('no stamp')
    expect(clearUnsupportedLine(7, 3)).toContain('3 stamps')
    expect(clearUnsupportedLine(7, 0)).toContain('7 stamps')
    for (const line of [forgetUnsupportedLine(5), clearUnsupportedLine(0, 0), clearUnsupportedLine(7, 3), clearUnsupportedLine(7, 0)]) expect(line.startsWith('[orivon] ')).toBe(true)
  })

  it('tells the stamps 64 at a time, and acknowledges only after the last batch', async () => {
    const worker = new ErasingWorker({ forgetting: true, clearing: false }, false)
    const { port, clear, handed } = document(worker)
    for (let at = 0; at < 130; at += 1) await handed(`stamp-${String(at)}`)
    clear(9)
    await settle()
    const batches = worker.erasures.filter((erasure) => erasure.type === 'component-forget').map((erasure) => (erasure as Extract<Erase, { type: 'component-forget' }>).partitions.length)
    expect(batches).toEqual([64, 64, 2])
    expect(forgot(port)).toEqual([9])
    expect(lines).toEqual([clearUnsupportedLine(130, 130)])
  })

  it('acknowledges nothing, and writes no line of counts, when a batch of the stamps failed: the one line it writes says the erasure was not finished', async () => {
    const worker = new ErasingWorker({ forgetting: true, clearing: false }, false)
    worker.script = ['unsupported', 'failed']
    const { port, clear, handed } = document(worker)
    await handed('stamp-a')
    clear(4)
    await settle()
    expect(worker.erasures.map((erasure) => erasure.type)).toEqual(['component-clear', 'component-forget'])
    expect(forgot(port)).toEqual([])
    expect(lines).toEqual([])
    expect(unfinished).toHaveLength(1)
    expect(unfinished[0]).toContain('1 of the retirements')
    expect(unfinished[0]).not.toContain('stamp-a')
  })

  it('forgets a stamp that was told, so a later Clear does not tell it again', async () => {
    const worker = new ErasingWorker({ forgetting: true, clearing: false }, false)
    const { port, retire, clear, handed } = document(worker)
    await handed('stamp-a')
    await handed('stamp-b')
    retire(1, 'stamp-a')
    await settle()
    clear(2)
    await settle()
    const told = worker.erasures.filter((erasure) => erasure.type === 'component-forget').map((erasure) => (erasure as Extract<Erase, { type: 'component-forget' }>).partitions)
    expect(told).toEqual([['stamp-a'], ['stamp-b']])
    clear(3)
    await settle()
    expect(worker.erasures.filter((erasure) => erasure.type === 'component-forget')).toHaveLength(2)
    expect(forgot(port)).toEqual([1, 2, 3])
  })

  it('says nothing when a Clear is heard by the component\'s own export, whatever an earlier one left', async () => {
    const worker = new ErasingWorker({ forgetting: true, clearing: true }, false)
    worker.script = ['unsupported', 'done']
    const { port, clear } = document(worker)
    clear(1)
    await settle()
    expect(lines).toEqual([clearUnsupportedLine(0, 0)])
    clear(2)
    await settle()
    expect(lines).toEqual([clearUnsupportedLine(0, 0)])
    expect(conditions(port)).toEqual([])
    expect(forgot(port)).toEqual([1, 2])
  })

  it('remembers at most MAX_HANDED_STAMPS stamps, dropping the oldest', async () => {
    const worker = new ErasingWorker({ forgetting: true, clearing: false }, false)
    const { port, clear, handed } = document(worker)
    for (let at = 0; at < MAX_HANDED_STAMPS + 3; at += 1) await handed(`s${String(at)}`)
    clear(1)
    while (forgot(port).length === 0) await new Promise<void>((resolve) => { setTimeout(resolve, 5) })
    const told = worker.erasures.filter((erasure) => erasure.type === 'component-forget').flatMap((erasure) => (erasure as Extract<Erase, { type: 'component-forget' }>).partitions)
    expect(told).toHaveLength(MAX_HANDED_STAMPS)
    expect(told[0]).toBe('s3')
    expect(told.at(-1)).toBe(`s${String(MAX_HANDED_STAMPS + 2)}`)
  })
})

describe('the lines the document writes while several retirements are being told together', () => {
  const retireEach = (host: ReturnType<typeof document>, count: number): void => { for (let at = 1; at <= count; at += 1) host.retire(at, `stamp-${String(at)}`) }

  it('is one line of counts for a Clear of 64 messages and the clear, which names the Clear, never a line for each message', async () => {
    const worker = new ErasingWorker({ forgetting: false, clearing: false }, false)
    const host = document(worker)
    for (let at = 1; at <= 64; at += 1) await host.handed(`stamp-${String(at)}`)
    retireEach(host, 64)
    host.clear(65)
    // Each of the 65 erasures takes its turns in the component, one after the other.
    for (let turn = 0; turn < 40 && forgot(host.port).length < 65; turn += 1) await settle()
    expect(forgot(host.port)).toHaveLength(65)
    expect(lines).toEqual([clearUnsupportedLine(64, 0)])
    expect(lines[0]).toContain('Clear')
  })

  it('is one line that sums the stamps of the Deletes told together, and a line of its own for a Delete told after they were settled', async () => {
    const worker = new ErasingWorker({ forgetting: false, clearing: false }, false)
    const host = document(worker)
    for (let at = 1; at <= 4; at += 1) await host.handed(`stamp-${String(at)}`)
    host.retire(1, 'stamp-1')
    host.retire(2, 'stamp-2', 'stamp-3')
    await settle()
    expect(lines).toEqual([forgetUnsupportedLine(3)])
    host.retire(3, 'stamp-4')
    await settle()
    expect(lines).toEqual([forgetUnsupportedLine(3), forgetUnsupportedLine(1)])
  })

  it('is no line when the Clear was heard by the component\'s own export, though the Deletes before it could not be told', async () => {
    const worker = new ErasingWorker({ forgetting: false, clearing: true }, false)
    const host = document(worker)
    for (let at = 1; at <= 3; at += 1) await host.handed(`stamp-${String(at)}`)
    retireEach(host, 3)
    host.clear(4)
    await settle()
    expect(forgot(host.port)).toEqual([1, 2, 3, 4])
    expect(lines).toEqual([])
  })

  it('writes the line once the last of the retirements it covers has settled, and not before', async () => {
    const worker = new ErasingWorker({ forgetting: false, clearing: false })
    const host = document(worker)
    await host.handed('stamp-1')
    await host.handed('stamp-2')
    host.retire(1, 'stamp-1')
    host.retire(2, 'stamp-2')
    await settle()
    worker.release()
    await settle()
    expect(lines).toEqual([])
    worker.release()
    await settle()
    expect(lines).toEqual([forgetUnsupportedLine(2)])
  })
})

describe('an erasure the component did not finish', () => {
  it('writes one line for a Delete the component trapped on, which says nothing of a stamp', async () => {
    const worker = new ErasingWorker({ forgetting: true, clearing: true }, false, 'failed')
    const { port, retire, handed } = document(worker)
    await handed('stamp-a')
    retire(1, 'stamp-a')
    await settle()
    expect(forgot(port)).toEqual([])
    expect(unfinished).toHaveLength(1)
    expect(unfinished[0]).toContain('failed')
    expect(unfinished[0]).not.toContain('stamp-a')
    expect(lines).toEqual([])
  })

  it('writes one line for an erasure that ran out of time, and the browser still owes what it did not finish', async () => {
    vi.useFakeTimers()
    const worker = new ErasingWorker({ forgetting: true, clearing: true })
    const { port, retire, handed } = document(worker)
    await handed('stamp-a')
    retire(1, 'stamp-a')
    await vi.advanceTimersByTimeAsync(ERASE_MS + 1)
    expect(forgot(port)).toEqual([])
    expect(unfinished).toHaveLength(1)
    expect(unfinished[0]).toContain('ran out of time')
    expect(unfinished[0]).not.toContain('stamp-a')
  })

  it('writes one line for the retirements told together that ran out of time, however many they were, and counts them', async () => {
    vi.useFakeTimers()
    const worker = new ErasingWorker({ forgetting: true, clearing: true })
    const { port, retire } = document(worker)
    for (let id = 1; id <= 3; id += 1) retire(id, `stamp-${String(id)}`)
    await vi.advanceTimersByTimeAsync(3 * ERASE_MS + 1)
    expect(forgot(port)).toEqual([])
    expect(unfinished).toHaveLength(1)
    expect(unfinished[0]).toContain('3 of the retirements')
    expect(unfinished[0]).toContain('ran out of time')
  })

  it('keeps the Deletes told with a Clear that failed in its one line: how many stamps the component could not be told stays in it', async () => {
    const worker = new ErasingWorker({ forgetting: false, clearing: false }, false)
    worker.script = ['unsupported', 'failed']
    const { port, retire, clear } = document(worker)
    retire(1, 'stamp-a', 'stamp-b')
    clear(2)
    await settle()
    expect(forgot(port)).toEqual([1])
    expect(lines).toEqual([])
    expect(unfinished).toHaveLength(1)
    expect(unfinished[0]).toContain('1 of the retirements')
    expect(unfinished[0]).toContain(forgetUnsupportedLine(2).replace('[orivon] ', ''))
    expect(unfinished[0]).not.toContain('stamp-a')
  })
})
