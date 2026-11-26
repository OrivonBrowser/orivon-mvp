import { describe, expect, it, vi } from 'vitest'
import type { OrivonUse } from '../../../contracts/standards.js'
import { UNBOUNDED_REMAINING_MS, createComponentHost } from '../integration-component-host.js'
import type { ComponentWorker, ProvidedCallContext } from '../integration-component-host.js'
import type { NetSession } from '../integration-component-net.js'
import type { FromComponent, NetOutcome, ToComponent } from '../integration-component-protocol.js'
import { integer, text } from './support/component-logic.js'

class FakeWorker implements ComponentWorker {
  onmessage: ComponentWorker['onmessage'] = null
  onerror: ComponentWorker['onerror'] = null
  onmessageerror: ComponentWorker['onmessageerror'] = null
  posted: ToComponent[] = []
  terminated = false
  postMessage (message: ToComponent): void { this.posted.push(message) }
  terminate (): void { this.terminated = true }
  emit (message: FromComponent): void { this.onmessage?.({ data: message }) }
  calls (): Array<Extract<ToComponent, { type: 'component-call' }>> { return this.posted.filter((message): message is Extract<ToComponent, { type: 'component-call' }> => message.type === 'component-call') }
  replies (): Array<Extract<ToComponent, { type: 'component-uses-reply' }>> { return this.posted.filter((message): message is Extract<ToComponent, { type: 'component-uses-reply' }> => message.type === 'component-uses-reply') }
}

const settled = async (): Promise<void> => { for (let turn = 0; turn < 6; turn += 1) await Promise.resolve() }

function rig (use: OrivonUse = (async () => null) as unknown as OrivonUse, network: { egress?: () => Promise<boolean>, net?: () => NetSession, offline?: boolean } = {}): {
  workers: FakeWorker[]
  host: ReturnType<typeof createComponentHost>
  context: (overrides?: Partial<ProvidedCallContext>) => ProvidedCallContext
  timers: Array<{ callback: () => void, ms: number, cleared: boolean }>
  clock: { now: number }
} {
  const workers: FakeWorker[] = []
  const timers: Array<{ callback: () => void, ms: number, cleared: boolean }> = []
  const clock = { now: 1000 }
  const host = createComponentHost({
    createWorker: () => {
      const worker = new FakeWorker()
      workers.push(worker)
      return worker
    },
    start: { glue: 'https://x.example/g.js', base: 'https://x.example/' },
    use,
    ...network,
    now: () => clock.now,
    setTimer: (callback, ms) => { const timer = { callback, ms, cleared: false }; timers.push(timer); return timer },
    clearTimer: (timer) => { (timer as { cleared: boolean }).cleared = true }
  })
  const context = (overrides: Partial<ProvidedCallContext> = {}): ProvidedCallContext => ({
    depth: 0, deadlineAt: clock.now + 5000, signal: new AbortController().signal, use: (async () => null) as unknown as OrivonUse, progress: () => {}, ...overrides
  })
  return { workers, host, context, timers, clock }
}

const ready = async (worker: FakeWorker, background = false): Promise<void> => { worker.emit({ type: 'component-ready', background }); await settled() }
const answer = async (worker: FakeWorker, id: number, value = integer(1)): Promise<void> => { worker.emit({ type: 'component-result', id, outcome: { ok: true, value } }); await settled() }

describe('the host document\'s half of a component', () => {
  it('starts the Worker on the first call and posts the call as a table with what remains of its time', async () => {
    const { host, workers, context, clock } = rig()
    const result = host.call('CALC_0_1@x.eth', 'add', [1, 2], context({ depth: 2, deadlineAt: clock.now + 3000 }))
    await settled()
    expect(workers).toHaveLength(1)
    expect(workers[0]!.posted[0]).toMatchObject({ type: 'integration-component', role: 'provider', glue: 'https://x.example/g.js', base: 'https://x.example/', egress: false })
    expect(workers[0]!.calls()).toHaveLength(0)
    await ready(workers[0]!)
    const [sent] = workers[0]!.calls()
    expect(sent).toMatchObject({ code: 'CALC_0_1@x.eth', function: 'add', context: { depth: 2, remainingMs: 3000 } })
    expect(sent!.args).toEqual([integer(1), integer(2)])
    await answer(workers[0]!, sent!.id, integer(3))
    expect(await result).toBe(3)
  })

  it('keeps one call in flight: the next goes to the Worker only when the first has answered', async () => {
    const { host, workers, context } = rig()
    const first = host.call('C', 'add', [1, 1], context())
    const second = host.call('C', 'add', [2, 2], context())
    await ready((await settledWorker(workers))!)
    expect(workers[0]!.calls()).toHaveLength(1)
    await answer(workers[0]!, workers[0]!.calls()[0]!.id, integer(2))
    expect(await first).toBe(2)
    expect(workers[0]!.calls()).toHaveLength(2)
    await answer(workers[0]!, workers[0]!.calls()[1]!.id, integer(4))
    expect(await second).toBe(4)
  })

  it('passes the failure the component returned as the code of the rejection', async () => {
    const { host, workers, context } = rig()
    const result = host.call('C', 'divide', [1, 0], context())
    await ready((await settledWorker(workers))!)
    workers[0]!.emit({ type: 'component-result', id: workers[0]!.calls()[0]!.id, outcome: { ok: false, failure: 'limit' } })
    await expect(result).rejects.toMatchObject({ code: 'limit' })
  })

  it('reads an answer that is not a table of this language as invalid', async () => {
    const { host, workers, context } = rig()
    const result = host.call('C', 'add', [1, 1], context())
    await ready((await settledWorker(workers))!)
    await answer(workers[0]!, workers[0]!.calls()[0]!.id, { nodes: [{ tag: 'array-of', val: [0] }], root: 0 })
    await expect(result).rejects.toMatchObject({ code: 'invalid' })
  })

  it('stops a Worker whose call outlives its deadline, rejects the call as timed out and starts a fresh Worker for the next', async () => {
    const { host, workers, context, timers } = rig()
    const spinning = host.call('C', 'spin', [], context())
    const behind = host.call('C', 'add', [1, 1], context({ deadlineAt: 10 ** 9 }))
    await ready((await settledWorker(workers))!)
    timers[0]!.callback()
    await expect(spinning).rejects.toMatchObject({ code: 'timeout' })
    expect(workers[0]!.terminated).toBe(true)
    await settled()
    expect(workers).toHaveLength(2)
    await ready(workers[1]!)
    await answer(workers[1]!, workers[1]!.calls()[0]!.id, integer(2))
    expect(await behind).toBe(2)
    expect(workers[0]!.calls()).toHaveLength(1)
  })

  it('drops a call that outlives its deadline while it waits, and never sends it', async () => {
    const { host, workers, context, timers } = rig()
    const first = host.call('C', 'add', [1, 1], context())
    const waiting = host.call('C', 'add', [2, 2], context())
    await ready((await settledWorker(workers))!)
    timers[2]!.callback()
    await expect(waiting).rejects.toMatchObject({ code: 'timeout' })
    expect(workers[0]!.terminated).toBe(false)
    await answer(workers[0]!, workers[0]!.calls()[0]!.id)
    await first
    expect(workers[0]!.calls()).toHaveLength(1)
  })

  it('clears a call\'s timer once it has answered', async () => {
    const { host, workers, context, timers } = rig()
    const result = host.call('C', 'add', [1, 1], context())
    await ready((await settledWorker(workers))!)
    await answer(workers[0]!, workers[0]!.calls()[0]!.id)
    await result
    expect(timers[0]!.cleared).toBe(true)
  })

  it('does not start a call whose asker has already left', async () => {
    const { host, workers, context } = rig()
    const aborted = new AbortController()
    aborted.abort()
    await expect(host.call('C', 'add', [1, 1], context({ signal: aborted.signal }))).rejects.toMatchObject({ code: 'unavailable' })
    expect(workers[0]?.calls() ?? []).toHaveLength(0)
  })

  it('answers the component\'s own call of a code on the integration\'s own behalf, and one made for the call it serves through that call', async () => {
    const own = { echo: async (value: string) => `own:${value}` }
    const bound = { echo: async (value: string) => `bound:${value}` }
    const { host, workers, context } = rig((async () => own) as unknown as OrivonUse)
    const result = host.call('C', 'relay', [], context({ use: (async () => bound) as unknown as OrivonUse }))
    await ready((await settledWorker(workers))!)
    const worker = workers[0]!
    const id = worker.calls()[0]!.id
    worker.emit({ type: 'component-uses', id: 1, code: 'ECHO', function: 'echo', args: [text('a')], serving: id })
    worker.emit({ type: 'component-uses', id: 2, code: 'ECHO', function: 'echo', args: [text('b')], serving: undefined })
    worker.emit({ type: 'component-uses', id: 3, code: 'ECHO', function: 'echo', args: [text('c')], serving: id + 99 })
    await settled()
    expect(worker.replies().sort((a, b) => a.id - b.id).map((reply) => [reply.id, reply.outcome])).toEqual([
      [1, { ok: true, value: text('bound:a') }],
      [2, { ok: true, value: text('own:b') }],
      [3, { ok: false, failure: 'invalid' }]
    ])
    await answer(worker, id)
    await result
  })

  it('tells the component a code nobody provides is unavailable, and a function the code lacks is invalid', async () => {
    const { host, workers, context } = rig((async (code: string) => code === 'HERE' ? { echo: async () => 'x' } : null) as unknown as OrivonUse)
    void host.call('C', 'relay', [], context())
    await ready((await settledWorker(workers))!)
    const worker = workers[0]!
    worker.emit({ type: 'component-uses', id: 1, code: 'GONE', function: 'echo', args: [], serving: undefined })
    worker.emit({ type: 'component-uses', id: 2, code: 'HERE', function: 'missing', args: [], serving: undefined })
    await settled()
    expect(worker.replies().sort((a, b) => a.id - b.id).map((reply) => reply.outcome)).toEqual([{ ok: false, failure: 'unavailable' }, { ok: false, failure: 'invalid' }])
  })

  it('passes the code a refused request carried to the component, and reads any other error as unavailable', async () => {
    const refusing = { echo: async (value: string) => { throw Object.assign(new Error('no'), { code: value }) } }
    const { host, workers, context } = rig((async () => refusing) as unknown as OrivonUse)
    void host.call('C', 'relay', [], context())
    await ready((await settledWorker(workers))!)
    const worker = workers[0]!
    worker.emit({ type: 'component-uses', id: 1, code: 'E', function: 'echo', args: [text('denied')], serving: undefined })
    worker.emit({ type: 'component-uses', id: 2, code: 'E', function: 'echo', args: [text('surprise')], serving: undefined })
    await settled()
    expect(worker.replies().sort((a, b) => a.id - b.id).map((reply) => reply.outcome)).toEqual([{ ok: false, failure: 'denied' }, { ok: false, failure: 'unavailable' }])
  })

  it('rejects the waiting calls unavailable when the Worker cannot start the component, and tries a fresh Worker for the next', async () => {
    const { host, workers, context } = rig()
    const result = host.call('C', 'add', [1, 1], context())
    await settled()
    workers[0]!.emit({ type: 'component-failed', reason: 'its glue names sockets' })
    await expect(result).rejects.toMatchObject({ code: 'unavailable' })
    expect(workers[0]!.terminated).toBe(true)
    void host.call('C', 'add', [1, 1], context())
    await settled()
    expect(workers).toHaveLength(2)
  })

  it('logs why a component did not start, naming what it lacks', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const { host, workers, context } = rig()
      const result = host.call('C', 'add', [1, 1], context())
      await settled()
      workers[0]!.emit({ type: 'component-failed', reason: 'its code links lib.hash@0.1.0, which its site declares no library for' })
      await expect(result).rejects.toMatchObject({ code: 'unavailable' })
      expect(warn.mock.calls.flat().join(' ')).toContain('lib.hash@0.1.0')
    } finally { warn.mockRestore() }
  })

  it('rejects the call in flight when the Worker fails', async () => {
    const { host, workers, context } = rig()
    const result = host.call('C', 'add', [1, 1], context())
    await ready((await settledWorker(workers))!)
    workers[0]!.onerror?.({})
    await expect(result).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('closes for good: it stops the Worker, rejects every call waiting and refuses the next', async () => {
    const { host, workers, context } = rig()
    const first = host.call('C', 'add', [1, 1], context())
    const second = host.call('C', 'add', [2, 2], context())
    await ready((await settledWorker(workers))!)
    host.close()
    await expect(first).rejects.toMatchObject({ code: 'unavailable' })
    await expect(second).rejects.toMatchObject({ code: 'unavailable' })
    expect(workers[0]!.terminated).toBe(true)
    await expect(host.call('C', 'add', [3, 3], context())).rejects.toMatchObject({ code: 'unavailable' })
  })
})

describe('the lines a component says of the call it serves', () => {
  async function serving () {
    const lines: Array<[string, number | undefined]> = []
    const { host, workers, context } = rig()
    const result = host.call('C', 'add', [1, 1], context({ progress: (detail, fraction) => { lines.push([detail, fraction]) } }))
    await ready((await settledWorker(workers))!)
    const worker = workers[0]!
    return { worker, id: worker.calls()[0]!.id, lines, result, host }
  }

  it('hands a line the Worker names the call by to the progress of that call\'s context', async () => {
    const { worker, id, lines, result } = await serving()
    worker.emit({ type: 'component-progress', serving: id, detail: '3 of 5 chunks', fraction: 0.6 })
    worker.emit({ type: 'component-progress', serving: id, detail: 'no fraction' })
    expect(lines).toEqual([['3 of 5 chunks', 0.6], ['no fraction', undefined]])
    await answer(worker, id)
    await result
  })

  it('drops a line that names another call, one that comes after the call ended, and one that is not text', async () => {
    const { worker, id, lines, result } = await serving()
    worker.emit({ type: 'component-progress', serving: id + 1, detail: 'another call' })
    worker.emit({ type: 'component-progress', serving: id, detail: 7 as unknown as string })
    worker.emit({ type: 'component-progress', serving: id, detail: undefined as unknown as string })
    await answer(worker, id)
    await result
    worker.emit({ type: 'component-progress', serving: id, detail: 'too late' })
    expect(lines).toEqual([])
  })

  it('is not hurt by a progress that throws: the call still answers', async () => {
    const { host, workers, context } = rig()
    const result = host.call('C', 'add', [1, 1], context({ progress: () => { throw new Error('the bridge broke') } }))
    await ready((await settledWorker(workers))!)
    const worker = workers[0]!
    const id = worker.calls()[0]!.id
    worker.emit({ type: 'component-progress', serving: id, detail: 'a line' })
    await answer(worker, id, integer(2))
    expect(await result).toBe(2)
  })

  it('takes no line from the background instance, which serves no call', async () => {
    const lines: string[] = []
    const { host, workers, context } = rig()
    void host.call('C', 'add', [1, 1], context({ progress: (detail) => { lines.push(detail) } }))
    await ready((await settledWorker(workers))!)
    const started = host.background.start()
    await settled()
    await ready(workers[1]!, true)
    await started
    workers[1]!.emit({ type: 'component-progress', serving: workers[0]!.calls()[0]!.id, detail: 'from the background' })
    expect(lines).toEqual([])
  })
})

describe('the background instance', () => {
  it('starts a second Worker in its own role and says whether the component has something to run there', async () => {
    const { host, workers } = rig()
    const started = host.background.start()
    await settled()
    expect(workers[0]!.posted[0]).toMatchObject({ role: 'background' })
    await ready(workers[0]!, true)
    expect(await started).toBe(true)
    expect(workers[0]!.terminated).toBe(false)
  })

  it('stops a Worker whose component has nothing to run between calls', async () => {
    const { host, workers } = rig()
    const started = host.background.start()
    await settled()
    await ready(workers[0]!, false)
    expect(await started).toBe(false)
    expect(workers[0]!.terminated).toBe(true)
  })

  it('shares nothing with the instance that serves calls: it is another Worker, and answers a request of its own only on the integration\'s behalf', async () => {
    const own = { echo: async () => 'own' }
    const { host, workers, context } = rig((async () => own) as unknown as OrivonUse)
    void host.call('C', 'add', [1, 1], context())
    await ready((await settledWorker(workers))!)
    const started = host.background.start()
    await settled()
    expect(workers).toHaveLength(2)
    await ready(workers[1]!, true)
    await started
    workers[1]!.emit({ type: 'component-uses', id: 1, code: 'E', function: 'echo', args: [], serving: workers[0]!.calls()[0]!.id })
    workers[1]!.emit({ type: 'component-uses', id: 2, code: 'E', function: 'echo', args: [], serving: undefined })
    await settled()
    expect(workers[1]!.replies().sort((a, b) => a.id - b.id).map((reply) => reply.outcome)).toEqual([{ ok: false, failure: 'invalid' }, { ok: true, value: text('own') }])
  })

  it('tells its listener how the run ended, and starts again afterwards', async () => {
    const { host, workers } = rig()
    const ended: unknown[] = []
    host.background.onEnded((failure) => { ended.push(failure) })
    const started = host.background.start()
    await settled()
    await ready(workers[0]!, true)
    await started
    workers[0]!.emit({ type: 'component-background-ended', failure: 'limit' })
    expect(ended).toEqual(['limit'])
    const again = host.background.start()
    await settled()
    expect(workers).toHaveLength(2)
    await ready(workers[1]!, true)
    expect(await again).toBe(true)
  })

  it('stops with the host', async () => {
    const { host, workers } = rig()
    const started = host.background.start()
    await settled()
    await ready(workers[0]!, true)
    await started
    host.close()
    expect(workers[0]!.terminated).toBe(true)
  })
})

/** The first Worker, once the host has made it. */
async function settledWorker (workers: FakeWorker[]): Promise<FakeWorker | undefined> {
  await settled()
  return workers[0]
}

describe('a Worker that is still starting', () => {
  it('survives the first call\'s deadline and serves the next call', async () => {
    const { host, workers, context, timers } = rig()
    const first = host.call('CALC_0_1@x.eth', 'add', [1, 2], context())
    await settled()
    timers.find((timer) => timer.ms === 5000)!.callback()
    await expect(first).rejects.toMatchObject({ code: 'timeout' })
    expect(workers[0]!.terminated).toBe(false)
    const second = host.call('CALC_0_1@x.eth', 'add', [3, 4], context())
    await settled()
    await ready(workers[0]!)
    expect(workers).toHaveLength(1)
    await answer(workers[0]!, workers[0]!.calls()[0]!.id)
    await expect(second).resolves.toBe(1)
  })

  it('is stopped by its own start timer when it never becomes ready', async () => {
    const { host, workers, context, timers } = rig()
    const first = host.call('CALC_0_1@x.eth', 'add', [1, 2], context({ deadlineAt: 1000 + 10 ** 9 }))
    await settled()
    timers.find((timer) => timer.ms === 30_000)!.callback()
    await expect(first).rejects.toMatchObject({ code: 'unavailable' })
    expect(workers[0]!.terminated).toBe(true)
  })
})


/** A session that answers every request with `outcome` and notes the requests and its own end. */
function fakeSession (outcome: NetOutcome = { ok: true, value: { kind: 'done' } }): NetSession & { requests: unknown[], closed: boolean } {
  const session = { requests: [] as unknown[], closed: false, handle: async (request: unknown) => { session.requests.push(request); return outcome }, close: () => { session.closed = true } }
  return session
}

describe('a component that holds the network', () => {
  const netMessage = (id: number, request: unknown = { op: 'lookup', hostname: 'a.example' }): FromComponent => ({ type: 'component-net', id, request } as FromComponent)
  const netReplies = (worker: FakeWorker): Array<Extract<ToComponent, { type: 'component-net-reply' }>> => worker.posted.filter((message): message is Extract<ToComponent, { type: 'component-net-reply' }> => message.type === 'component-net-reply')

  it('starts the Worker with sockets only when the browser says the integration holds its network at that start', async () => {
    let holds = true
    const sessions: Array<ReturnType<typeof fakeSession>> = []
    const { host, workers, context } = rig(undefined, { egress: async () => holds, net: () => { sessions.push(fakeSession()); return sessions.at(-1)! } })
    const first = host.call('C', 'add', [1, 1], context())
    await settled()
    expect(workers[0]!.posted[0]).toMatchObject({ type: 'integration-component', egress: true })
    await ready(workers[0]!)
    holds = false
    workers[0]!.emit({ type: 'component-failed', reason: 'the browser ended the component' })
    await expect(first).rejects.toMatchObject({ code: 'unavailable' })
    host.call('C', 'add', [1, 1], context()).catch(() => undefined)
    await settled()
    expect(workers).toHaveLength(2)
    expect(workers[1]!.posted[0]).toMatchObject({ type: 'integration-component', egress: false })
    expect(sessions).toHaveLength(1)
  })

  it('starts every Worker socketless when the document was given no network, whatever the browser would say', async () => {
    const { host, workers, context } = rig(undefined, { egress: async () => true })
    host.call('C', 'add', [1, 1], context()).catch(() => undefined)
    await settled()
    expect(workers[0]!.posted[0]).toMatchObject({ egress: false })
  })

  it('tells a Worker of a run before any grant exists that it is offline, and a Worker that holds the network that it is not', async () => {
    const offline = rig(undefined, { offline: true })
    offline.host.call('C', 'add', [1, 1], offline.context()).catch(() => undefined)
    await settled()
    expect(offline.workers[0]!.posted[0]).toMatchObject({ type: 'integration-component', egress: false, offline: true })
    const granted = rig(undefined, { offline: true, egress: async () => true, net: () => fakeSession() })
    granted.host.call('C', 'add', [1, 1], granted.context()).catch(() => undefined)
    await settled()
    expect(granted.workers[0]!.posted[0]).toMatchObject({ egress: true })
    expect(granted.workers[0]!.posted[0]).not.toHaveProperty('offline')
    const ordinary = rig()
    ordinary.host.call('C', 'add', [1, 1], ordinary.context()).catch(() => undefined)
    await settled()
    expect(ordinary.workers[0]!.posted[0]).not.toHaveProperty('offline')
  })

  it('starts socketless when the question cannot be answered', async () => {
    const { host, workers, context } = rig(undefined, { egress: async () => { throw new Error('gone') }, net: () => fakeSession() })
    host.call('C', 'add', [1, 1], context()).catch(() => undefined)
    await settled()
    expect(workers[0]!.posted[0]).toMatchObject({ egress: false })
  })

  it('answers the Worker\'s requests through the session of that Worker, by the id the Worker gave', async () => {
    const session = fakeSession({ ok: false, code: 'denied' })
    const { host, workers, context } = rig(undefined, { egress: async () => true, net: () => session })
    host.call('C', 'add', [1, 1], context()).catch(() => undefined)
    await settled()
    workers[0]!.emit(netMessage(7))
    await settled()
    expect(session.requests).toEqual([{ op: 'lookup', hostname: 'a.example' }])
    expect(netReplies(workers[0]!)).toEqual([{ type: 'component-net-reply', id: 7, outcome: { ok: false, code: 'denied' } }])
  })

  it('refuses a request from a Worker started without the network, and answers nothing once the Worker is gone', async () => {
    const { host, workers, context } = rig()
    host.call('C', 'add', [1, 1], context()).catch(() => undefined)
    await settled()
    workers[0]!.emit(netMessage(1))
    await settled()
    expect(netReplies(workers[0]!)).toEqual([{ type: 'component-net-reply', id: 1, outcome: { ok: false, code: 'denied' } }])
  })

  it('closes the session, and so every socket the Worker held, when the Worker is stopped by a deadline, fails, or the host closes', async () => {
    const sessions: Array<ReturnType<typeof fakeSession>> = []
    const { host, workers, context, timers } = rig(undefined, { egress: async () => true, net: () => { sessions.push(fakeSession()); return sessions.at(-1)! } })
    const spinning = host.call('C', 'spin', [], context())
    await settled()
    await ready(workers[0]!)
    timers.find((timer) => timer.ms === 5000)!.callback()
    await expect(spinning).rejects.toMatchObject({ code: 'timeout' })
    expect(sessions[0]!.closed).toBe(true)
    host.call('C', 'add', [1, 1], context()).catch(() => undefined)
    await settled()
    workers[1]!.onerror?.({})
    expect(sessions[1]!.closed).toBe(true)
    host.call('C', 'add', [1, 1], context()).catch(() => undefined)
    await settled()
    host.close()
    expect(sessions[2]!.closed).toBe(true)
  })

  it('gives the background instance sockets of its own, and closes them when it stops', async () => {
    const sessions: Array<ReturnType<typeof fakeSession>> = []
    const { host, workers } = rig(undefined, { egress: async () => true, net: () => { sessions.push(fakeSession()); return sessions.at(-1)! } })
    const started = host.background.start()
    await settled()
    expect(workers[0]!.posted[0]).toMatchObject({ role: 'background', egress: true })
    await ready(workers[0]!, true)
    await started
    host.background.stop()
    expect(sessions).toHaveLength(1)
    expect(sessions[0]!.closed).toBe(true)
  })
})

describe('a call that has no deadline', () => {
  const unbounded = (extra: Partial<ProvidedCallContext> = {}): Partial<ProvidedCallContext> => ({ deadlineAt: Number.POSITIVE_INFINITY, ...extra })

  it('tells the component it has all the time there is, and arms no timer for it', async () => {
    const { host, workers, context, timers } = rig()
    const result = host.call('C', 'sign', [1], context(unbounded()))
    await ready((await settledWorker(workers))!)
    expect(workers[0]!.calls()[0]!.context.remainingMs).toBe(UNBOUNDED_REMAINING_MS)
    expect(timers.filter((timer) => !timer.cleared), 'only the call\'s own timer could end it, and it has none').toEqual([])
    await answer(workers[0]!, workers[0]!.calls()[0]!.id, integer(7))
    expect(await result).toBe(7)
  })

  it('stops the Worker when its asker leaves, and serves the next call with a fresh one', async () => {
    const { host, workers, context } = rig()
    const leaving = new AbortController()
    const waiting = host.call('C', 'sign', [1], context(unbounded({ signal: leaving.signal })))
    const behind = host.call('C', 'add', [1, 1], context())
    await ready((await settledWorker(workers))!)
    leaving.abort()
    await expect(waiting).rejects.toMatchObject({ code: 'unavailable' })
    expect(workers[0]!.terminated).toBe(true)
    await settled()
    expect(workers).toHaveLength(2)
    await ready(workers[1]!)
    await answer(workers[1]!, workers[1]!.calls()[0]!.id, integer(2))
    expect(await behind).toBe(2)
  })

  it('is dropped from the queue when its asker leaves while it waits, and never sent', async () => {
    const { host, workers, context } = rig()
    const first = host.call('C', 'add', [1, 1], context())
    const leaving = new AbortController()
    const queued = host.call('C', 'sign', [2], context(unbounded({ signal: leaving.signal })))
    await ready((await settledWorker(workers))!)
    leaving.abort()
    await expect(queued).rejects.toMatchObject({ code: 'unavailable' })
    expect(workers[0]!.terminated).toBe(false)
    await answer(workers[0]!, workers[0]!.calls()[0]!.id)
    await first
    expect(workers[0]!.calls()).toHaveLength(1)
  })

  it('is refused at once when its asker has already left', async () => {
    const { host, workers, context } = rig()
    const gone = new AbortController()
    gone.abort()
    await expect(host.call('C', 'sign', [1], context(unbounded({ signal: gone.signal })))).rejects.toMatchObject({ code: 'unavailable' })
    expect(workers).toHaveLength(0)
  })

  it('no longer listens for the asker once it has answered', async () => {
    const { host, workers, context } = rig()
    const asker = new AbortController()
    const result = host.call('C', 'sign', [1], context(unbounded({ signal: asker.signal })))
    await ready((await settledWorker(workers))!)
    await answer(workers[0]!, workers[0]!.calls()[0]!.id, integer(3))
    expect(await result).toBe(3)
    asker.abort()
    await settled()
    expect(workers[0]!.terminated).toBe(false)
  })

  it('ends when the host closes', async () => {
    const { host, workers, context } = rig()
    const result = host.call('C', 'sign', [1], context(unbounded()))
    await ready((await settledWorker(workers))!)
    host.close()
    await expect(result).rejects.toMatchObject({ code: 'unavailable' })
  })
})
