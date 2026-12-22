// Bundled against the shim by ./e2e-node-missing-modules.test.ts into the fixture app's page script: what a program counts on from
// `domain`. An error thrown from a `process.nextTick` or a `setImmediate` made inside `run` reaches the domain's `'error'` event with
// `domainThrown`; an `'error'` event of an emitter the domain holds reaches it with `domainEmitter`; `bind` hands an error thrown
// from a tick to it, and `intercept` hands one thrown from a tick and a first argument that is an error (with `domainBound`); and `enter`, `exit`, `add`, `remove`, `members` and
// the stack of domains. Each step returns its own error rather than throwing, so a red test names the call that failed. A case waits
// for an event, and never for a stretch of the clock. Run under Node 24 itself this file gives the same answers to every case.

import domain from 'domain'
import { EventEmitter } from 'events'
import process from 'process'
import { attempt, publish, until } from './missing-modules-support.js'
import type { Outcome } from './missing-modules-support.js'

/** An error a domain heard, as far as a program tells one from another. */
interface Heard {
  readonly message: string
  readonly domainThrown: boolean | undefined
  readonly domainIsTheDomain: boolean
  readonly emitterIsGiven: boolean | undefined
  readonly boundIsGiven: boolean | undefined
  readonly keys: string[]
}

export interface DomainResults {
  /** The names `domain` exports and what a domain is. */
  readonly shape?: Outcome<{
    exports: string[]
    createIsCreateDomain: boolean
    isEmitter: boolean
    membersAtStart: number
    activeAtStart: string
    processDomainAtStart: string
    runReturns: string
    runThis: string
  }>
  /** `run`: the domain active inside it, and an error thrown from a tick and from an immediate inside it. */
  readonly run?: Outcome<{
    activeInside: { isTheDomain: boolean, processDomainIsIt: boolean, stackLength: number }
    activeAfter: { active: string, stackLength: number }
    tick: Heard
    immediate: Heard
    activeInHandler: string
    twoDomains: { first: string, second: string, separate: boolean }
    nested: { inner: boolean, afterInner: boolean, stack: number[] }
  }>
  /** An emitter the domain holds: its `'error'` event, `add`, `remove`, `members`, and an emitter made inside `run`. */
  readonly emitters?: Outcome<{
    added: Heard
    members: { afterAdd: number, afterRemove: number }
    removedEmitterThrows: boolean
    madeInside: { domainIsIt: boolean, heard: Heard }
    withAListener: { heard: string, domainHeard: boolean }
  }>
  /** `bind`: a bound function that throws reaches the domain, one that returns gives its value, and runs in the domain. */
  readonly bind?: Outcome<{
    returns: { value: number, domainInside: boolean }
    thrownInATick: Heard
    thrownToTheCaller: { message: string, keys: string[] }
    argumentsAndThis: { sum: number, thisIsGiven: boolean }
    fromAnImmediate: Heard
  }>
  /** `intercept`: an error as the first argument is the domain's, anything else goes to the callback without it. */
  readonly intercept?: Outcome<{
    value: { called: unknown[], returned: unknown }
    error: { called: boolean, returned: string, heard: Heard }
    callbackThrowsInATick: Heard
    inDomain: boolean
  }>
  /** `enter` and `exit` by hand. */
  readonly enterExit?: Outcome<{
    entered: { active: boolean, stack: number }
    exited: { stack: number }
    nested: { stack: number, active: boolean, afterExit: boolean }
  }>

  /** Set when a step the page could not catch ended the run. */
  readonly error?: string
}

const describe = (error: unknown, d: domain.Domain, emitter?: EventEmitter, bound?: unknown): Heard => {
  const e = error as Error & { domainThrown?: boolean, domain?: unknown, domainEmitter?: unknown, domainBound?: unknown }
  return {
    message: e.message,
    domainThrown: e.domainThrown,
    domainIsTheDomain: e.domain === d,
    emitterIsGiven: emitter === undefined ? undefined : e.domainEmitter === emitter,
    boundIsGiven: bound === undefined ? undefined : e.domainBound === bound,
    keys: Object.keys(e).sort()
  }
}

const stackLength = (): number => (domain as unknown as { _stack: unknown[] })._stack.length

const active = (): string => String((domain as unknown as { active: unknown }).active)

/** The next error the domain hears. */
async function hear (d: domain.Domain, start: () => void): Promise<unknown> {
  let heard: { error: unknown } | undefined
  d.once('error', (error) => { heard = { error } })
  start()
  await until(() => heard !== undefined, 'the error event of the domain')
  return (heard as unknown as { error: unknown }).error
}

async function shape (): Promise<NonNullable<DomainResults['shape']>> {
  const d = domain.create()
  let thisInRun: unknown
  const returned = d.run(function (this: unknown, a: number, b: number) { thisInRun = this; return `ran ${a + b}` }, 1, 2)
  return {
    exports: Object.keys(domain).sort(),
    createIsCreateDomain: domain.create === (domain as unknown as { createDomain: unknown }).createDomain,
    isEmitter: d instanceof EventEmitter && d instanceof domain.Domain,
    membersAtStart: d.members.length,
    activeAtStart: active(),
    processDomainAtStart: String((process as unknown as { domain: unknown }).domain),
    runReturns: String(returned),
    runThis: thisInRun === d ? 'the domain' : String(thisInRun)
  }
}

async function run (): Promise<NonNullable<DomainResults['run']>> {
  const d = domain.create()
  let inside: { isTheDomain: boolean, processDomainIsIt: boolean, stackLength: number } | undefined
  d.run(() => {
    inside = { isTheDomain: (domain as unknown as { active: unknown }).active === d, processDomainIsIt: (process as unknown as { domain: unknown }).domain === d, stackLength: stackLength() }
  })
  const activeAfter = { active: active(), stackLength: stackLength() }

  let seenInHandler = ''
  const ticking = domain.create()
  const tick = await hear(ticking, () => {
    ticking.run(() => { process.nextTick(() => { throw new Error('from a tick') }) })
  })
  const sticking = domain.create()
  sticking.on('error', () => { seenInHandler = active() })
  const fromImmediate = await hear(sticking, () => {
    sticking.run(() => { setImmediate(() => { throw new Error('from an immediate') }) })
  })

  const first = domain.create()
  const second = domain.create()
  const heardBy: string[] = []
  first.on('error', (error: Error) => { heardBy.push(`first:${error.message}`) })
  second.on('error', (error: Error) => { heardBy.push(`second:${error.message}`) })
  first.run(() => { process.nextTick(() => { throw new Error('one') }) })
  second.run(() => { process.nextTick(() => { throw new Error('two') }) })
  await until(() => heardBy.length === 2, 'the errors of two domains')

  const outer = domain.create()
  const inner = domain.create()
  const stack: number[] = []
  let innerActive = false
  let afterInner = false
  outer.run(() => {
    stack.push(stackLength())
    inner.run(() => { innerActive = (domain as unknown as { active: unknown }).active === inner; stack.push(stackLength()) })
    afterInner = (domain as unknown as { active: unknown }).active === outer
  })
  return {
    activeInside: inside as NonNullable<typeof inside>,
    activeAfter,
    tick: describe(tick, ticking),
    immediate: describe(fromImmediate, sticking),
    activeInHandler: seenInHandler,
    twoDomains: { first: heardBy.find((line) => line.startsWith('first')) ?? '', second: heardBy.find((line) => line.startsWith('second')) ?? '', separate: heardBy.length === 2 },
    nested: { inner: innerActive, afterInner, stack }
  }
}

async function emitters (): Promise<NonNullable<DomainResults['emitters']>> {
  const d = domain.create()
  const emitter = new EventEmitter()
  d.add(emitter)
  const afterAdd = d.members.length
  const added = await hear(d, () => { emitter.emit('error', new Error('emitter error')) })
  d.remove(emitter)
  const afterRemove = d.members.length
  let removedEmitterThrows = false
  try {
    emitter.emit('error', new Error('after remove'))
  } catch {
    removedEmitterThrows = true
  }

  const maker = domain.create()
  let made: EventEmitter | undefined
  maker.run(() => { made = new EventEmitter() })
  const madeEmitter = made as unknown as EventEmitter & { domain?: unknown }
  const madeHeard = await hear(maker, () => { madeEmitter.emit('error', new Error('made inside')) })

  const listening = domain.create()
  const withListener = new EventEmitter()
  listening.add(withListener)
  let domainHeard = false
  listening.on('error', () => { domainHeard = true })
  let heard = ''
  withListener.on('error', (error: Error) => { heard = error.message })
  withListener.emit('error', new Error('own listener'))
  return {
    added: describe(added, d, emitter),
    members: { afterAdd, afterRemove },
    removedEmitterThrows,
    madeInside: { domainIsIt: madeEmitter.domain === maker, heard: describe(madeHeard, maker, madeEmitter) },
    withAListener: { heard, domainHeard }
  }
}

async function bind (): Promise<NonNullable<DomainResults['bind']>> {
  const d = domain.create()
  let insideBound: unknown
  const adds = d.bind((a: number) => { insideBound = (domain as unknown as { active: unknown }).active; return a * 2 })
  const value = adds(4) as number

  const throws = d.bind((a: number, b: number) => { throw new Error(`bound ${a + b}`) })
  const heard = await hear(d, () => { process.nextTick(() => { throws(1, 2) }) })

  // Called straight, the function throws to its caller and the domain hears nothing: only an error nothing caught is the domain's.
  const calling = domain.create()
  const direct = calling.bind(() => { throw new Error('bound and called') })
  let toTheCaller: Error | undefined
  try { direct() } catch (error) { toTheCaller = error as Error }
  calling.exit()

  let seenThis: unknown
  const target = { name: 'target' }
  const sums = d.bind(function (this: unknown, a: number, b: number) { seenThis = this; return a + b })
  const sum = sums.call(target, 3, 4) as number

  const asyncDomain = domain.create()
  const later = asyncDomain.bind(() => { throw new Error('bound and later') })
  const asyncHeard = await hear(asyncDomain, () => { setImmediate(() => { later() }) })
  return {
    returns: { value, domainInside: insideBound === d },
    thrownInATick: describe(heard, d),
    thrownToTheCaller: { message: (toTheCaller as Error).message, keys: Object.keys(toTheCaller as Error).sort() },
    argumentsAndThis: { sum, thisIsGiven: seenThis === target },
    fromAnImmediate: describe(asyncHeard, asyncDomain)
  }
}

async function intercept (): Promise<NonNullable<DomainResults['intercept']>> {
  const d = domain.create()
  const called: unknown[] = []
  let inDomain = false
  const callback = d.intercept((...args: unknown[]) => { called.push(...args); inDomain = (domain as unknown as { active: unknown }).active === d; return 'callback result' })
  const returned = (callback as (...args: unknown[]) => unknown)(null, 'a', 'b')

  let errorCalled = false
  const watched = (): string => { errorCalled = true; return 'not reached' }
  const watching = d.intercept(watched)
  let errorReturned = 'nothing'
  const heard = await hear(d, () => { errorReturned = String((watching as (...args: unknown[]) => unknown)(new Error('first argument'), 'ignored')) })

  const throwing = domain.create()
  const callbackThrows = await hear(throwing, () => {
    const failing = throwing.intercept(() => { throw new Error('callback threw') }) as (...args: unknown[]) => unknown
    process.nextTick(() => { failing(null, 1) })
  })
  return {
    value: { called, returned },
    error: { called: errorCalled, returned: errorReturned, heard: describe(heard, d, undefined, watched) },
    callbackThrowsInATick: describe(callbackThrows, throwing),
    inDomain
  }
}

async function enterExit (): Promise<NonNullable<DomainResults['enterExit']>> {
  const base = stackLength()
  const d = domain.create()
  d.enter()
  const entered = { active: (domain as unknown as { active: unknown }).active === d, stack: stackLength() - base }
  d.exit()
  const exited = { stack: stackLength() - base }
  const outer = domain.create()
  const inner = domain.create()
  outer.enter()
  inner.enter()
  const nestedStack = stackLength() - base
  const nestedActive = (domain as unknown as { active: unknown }).active === inner
  inner.exit()
  const afterExit = (domain as unknown as { active: unknown }).active === outer
  outer.exit()
  return { entered, exited, nested: { stack: nestedStack, active: nestedActive, afterExit } }
}

publish<DomainResults>(async () => ({
  shape: await attempt(shape),
  run: await attempt(run),
  emitters: await attempt(emitters),
  bind: await attempt(bind),
  intercept: await attempt(intercept),
  enterExit: await attempt(enterExit)
}))
