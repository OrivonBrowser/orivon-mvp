// Bundled against the shim by ./e2e-node-hooks.test.ts into the fixture app's page script: what a program counts on from
// `async_hooks`. `createHook` and the `init`, `before`, `after` and `destroy` it hears for an `AsyncResource` and for a
// `setTimeout`; an `AsyncLocalStorage` store that follows `run` into a timer, an interval, an immediate, a tick and a microtask;
// `AsyncResource#bind`; and `asyncWrapProviders`. Each step returns its own error rather than throwing, so a red test names the
// call that failed. A case waits for an event, and never for a stretch of the clock. Run under Node 24 itself this file gives the
// same answers to every case but the ones the spec marks Orivon's (a store that is lost after an `await` or in a `.then`).

import { AsyncLocalStorage, AsyncResource, asyncWrapProviders, createHook, executionAsyncId, triggerAsyncId } from 'async_hooks'
import process from 'process'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

/** What a refused call threw, as far as a program tells one failure from another. */
interface Failure {
  readonly name: string
  readonly code: string | undefined
  readonly message: string
}

async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try {
    return await step()
  } catch (error) {
    return { error: String((error as Error)?.stack ?? error) }
  }
}

function failureOf (error: unknown): Failure {
  const { name, code, message } = error as { name: string, code?: string, message: string }
  return { name, code, message }
}

function failed (step: () => unknown): Failure | 'returned' {
  try {
    step()
    return 'returned'
  } catch (error) {
    return failureOf(error)
  }
}

/** Resolves on the next turn of the event loop after every callback queued so far has run. */
const turn = async (): Promise<void> => await new Promise((resolve) => { setTimeout(resolve, 1) })

/** Resolves once `ready` says so, asking after each turn: a wait on state, never on a stretch of the clock. */
async function until (ready: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 5000; i++) {
    if (ready()) return
    await turn()
  }
  throw new Error(`${label} never happened`)
}

/** The node ids of the events a hook heard for one resource, in the order they came, with the type `init` gave it. */
interface Heard {
  readonly events: string[]
  readonly type: string | undefined
  readonly sameIdInEveryEvent: boolean
  readonly triggerIsCreator: boolean
}

export interface AsyncHooksResults {
  /** `createHook` and an `AsyncResource`: the events it hears in order, the ids inside `runInAsyncScope`, and what a disabled hook no longer hears. */
  readonly resource?: Outcome<{
    heard: Heard
    insideScope: { executionIsResource: boolean, triggerIsCreator: boolean }
    afterDisable: string[]
    enableAgain: string[]
    methods: { asyncIdIsNumber: boolean, triggerIsNumber: boolean, runReturns: unknown, thisInScope: string }
    refused: { badInit: Failure | 'returned', badType: Failure | 'returned' }
  }>
  /** `createHook` and `setTimeout`: init with the type `Timeout`, then before, the callback, after and destroy, and the ids the callback sees. */
  readonly timer?: Outcome<{
    heard: Heard
    idsInCallback: { executionIsTimer: boolean, triggerIsCreator: boolean }
    twoTimers: { distinctIds: boolean, eachHeardOnce: boolean }
  }>
  /** `AsyncResource#bind` and `AsyncResource.bind`: the function runs in the resource's scope with the `this` it was given. */
  readonly bind?: Outcome<{ boundRunsInScope: boolean, valueBack: unknown, thisIsGiven: boolean, staticBound: boolean, nameKept: string, lengthKept: number }>
  /** An `AsyncLocalStorage` store seen from a timer, an immediate, a tick and a microtask, from a nested `run`, `exit` and a bound function, and after an `await` and in a `.then`. */
  readonly storage?: Outcome<{
    outside: string
    insideRun: unknown
    runReturns: unknown
    timeout: unknown
    immediate: unknown
    microtask: unknown
    tick: unknown
    interval: unknown
    nested: { inner: string, afterInner: string }
    exit: { inside: string, after: string }
    twoStorages: { first: string, second: string }
    boundFunction: { called: string, outside: string }
    afterAwait: string
    inThen: string
    disabled: string
  }>
  /** The names `asyncWrapProviders` holds and how the object is shaped. */
  readonly providers?: Outcome<{ count: number, names: string[], frozen: boolean, nullPrototype: boolean, first: number, valuesAreIndices: boolean }>
  readonly error?: string
}

const asyncIdOf = (resource: AsyncResource): number => resource.asyncId()

/** Hooks one test resource type and collects what it hears of it. */
function listen (isResource: (id: number, type: string) => boolean): { hook: ReturnType<typeof createHook>, events: string[], seen: () => Heard } {
  const events: string[] = []
  const ids = new Set<number>()
  let type: string | undefined
  let creator: number | undefined
  let trigger: number | undefined
  const hook = createHook({
    init (id, resourceType, triggerId) {
      if (!isResource(id, resourceType)) return
      ids.add(id)
      type = resourceType
      trigger = triggerId
      creator = executionAsyncId()
      events.push('init')
    },
    before (id) { if (ids.has(id)) events.push('before') },
    after (id) { if (ids.has(id)) events.push('after') },
    destroy (id) { if (ids.has(id)) events.push('destroy') }
  })
  return { hook, events, seen: () => ({ events: [...events], type, sameIdInEveryEvent: ids.size === 1, triggerIsCreator: trigger === creator }) }
}

async function resource (): Promise<NonNullable<AsyncHooksResults['resource']>> {
  const first = listen((_id, type) => type === 'orivon-e2e-resource')
  first.hook.enable()
  const made = new AsyncResource('orivon-e2e-resource')
  const insideScope = { executionIsResource: false, triggerIsCreator: false }
  const creator = executionAsyncId()
  const thisSeen: string[] = []
  const runReturns = made.runInAsyncScope(function (this: unknown, value: string) {
    insideScope.executionIsResource = executionAsyncId() === asyncIdOf(made)
    insideScope.triggerIsCreator = triggerAsyncId() === creator
    thisSeen.push(String(this))
    first.events.push('inside')
    return `${value} returned`
  }, 'the value', 'argument')
  made.emitDestroy()
  await until(() => first.events.includes('destroy'), 'destroy of the resource')
  const heard = first.seen()
  // A disabled hook hears nothing: the same calls leave its list as it is.
  first.hook.disable()
  const before = [...first.events]
  const later = new AsyncResource('orivon-e2e-resource')
  later.runInAsyncScope(() => undefined)
  later.emitDestroy()
  await turn()
  const afterDisable = first.events.slice(before.length)
  // Enabled again, it hears the next one, with the same id check as before.
  const again = listen((_id, type) => type === 'orivon-e2e-resource')
  again.hook.enable()
  const third = new AsyncResource('orivon-e2e-resource')
  third.runInAsyncScope(() => undefined)
  third.emitDestroy()
  await until(() => again.events.includes('destroy'), 'destroy of the third resource')
  again.hook.disable()
  return {
    heard,
    insideScope,
    afterDisable,
    enableAgain: again.events,
    methods: { asyncIdIsNumber: typeof made.asyncId() === 'number', triggerIsNumber: typeof made.triggerAsyncId() === 'number', runReturns, thisInScope: thisSeen[0] ?? '' },
    refused: {
      badInit: failed(() => createHook({ init: 5 as unknown as () => void })),
      badType: failed(() => new AsyncResource(5 as unknown as string))
    }
  }
}

async function timer (): Promise<NonNullable<AsyncHooksResults['timer']>> {
  const ids: number[] = []
  let triggerOfTimer: number | undefined
  let creator: number | undefined
  let typeOfTimer: string | undefined
  let armed = false
  const events: string[] = []
  const idsInCallback = { executionIsTimer: false, triggerIsCreator: false }
  const hook = createHook({
    init (id, type, triggerId) {
      if (!armed || type !== 'Timeout') return
      ids.push(id)
      typeOfTimer = type
      triggerOfTimer = triggerId
      creator = executionAsyncId()
      events.push('init')
    },
    before (id) { if (ids.includes(id)) events.push('before') },
    after (id) { if (ids.includes(id)) events.push('after') },
    destroy (id) { if (ids.includes(id)) events.push('destroy') }
  })
  hook.enable()
  let fired = false
  armed = true
  setTimeout(() => {
    events.push('callback')
    idsInCallback.executionIsTimer = executionAsyncId() === ids[0]
    idsInCallback.triggerIsCreator = triggerAsyncId() === triggerOfTimer
    fired = true
  }, 1)
  armed = false
  await until(() => fired && events.includes('destroy'), 'the timer and its destroy')
  const heard: Heard = { events: [...events], type: typeOfTimer, sameIdInEveryEvent: ids.length === 1, triggerIsCreator: triggerOfTimer === creator }
  // Two timers armed one after the other are two resources with an id each, each heard once.
  const firstSeen = ids.length
  let both = 0
  armed = true
  setTimeout(() => { both++ }, 1)
  setTimeout(() => { both++ }, 1)
  armed = false
  await until(() => both === 2, 'two timers')
  await turn()
  hook.disable()
  const twoIds = ids.slice(firstSeen)
  return {
    heard,
    idsInCallback,
    twoTimers: { distinctIds: twoIds.length === 2 && twoIds[0] !== twoIds[1], eachHeardOnce: events.filter((event) => event === 'init').length === 3 }
  }
}

function bind (): NonNullable<AsyncHooksResults['bind']> {
  const made = new AsyncResource('orivon-e2e-bound')
  const target = { label: 'the target' }
  let inScope = false
  let thisSeen: unknown
  function named (this: unknown, a: number, b: number): number {
    inScope = executionAsyncId() === made.asyncId()
    thisSeen = this
    return a + b
  }
  // `bind` takes the `this` to call with as a second argument, which the type declarations leave out.
  const bound = (made as unknown as { bind: (fn: typeof named, thisArg: unknown) => typeof named }).bind(named, target)
  const value = bound(2, 3)
  const boundThisIsGiven = thisSeen === target
  const fromStatic = AsyncResource.bind(function (this: unknown) { return executionAsyncId() }, 'orivon-e2e-static-bound')
  const staticResult = fromStatic()
  return {
    boundRunsInScope: inScope,
    valueBack: value,
    thisIsGiven: boundThisIsGiven,
    staticBound: typeof staticResult === 'number' && staticResult !== executionAsyncId(),
    nameKept: bound.name,
    lengthKept: bound.length
  }
}

async function storage (): Promise<NonNullable<AsyncHooksResults['storage']>> {
  const store = new AsyncLocalStorage<string>()
  const other = new AsyncLocalStorage<string>()
  const seen: Record<string, unknown> = {}
  /** What the storage holds at this point, as text, so that a missing store reads `'undefined'` and is told from a store of `undefined`'s own. */
  const read = (of: AsyncLocalStorage<string> = store): string => String(of.getStore())
  const outside = read()
  let interval = 0
  const finished = new Promise<void>((resolve) => {
    const runReturns = store.run('kept', () => {
      seen.insideRun = read()
      setTimeout(() => { seen.timeout = read() }, 1)
      setImmediate(() => { seen.immediate = read() })
      queueMicrotask(() => { seen.microtask = read() })
      process.nextTick(() => { seen.tick = read() })
      const handle = setInterval(() => {
        interval++
        if (interval === 1) seen.interval = read()
        clearInterval(handle)
        resolve()
      }, 1)
      return 'the callback returned'
    })
    seen.runReturns = runReturns
  })
  await finished
  await turn()
  const nested = store.run('outer', () => ({ inner: store.run('inner', () => read()), afterInner: read() }))
  const exit = store.run('hidden', () => ({ inside: store.exit(() => read()), after: read() }))
  const twoStorages = store.run('one', () => other.run('two', () => ({ first: read(), second: read(other) })))
  const bound = store.run('captured', () => AsyncLocalStorage.bind(() => read()))
  const boundFunction = { called: store.run('elsewhere', () => bound()), outside: read() }
  const afterAwait = await store.run('lost', async () => {
    await Promise.resolve()
    return read()
  })
  const inThen = await store.run('lost', async () => await Promise.resolve().then(() => read()))
  store.disable()
  const disabled = store.run('after disable', () => read())
  return {
    outside,
    insideRun: seen.insideRun,
    runReturns: seen.runReturns,
    timeout: seen.timeout,
    immediate: seen.immediate,
    microtask: seen.microtask,
    tick: seen.tick,
    interval: seen.interval,
    nested,
    exit,
    twoStorages,
    boundFunction,
    afterAwait,
    inThen,
    disabled
  }
}

function providers (): NonNullable<AsyncHooksResults['providers']> {
  const names = Object.keys(asyncWrapProviders)
  return {
    count: names.length,
    names,
    frozen: Object.isFrozen(asyncWrapProviders),
    nullPrototype: Object.getPrototypeOf(asyncWrapProviders) === null,
    first: Object.values(asyncWrapProviders)[0] ?? -1,
    valuesAreIndices: Object.values(asyncWrapProviders).every((value, index) => value === index)
  }
}

async function run (): Promise<AsyncHooksResults> {
  return {
    resource: await attempt(resource),
    timer: await attempt(timer),
    bind: await attempt(bind),
    storage: await attempt(storage),
    providers: await attempt(providers)
  }
}

;(globalThis as unknown as { asyncHooksE2e: { run: () => Promise<AsyncHooksResults> } }).asyncHooksE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
