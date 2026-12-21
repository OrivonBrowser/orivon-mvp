// Bundled against the shim by ./e2e-node-assert-timers-process.test.ts into the fixture app's page script: the parts of
// `timers/promises` and `console` a program counts on. `setTimeout` with a value, with a signal that aborted before and
// with one that aborts while it waits (Node's `AbortError`), `setImmediate`, `setInterval` as an async iterator that a
// `break` or an abort ends, `scheduler.wait` and `scheduler.yield`; and `console.Console` writing to streams the page gives
// it, `console.timeStamp`, `profile`, `context` and `createTask`. A case waits for a timer of 1 ms to fire, or for a signal
// that has aborted, and never for a stretch of the clock. Run under Node 24 itself this file gives the same answers to every
// case, so the expected values in the spec are Node's own.

import * as timers from 'timers'
import * as timersPromises from 'timers/promises'
import { Console } from 'console'
import { Writable } from 'stream'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

/** What a refused call threw, or what a promise rejected with, as far as a program tells one failure from another. */
interface Failure {
  readonly name: string
  readonly code: string | undefined
  readonly message: string
}

/** The members of `timers/promises` and `console` the cases call that their type declarations leave out. */
interface Scheduler {
  wait: (delay?: number, options?: { signal?: AbortSignal }) => Promise<void>
  yield: () => Promise<void>
}

interface ConsoleExtras {
  Console: typeof Console
  context: (name?: string) => Record<string, unknown>
  createTask: (name?: string) => { run: (callback?: () => unknown) => unknown }
  timeStamp: (label?: string) => unknown
  profile: (label?: string) => unknown
  profileEnd: (label?: string) => unknown
}

const scheduler = (timersPromises as unknown as { scheduler: Scheduler }).scheduler
const pageConsole = globalThis.console as unknown as ConsoleExtras

export interface TimersResults {
  /** `timers/promises` `setTimeout` and `setImmediate`: the value, a signal that aborted before and while waiting, the cause and the refusals. */
  readonly timeouts?: Outcome<{
    value: string
    noValue: string
    immediate: string
    alreadyAborted: Failure
    abortedWhileWaiting: Failure
    causeIsReason: boolean
    causeIsTheReasonGiven: boolean
    badSignal: Failure
    badDelay: Failure
    badOptions: Failure
    immediateAborted: Failure
  }>
  /** `setInterval` as an async iterator: the value of each tick, a `break` that stops it, an abort that ends it with an `AbortError`, and a signal that aborted before. */
  readonly intervals?: Outcome<{ ticks: string[], noValue: string[], afterBreak: number, aborted: { ticks: string[], error: Failure }, alreadyAborted: Failure }>
  /** `scheduler.wait` and `scheduler.yield`: what each resolves to, that `yield` lets a queued immediate run first, and the refusals. */
  readonly scheduler?: Outcome<{
    isScheduler: boolean
    waited: string
    yielded: string
    order: string[]
    abortedWait: Failure
    badWait: Failure
    promisesAreTheModule: boolean
  }>
  /** `console.Console`: what it writes to the two streams of the page's, by method. */
  readonly console?: Outcome<{
    isConsole: boolean
    globalHasConsole: boolean
    stdout: string
    stderr: string
    time: { end: boolean, log: boolean }
    withoutNew: string
    singleStream: string
    noStream: Failure
  }>
  /** What the page's `console` gives besides printing: `timeStamp`, `profile` and `profileEnd` answer, `context` makes a console, `createTask` a task that runs. */
  readonly pageConsole?: Outcome<{
    answers: string[]
    contextMembers: string[]
    contextLogIsFunction: boolean
    task: { run: unknown, noCallback: Failure, noName: Failure, hasRun: boolean }
  }>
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

async function timeouts (): Promise<NonNullable<TimersResults['timeouts']>> {
  const preAborted = AbortSignal.abort()
  const alreadyAborted = await rejectedError(timersPromises.setTimeout(60_000, 'never', { signal: preAborted }))
  const controller = new AbortController()
  const pending = rejectedError(timersPromises.setTimeout(60_000, 'never', { signal: controller.signal }))
  controller.abort()
  const abortedWhileWaiting = await pending
  const reason = new Error('the reason given')
  const given = new AbortController()
  const withReason = rejectedError(timersPromises.setTimeout(60_000, 'never', { signal: given.signal }))
  given.abort(reason)
  return {
    value: await timersPromises.setTimeout(1, 'value'),
    noValue: String(await timersPromises.setTimeout(1)),
    immediate: await timersPromises.setImmediate('now'),
    alreadyAborted: failure(alreadyAborted),
    abortedWhileWaiting: failure(abortedWhileWaiting),
    causeIsReason: (abortedWhileWaiting as { cause?: unknown }).cause === controller.signal.reason,
    causeIsTheReasonGiven: (await withReason as { cause?: unknown }).cause === reason,
    badSignal: await rejectedWith(timersPromises.setTimeout(1, 'v', { signal: {} as AbortSignal })),
    badDelay: await rejectedWith(timersPromises.setTimeout('x' as unknown as number, 'v')),
    badOptions: await rejectedWith(timersPromises.setTimeout(1, 'v', 'x' as unknown as object)),
    immediateAborted: await rejectedWith(timersPromises.setImmediate('v', { signal: AbortSignal.abort() }))
  }
}

async function intervals (): Promise<NonNullable<TimersResults['intervals']>> {
  const ticks: string[] = []
  for await (const value of timersPromises.setInterval(1, 'tick')) {
    ticks.push(value)
    if (ticks.length === 3) break
  }
  const noValue: string[] = []
  for await (const value of timersPromises.setInterval(1)) {
    noValue.push(String(value))
    if (noValue.length === 2) break
  }
  const controller = new AbortController()
  const seen: string[] = []
  let error: unknown
  try {
    for await (const value of timersPromises.setInterval(1, 'again', { signal: controller.signal })) {
      seen.push(value)
      controller.abort()
    }
  } catch (thrown) { error = thrown }
  if (error === undefined) throw new Error('the loop did not throw')
  const never = async (): Promise<void> => { for await (const _ of timersPromises.setInterval(1, 'x', { signal: AbortSignal.abort() })) { /* not reached */ } }
  return {
    ticks,
    noValue,
    afterBreak: ticks.length,
    aborted: { ticks: seen, error: failure(error) },
    alreadyAborted: await rejectedWith(never())
  }
}

async function schedulerCases (): Promise<NonNullable<TimersResults['scheduler']>> {
  const order: string[] = []
  timers.setImmediate(() => { order.push('immediate') })
  const yielded = await scheduler.yield()
  order.push('after yield')
  const waited = await scheduler.wait(1)
  return {
    isScheduler: scheduler.constructor.name === 'Scheduler',
    waited: String(waited),
    yielded: String(yielded),
    order,
    abortedWait: await rejectedWith(scheduler.wait(60_000, { signal: AbortSignal.abort() })),
    badWait: await rejectedWith(scheduler.wait('x' as unknown as number)),
    promisesAreTheModule: (timers as unknown as { promises: { setTimeout: unknown } }).promises.setTimeout === timersPromises.setTimeout
  }
}

/** A stream that keeps what is written to it. */
function collector (): { stream: Writable, text: () => string } {
  let text = ''
  const stream = new Writable({ write (chunk: Buffer, _encoding, callback) { text += String(chunk); callback() } })
  return { stream, text: () => text }
}

function consoleCases (): NonNullable<TimersResults['console']> {
  const out = collector()
  const err = collector()
  const written = new Console({ stdout: out.stream, stderr: err.stream, colorMode: false })
  written.log('plain %s %d %j', 'text', 42, { a: 1 })
  written.info('info')
  written.debug('debug')
  written.warn('warn')
  written.error('error %s', 'text')
  written.group('Group')
  written.log('inside')
  written.group()
  written.log('deeper')
  written.groupEnd()
  written.groupEnd()
  written.log('outside')
  written.count()
  written.count()
  written.count('named')
  written.countReset()
  written.count()
  written.assert(true, 'not written')
  written.assert(false, 'written %s', 'with a format')
  written.dir({ a: { b: { c: {} } } }, { depth: 0 })
  written.table([{ a: 1, b: 'x' }, { a: 2 }])
  written.table([[1, 2], [3, 4]])
  const timed = collector()
  const timing = new Console({ stdout: timed.stream, colorMode: false })
  timing.time('label')
  timing.timeLog('label', 'and more')
  const afterLog = timed.text()
  timing.timeEnd('label')
  const afterEnd = timed.text().slice(afterLog.length)
  const without = collector()
  const called = (Console as unknown as (options: object) => { log: (text: string) => void })({ stdout: without.stream })
  called.log('no new')
  const single = collector()
  new Console(single.stream).log('one stream')
  return {
    isConsole: new Console({ stdout: out.stream }) instanceof Console,
    // Several bundles in one page each set the page console's `Console` as they load, so only its presence is asked.
    globalHasConsole: typeof pageConsole.Console === 'function',
    stdout: out.text(),
    stderr: err.text(),
    time: { end: /^label: [\d.]+(ms|s)\n$/.test(afterEnd), log: /^label: [\d.]+(ms|s) and more\n$/.test(afterLog) },
    withoutNew: without.text(),
    singleStream: single.text(),
    noStream: thrownBy(() => new (Console as unknown as new (options?: object) => unknown)())
  }
}

function pageConsoleCases (): NonNullable<TimersResults['pageConsole']> {
  const context = pageConsole.context('named')
  const task = pageConsole.createTask('work')
  return {
    answers: [pageConsole.timeStamp('label'), pageConsole.profile('p'), pageConsole.profileEnd('p')].map((answer) => String(answer)),
    // Chromium spells one member `dirxml` where Node's context spells it `dirXml`, so the names are compared in lower case.
    contextMembers: Object.getOwnPropertyNames(context).map((name) => name.toLowerCase()),
    contextLogIsFunction: typeof context.log === 'function',
    task: {
      run: task.run(() => 'ran'),
      noCallback: thrownBy(() => task.run('x' as unknown as () => void)),
      noName: thrownBy(() => pageConsole.createTask()),
      hasRun: typeof task.run === 'function'
    }
  }
}

async function run (): Promise<TimersResults> {
  return {
    timeouts: await attempt(timeouts),
    intervals: await attempt(intervals),
    scheduler: await attempt(schedulerCases),
    console: await attempt(consoleCases),
    pageConsole: await attempt(pageConsoleCases)
  }
}

;(globalThis as unknown as { timersE2e: { run: () => Promise<TimersResults> } }).timersE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
