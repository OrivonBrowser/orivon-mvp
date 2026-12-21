// Bundled against the shim by ./e2e-node-events-util-url.test.ts into the fixture app's page script: the parts of `events`
// a program counts on besides `on` and `emit`. `events.on` as an async iterator that ends on an `AbortSignal`, a `close` event
// or an `'error'` event, `EventEmitterAsyncResource`, `getEventListeners`, `getMaxListeners` and `setMaxListeners`,
// `addAbortListener`, `errorMonitor`, `captureRejections` and `captureRejectionSymbol`, and `listenerCount`. Run under Node
// 24 itself this file gives the same answers to every case but the ones marked Orivon's below, so the expected values in the
// spec are Node's own.

import { AsyncLocalStorage, AsyncResource } from 'async_hooks'
import process from 'process'
import { EventEmitter, EventEmitterAsyncResource, addAbortListener, captureRejectionSymbol, errorMonitor, getEventListeners, getMaxListeners, listenerCount, on, setMaxListeners } from 'events'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

/** What a refused call threw, as far as a program tells one failure from another. */
interface Failure {
  readonly name: string
  readonly code: string | undefined
  readonly message: string
}

export interface EventsResults {
  /** `on` of an emitter: what the iterator gave, how many listeners it held, how it ended on an abort, a `close` event and an `'error'` event, and `on` of an `EventTarget`. */
  readonly iterate?: Outcome<{
    first: unknown
    second: unknown
    listenersWhileOpen: number
    aborted: Failure
    abortHasCause: boolean
    listenersAfterAbort: number
    returned: unknown
    listenersAfterReturn: number
    closeEvent: { first: unknown, done: unknown, listenersLeft: number }
    errorEvent: Failure
    eventTarget: { type: string, isEvent: boolean }
    badEmitter: Failure
  }>
  /** `EventEmitterAsyncResource`: what it is, the context its listeners run in, and what it refuses. */
  readonly asyncResource?: Outcome<{
    isEmitter: boolean
    resourceIsAsyncResource: boolean
    idsAreNumbers: boolean
    seen: unknown[]
    plainEmitterSeen: unknown[]
    emitDestroyReturns: string
    emitReturns: boolean
    badName: Failure
  }>
  /** `getEventListeners`, `getMaxListeners` and `setMaxListeners` on an emitter, an `EventTarget` and an `AbortSignal`, and the refusals of each. */
  readonly listeners?: Outcome<{
    emitter: { count: number, sameFunctions: boolean, unknownEvent: number }
    eventTarget: { listed: number }
    maxListeners: { emitterDefault: number, afterSet: number, method: number, target: number, targetUnset: number, signal: number, unlimited: number, setForNew: number, restoredDefault: number }
    refused: { getListeners: Failure, getMax: Failure, setNegative: Failure, setNotNumber: Failure, setBadTarget: Failure }
    leakWarning: { name: string, count: number, type: string, message: string }
  }>
  /** `addAbortListener`: the listener's event, when it runs, what disposing does, and the refusals. */
  readonly abortListener?: Outcome<{
    heard: string[]
    disposed: string[]
    alreadyAborted: string[]
    hasDispose: boolean
    badSignal: Failure
    badListener: Failure
  }>
  /** `errorMonitor` and `captureRejections`: the order of a monitor and an `'error'` listener, and where a rejected listener's error goes. */
  readonly errors?: Outcome<{
    monitorIsSymbol: boolean
    monitorDescription: string
    order: string[]
    withoutListener: { thrown: Failure, monitor: string[] }
    captureRejectionsDefault: boolean
    rejectionToError: unknown
    rejectionSymbolIsRegistered: boolean
    rejectionToSymbol: unknown
    emitReturns: boolean
  }>
  /** `listenerCount` as a method (with a listener to look for), as the static function, and for `once` listeners. */
  readonly counts?: Outcome<{ method: number, ofListener: number, ofOnce: number, ofOther: number, none: number, fromFunction: number, names: string[], afterEmit: number }>
  readonly error?: string
}

async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try { return await step() } catch (error) { return { error: String(error) } }
}

function failure (error: unknown): Failure {
  const thrown = error as { name: string, code?: string, message: string }
  return { name: thrown.name, code: thrown.code, message: thrown.message }
}

/** What `call` throws: the case fails when it throws nothing. */
function thrownBy (call: () => unknown): Failure {
  try { call() } catch (error) { return failure(error) }
  throw new Error('the call did not throw')
}

/** What `promise` rejects with: the case fails when it resolves. */
async function rejectedError (promise: Promise<unknown>): Promise<Error> {
  try { await promise } catch (error) { return error as Error }
  throw new Error('the promise did not reject')
}

async function rejectedWith (promise: Promise<unknown>): Promise<Failure> {
  return failure(await rejectedError(promise))
}

async function iterate (): Promise<NonNullable<EventsResults['iterate']>> {
  const emitter = new EventEmitter()
  const controller = new AbortController()
  const events = on(emitter, 'tick', { signal: controller.signal })
  emitter.emit('tick', 1, 'a')
  emitter.emit('tick', 2, 'b')
  const first = await events.next()
  const second = await events.next()
  const listenersWhileOpen = emitter.listenerCount('tick')
  controller.abort()
  const aborted = await rejectedError(events.next())
  const listenersAfterAbort = emitter.listenerCount('tick')
  // `return()` ends the iterator and takes its listeners off.
  const returning = new EventEmitter()
  const early = on(returning, 'tick')
  const returned = await early.return?.()
  const listenersAfterReturn = returning.listenerCount('tick')
  // An event named in `close` ends the loop after the events before it.
  const closing = new EventEmitter()
  const closes = on(closing, 'data', { close: ['end'] })
  closing.emit('data', 'x')
  closing.emit('end')
  const closeFirst = await closes.next()
  const closeDone = await closes.next()
  // An `'error'` event makes the next read reject with the error.
  const failing = new EventEmitter()
  const errors = on(failing, 'data')
  failing.emit('error', new Error('emitted on purpose'))
  const errorEvent = await rejectedWith(errors.next())
  // An `EventTarget` gives the event as the one argument.
  const target = new EventTarget()
  const events2 = on(target, 'ping')
  target.dispatchEvent(new Event('ping'))
  const ping = await events2.next()
  await events2.return?.()
  const event = (ping.value as unknown[])[0] as Event
  return {
    first: first,
    second: second,
    listenersWhileOpen,
    aborted: failure(aborted),
    abortHasCause: (aborted as { cause?: unknown }).cause === controller.signal.reason,
    listenersAfterAbort,
    returned,
    listenersAfterReturn,
    closeEvent: { first: closeFirst, done: closeDone, listenersLeft: closing.listenerCount('data') },
    errorEvent,
    eventTarget: { type: event.type, isEvent: event instanceof Event },
    badEmitter: thrownBy(() => { on({} as EventEmitter, 'x') })
  }
}

async function asyncResource (): Promise<NonNullable<EventsResults['asyncResource']>> {
  const store = new AsyncLocalStorage<{ id: number }>()
  const emitter = store.run({ id: 7 }, () => new EventEmitterAsyncResource({ name: 'Job' }))
  const seen: unknown[] = []
  emitter.on('work', (value: string) => { seen.push([value, store.getStore()?.id ?? null]) })
  const emitted = emitter.emit('work', 'one')
  store.run({ id: 9 }, () => { emitter.emit('work', 'two') })
  // A plain emitter runs its listeners in the context that emits.
  const plain = new EventEmitter()
  const plainSeen: unknown[] = []
  plain.on('work', (value: string) => { plainSeen.push([value, store.getStore()?.id ?? null]) })
  store.run({ id: 9 }, () => { plain.emit('work', 'two') })
  const destroyed = emitter.emitDestroy()
  return {
    isEmitter: emitter instanceof EventEmitter,
    resourceIsAsyncResource: emitter.asyncResource instanceof AsyncResource,
    idsAreNumbers: typeof emitter.asyncId === 'number' && typeof emitter.triggerAsyncId === 'number',
    seen,
    plainEmitterSeen: plainSeen,
    emitDestroyReturns: String(destroyed),
    emitReturns: emitted,
    badName: thrownBy(() => new EventEmitterAsyncResource({ name: 5 as unknown as string }))
  }
}

async function listeners (): Promise<NonNullable<EventsResults['listeners']>> {
  const emitter = new EventEmitter()
  const onListener = (): void => {}
  const onceListener = (): void => {}
  emitter.on('x', onListener)
  emitter.once('x', onceListener)
  const listed = getEventListeners(emitter, 'x')
  const target = new EventTarget()
  target.addEventListener('x', () => {})
  const signal = new AbortController().signal
  const emitterDefault = getMaxListeners(emitter)
  const targetUnset = getMaxListeners(target)
  setMaxListeners(3, emitter, target)
  const afterSet = getMaxListeners(emitter)
  const method = emitter.getMaxListeners()
  const targetSet = getMaxListeners(target)
  setMaxListeners(0, emitter)
  const unlimited = getMaxListeners(emitter)
  // With no target the number is the default of every emitter made after.
  const defaultBefore = EventEmitter.defaultMaxListeners
  let setForNew: number
  try {
    setMaxListeners(4)
    setForNew = new EventEmitter().getMaxListeners()
  } finally {
    EventEmitter.defaultMaxListeners = defaultBefore
  }
  // Past the limit, a listener that is one too many warns once, with the emitter and the count.
  const leaky = new EventEmitter()
  const warned = new Promise<Error & { count: number, type: string }>((resolve) => {
    const hear = (warning: Error & { count: number, type: string }): void => {
      if (warning.name !== 'MaxListenersExceededWarning') return
      process.off('warning', hear)
      resolve(warning)
    }
    process.on('warning', hear)
  })
  for (let index = 0; index < 11; index++) leaky.on('tick', () => {})
  const warning = await warned
  return {
    emitter: { count: listed.length, sameFunctions: listed[0] === onListener && listed[1] === onceListener, unknownEvent: getEventListeners(emitter, 'nothing').length },
    // Orivon's: a platform `EventTarget` keeps its listeners where a page cannot read them, so the list is empty (Node's has the one listener).
    eventTarget: { listed: getEventListeners(target, 'x').length },
    maxListeners: {
      emitterDefault,
      afterSet,
      method,
      target: targetSet,
      targetUnset,
      // An `AbortSignal` takes no limit of its own, so it answers 0.
      signal: getMaxListeners(signal),
      unlimited,
      setForNew,
      restoredDefault: new EventEmitter().getMaxListeners()
    },
    refused: {
      getListeners: thrownBy(() => getEventListeners({} as EventEmitter, 'x')),
      getMax: thrownBy(() => getMaxListeners({} as EventEmitter)),
      setNegative: thrownBy(() => { setMaxListeners(-1, emitter) }),
      setNotNumber: thrownBy(() => { setMaxListeners('x' as unknown as number, emitter) }),
      setBadTarget: thrownBy(() => { setMaxListeners(1, {} as EventEmitter) })
    },
    leakWarning: { name: warning.name, count: warning.count, type: warning.type, message: warning.message }
  }
}

async function abortListener (): Promise<NonNullable<EventsResults['abortListener']>> {
  const heard: string[] = []
  const controller = new AbortController()
  const disposable = addAbortListener(controller.signal, (event) => { heard.push(`${event.type}:${event.target === controller.signal}`) })
  controller.abort()
  const hasDispose = typeof disposable[Symbol.dispose] === 'function'
  // Disposed first, the listener never runs.
  const disposed: string[] = []
  const second = new AbortController()
  const gone = addAbortListener(second.signal, () => { disposed.push('ran') })
  gone[Symbol.dispose]()
  second.abort()
  // On a signal that has aborted already the listener runs, but after the code that added it.
  const alreadyAborted: string[] = []
  const done = new Promise<void>((resolve) => {
    addAbortListener(AbortSignal.abort(), () => { alreadyAborted.push('listener'); resolve() })
  })
  alreadyAborted.push('after add')
  await done
  return {
    heard,
    disposed,
    alreadyAborted,
    hasDispose,
    badSignal: thrownBy(() => addAbortListener({} as AbortSignal, () => {})),
    badListener: thrownBy(() => addAbortListener(new AbortController().signal, undefined as unknown as () => void))
  }
}

async function errors (): Promise<NonNullable<EventsResults['errors']>> {
  const order: string[] = []
  const emitter = new EventEmitter()
  emitter.on(errorMonitor, (error: Error) => { order.push(`monitor:${error.message}`) })
  emitter.on('error', (error: Error) => { order.push(`error:${error.message}`) })
  emitter.emit('error', new Error('one'))
  // With no `'error'` listener the emit still throws, and the monitor has seen the error first.
  const bare = new EventEmitter()
  const monitored: string[] = []
  bare.on(errorMonitor, (error: Error) => { monitored.push(error.message) })
  const thrown = thrownBy(() => bare.emit('error', new Error('two')))
  // `captureRejections`: a listener that rejects has its error emitted as an `'error'` event.
  const capturing = new EventEmitter({ captureRejections: true })
  const routed = new Promise<unknown>((resolve) => { capturing.on('error', (error: Error) => { resolve(error.message) }) })
  capturing.on('run', async () => { throw new Error('async listener failed') })
  const emitReturns = capturing.emit('run')
  // A method under `captureRejectionSymbol` takes the rejection instead, with the event name and its arguments.
  const custom = new EventEmitter({ captureRejections: true }) as EventEmitter & Record<symbol, unknown>
  const handled = new Promise<unknown>((resolve) => {
    custom[captureRejectionSymbol] = (error: Error, event: string, ...args: unknown[]): void => { resolve([error.message, event, args]) }
  })
  custom.on('job', async () => { throw new Error('custom handler') })
  custom.emit('job', 1, 'two')
  return {
    monitorIsSymbol: typeof errorMonitor === 'symbol',
    monitorDescription: String(errorMonitor.description),
    order,
    withoutListener: { thrown, monitor: monitored },
    captureRejectionsDefault: EventEmitter.captureRejections,
    rejectionToError: await routed,
    rejectionSymbolIsRegistered: captureRejectionSymbol === Symbol.for('nodejs.rejection'),
    rejectionToSymbol: await handled,
    emitReturns
  }
}

function counts (): NonNullable<EventsResults['counts']> {
  const emitter = new EventEmitter()
  const listener = (): void => {}
  const once = (): void => {}
  emitter.on('x', listener)
  emitter.on('x', listener)
  emitter.once('x', once)
  const answers = {
    method: emitter.listenerCount('x'),
    ofListener: emitter.listenerCount('x', listener),
    ofOnce: emitter.listenerCount('x', once),
    ofOther: emitter.listenerCount('x', () => {}),
    none: emitter.listenerCount('y'),
    fromFunction: listenerCount(emitter, 'x'),
    names: emitter.eventNames() as string[]
  }
  emitter.emit('x')
  return { ...answers, afterEmit: emitter.listenerCount('x') }
}

async function run (): Promise<EventsResults> {
  return {
    iterate: await attempt(iterate),
    asyncResource: await attempt(asyncResource),
    listeners: await attempt(listeners),
    abortListener: await attempt(abortListener),
    errors: await attempt(errors),
    counts: await attempt(counts)
  }
}

;(globalThis as unknown as { eventsE2e: { run: () => Promise<EventsResults> } }).eventsE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
