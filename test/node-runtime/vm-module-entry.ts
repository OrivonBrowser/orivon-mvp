// Bundled against the shim by ./e2e-node-workers-vm.test.ts into the fixture app's page script: what a program counts on from
// `vm` in a bundled app page. `runInNewContext` with a sandbox object, `new vm.Script(...)` and its `runInContext`,
// `createContext` with a sandbox and `isContext` before and after, the `timeout` option, and `runInThisContext`. Each step
// returns its own error rather than throwing, so a red test names the call that failed. Run under Node 24 itself this file gives
// the same answers to every case but the ones the spec marks Orivon's (a name of the page's global that a context reads as
// `undefined`, and the intrinsics a context shares with the page).

import { Script, createContext, isContext, runInContext, runInNewContext, runInThisContext } from 'vm'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

/** What a refused call threw, as far as a program tells one failure from another. */
interface Failure {
  readonly name: string
  readonly code: string | undefined
  readonly message: string
}

export interface VmResults {
  /** `runInNewContext` with a sandbox: the value, the sandbox after a run, `this`, a name nothing declares, and what a context cannot name. */
  readonly newContext?: Outcome<{
    sum: unknown
    assigned: unknown
    sandboxAfter: unknown
    thisIsGlobal: unknown
    undeclared: Failure
    typeofs: unknown
    intrinsics: unknown
  }>
  /** A `vm.Script` run in a context again and again, in a new context, and what it declares; a syntax error comes at construction. */
  readonly script?: Outcome<{
    runs: unknown[]
    inNewContext: unknown
    declared: unknown
    contextAfter: unknown
    laterRun: unknown
    inThisContext: unknown
    syntaxError: string
  }>
  /** `createContext` and `isContext`, and what each refuses. */
  readonly contexts?: Outcome<{
    before: boolean
    after: boolean
    sameObject: boolean
    plainObject: boolean
    emptyContext: boolean
    isContextRefused: Failure
    runInContextRefused: Failure
    createContextRefused: Failure
  }>
  /** The `timeout` option: checked as Node checks it, a run that ends in time gives its value, and a run that outlasts it, and whether that run reached its end. */
  readonly timeout?: Outcome<{
    inTime: unknown
    scriptInTime: unknown
    zero: Failure
    notNumber: Failure
    overrun: unknown
    reachedEnd: boolean
  }>
  /** `runInThisContext`: the page's own globals, a `var` that lands on them, `this`, an error of the page's own class, and a syntax error. */
  readonly thisContext?: Outcome<{
    seen: unknown
    declared: unknown
    thisIsGlobal: unknown
    scriptSeen: unknown
    thrown: { name: string, message: string, isPageClass: boolean }
    syntaxError: string
  }>
  /** What a context shares with the page, which Node's does not: the page's own `Error` and `Array` classes, and a global of the page read by name. Orivon's. */
  readonly realm?: Outcome<{
    errorIsPageClass: boolean
    arrayIsPageClass: boolean
    pageNameRead: unknown
    processRead: unknown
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

/** What `call` gave back, or what it threw: a case that must tell a throw from a value. */
function outcomeOf (call: () => unknown): { returned: string } | { thrown: Failure } {
  try { return { returned: String(call()) } } catch (error) { return { thrown: failure(error) } }
}

/** A value from a context, copied into the page's own arrays and objects (a context's may be another realm's). */
function copy (value: unknown): unknown {
  return JSON.parse(JSON.stringify(value)) as unknown
}

function newContext (): NonNullable<VmResults['newContext']> {
  const sandbox: Record<string, unknown> = { a: 1, b: 2, list: [1, 2, 3] }
  const sum = runInNewContext('a + b', sandbox)
  // A `var` becomes a property of the sandbox, as do a name assigned without one and a property of `this`.
  const assigned = runInNewContext('var made = list.length * 2; extra = "x"; this.viaThis = 1; made', sandbox)
  const intrinsicsCode = '[[] instanceof Array, typeof Array, typeof JSON, typeof Math.max, typeof Promise, typeof Symbol.iterator, typeof globalThis.Array]'
  return {
    sum,
    assigned,
    sandboxAfter: copy(sandbox),
    thisIsGlobal: runInNewContext('this === globalThis', {}),
    undeclared: thrownBy(() => runInNewContext('missing', {})),
    // `typeof` of a name a page has and a plain context does not: nothing of the page's, and nothing of Node's, is in a context.
    typeofs: copy(runInNewContext('[typeof window, typeof process, typeof require, typeof fetch, typeof orivon, typeof document, typeof module]', {})),
    intrinsics: copy(runInNewContext(intrinsicsCode, {}))
  }
}

function script (): NonNullable<VmResults['script']> {
  const counter = new Script('count += step; count')
  const context = createContext({ count: 0, step: 5 }) as Record<string, unknown>
  const runs: unknown[] = [counter.runInContext(context), counter.runInContext(context)]
  context.step = 1
  runs.push(counter.runInContext(context))
  const inNewContext = counter.runInNewContext({ count: 100, step: 1 })
  // `var` and a function become properties of the context; `let`, `const` and `class` stay in the context for the next run.
  const declared = new Script('var v = 2; function f () { return v * 2 }; let l = 5; const k = 6; class C {}; v').runInContext(context)
  const contextAfter = { v: context.v, f: typeof context.f, l: String(context.l), k: String(context.k), C: String(context.C), fResult: (context.f as () => number)() }
  const laterRun = new Script('l + k + v').runInContext(context)
  return {
    runs,
    inNewContext,
    declared,
    contextAfter,
    laterRun,
    inThisContext: new Script('1 + 1').runInThisContext(),
    syntaxError: thrownBy(() => new Script('var = ;')).name
  }
}

function contexts (): NonNullable<VmResults['contexts']> {
  const sandbox = {}
  const before = isContext(sandbox)
  const created = createContext(sandbox)
  return {
    before,
    after: isContext(sandbox),
    sameObject: created === sandbox,
    plainObject: isContext({}),
    emptyContext: isContext(createContext()),
    isContextRefused: thrownBy(() => isContext(5 as unknown as object)),
    runInContextRefused: thrownBy(() => runInContext('1', {})),
    createContextRefused: thrownBy(() => createContext(5 as unknown as object))
  }
}

function timeout (): NonNullable<VmResults['timeout']> {
  // The loop runs for 200 ms, ten times the timeout: a run stopped in it never sets `reachedEnd`.
  const overrunCode = 'var end = Date.now() + 200; while (Date.now() < end) {} reachedEnd = true; "finished"'
  const overrunSandbox: { reachedEnd?: boolean } = {}
  return {
    inTime: runInNewContext('1 + 1', {}, { timeout: 5000 }),
    scriptInTime: new Script('2 * 3').runInNewContext({}, { timeout: 5000 }),
    zero: thrownBy(() => runInNewContext('1', {}, { timeout: 0 })),
    notNumber: thrownBy(() => runInNewContext('1', {}, { timeout: 'soon' as unknown as number })),
    overrun: outcomeOf(() => runInNewContext(overrunCode, overrunSandbox, { timeout: 20 })),
    reachedEnd: overrunSandbox.reachedEnd === true
  }
}

function thisContext (): NonNullable<VmResults['thisContext']> {
  const page = globalThis as unknown as Record<string, unknown>
  page.__vmMarker = 41
  try {
    const seen = runInThisContext('__vmMarker + 1')
    runInThisContext('var madeByVm = 7; globalThis.alsoMade = 8')
    const declared = { madeByVm: page.madeByVm, alsoMade: page.alsoMade }
    const thrown = thrownBy(() => runInThisContext('throw new RangeError("boom")'))
    let isPageClass = false
    try { runInThisContext('throw new RangeError("boom")') } catch (error) { isPageClass = error instanceof RangeError }
    return {
      seen,
      declared,
      thisIsGlobal: runInThisContext('this === globalThis'),
      scriptSeen: new Script('typeof __vmMarker').runInThisContext(),
      thrown: { name: thrown.name, message: thrown.message, isPageClass },
      syntaxError: thrownBy(() => runInThisContext('var = ;')).name
    }
  } finally {
    // A `var` made by `runInThisContext` cannot be deleted in Node, so nothing is deleted: the page ends with the run.
    page.__vmMarker = undefined
    page.madeByVm = undefined
    page.alsoMade = undefined
  }
}

/** The names a context shares with the page and Node does not: the page's own `Error`, its own arrays, and a global of the page read by name. */
function realm (): NonNullable<VmResults['realm']> {
  let errorIsPageClass = false
  try { runInNewContext('throw new TypeError("boom")', {}) } catch (error) { errorIsPageClass = error instanceof TypeError }
  return {
    errorIsPageClass,
    arrayIsPageClass: runInNewContext('[]', {}) instanceof Array,
    pageNameRead: outcomeOf(() => runInNewContext('orivon', {})),
    processRead: outcomeOf(() => runInNewContext('process', {}))
  }
}

async function run (): Promise<VmResults> {
  return {
    newContext: await attempt(newContext),
    script: await attempt(script),
    contexts: await attempt(contexts),
    timeout: await attempt(timeout),
    thisContext: await attempt(thisContext),
    realm: await attempt(realm)
  }
}

;(globalThis as unknown as { vmE2e: { run: () => Promise<VmResults> } }).vmE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
