// Bundled against the shim by ./e2e-node-assert-timers-process.test.ts into the fixture app's page script: the parts of
// `assert` a test library counts on. `partialDeepStrictEqual`, the `AssertionError` a failed `deepStrictEqual`,
// `strictEqual` and `partialDeepStrictEqual` throw (class, `code`, `generatedMessage`, `operator`, `actual`, `expected` and
// Node's diff in the message), `throws` and `rejects` with a validation object, a RegExp and a class, `match` and
// `doesNotMatch`, `ifError`, `CallTracker` and the `Assert` class. The values are plain data, as the shim's note for
// `assert` asks: it prints a Promise, a Proxy or an iterator unlike Node. Run under Node 24 itself this file gives the same
// answers to every case, so the expected values in the spec are Node's own.

import * as assert from 'assert'

/** What a step answered, or why it threw: `String(error)` carries the error's name and message. */
type Outcome<T> = T | { error: string }

/** An `AssertionError` as far as a test runner tells one from another. */
interface Assertion {
  readonly name: string
  readonly code: string | undefined
  readonly message: string
  readonly generatedMessage: boolean
  readonly operator: string | undefined
  readonly actual: unknown
  readonly expected: unknown
  readonly isAssertionError: boolean
  readonly isError: boolean
  readonly firstStackLine: string
}

/** What a refused call threw, as far as a program tells one failure from another. */
interface Failure {
  readonly name: string
  readonly code: string | undefined
  readonly message: string
}

/** The members of `assert` the cases call that its type declarations leave out or type for another shape. */
interface AssertFunctions {
  partialDeepStrictEqual: (actual: unknown, expected: unknown, message?: string) => void
  Assert: new (options?: { diff?: string, strict?: boolean, skipPrototype?: boolean }) => {
    equal: (actual: unknown, expected: unknown, message?: string) => void
    deepEqual: (actual: unknown, expected: unknown, message?: string) => void
    strictEqual: (actual: unknown, expected: unknown, message?: string) => void
    deepStrictEqual: (actual: unknown, expected: unknown, message?: string) => void
    notEqual: (actual: unknown, expected: unknown, message?: string) => void
  }
}

const { partialDeepStrictEqual, Assert } = assert as unknown as AssertFunctions

export interface AssertResults {
  /** `partialDeepStrictEqual` of subsets that pass and of values that do not, and the error the second kind throws. */
  readonly partial?: Outcome<{ passes: boolean[], failures: Assertion[], strictKinds: Assertion }>
  /** The error `deepStrictEqual`, `strictEqual`, `notStrictEqual` and `equal` throw: every field, and Node's diff in the message. */
  readonly assertionErrors?: Outcome<{
    deepStrict: Assertion
    strict: Assertion
    multiline: Assertion
    notStrict: Assertion
    loose: Assertion
    custom: Assertion
    ownError: boolean
    constructed: { name: string, code: string | undefined, message: string, generatedMessage: boolean, operator: string, actual: unknown, expected: unknown, stackStartsWithName: boolean }
    ok: Assertion
    fail: Assertion
    failWith: Assertion
  }>
  /** `throws` with a validation object, a RegExp, a class and a function; `rejects` and `doesNotThrow`; what each reports when the check fails. */
  readonly throws?: Outcome<{
    passes: boolean[]
    objectMismatch: Assertion
    regexpMismatch: Assertion
    nothingThrown: Assertion
    classMismatch: Assertion
    functionValidator: boolean[]
    doesNotThrow: Assertion
    rejectsPasses: boolean[]
    rejectsNothing: Assertion
    rejectsNotPromise: Failure
    doesNotRejectFails: Assertion
  }>
  /** `match` and `doesNotMatch` of text and a RegExp, and what they refuse. */
  readonly match?: Outcome<{ passes: boolean[], noMatch: Assertion, matchedButMustNot: Assertion, notText: Assertion, notRegExp: Failure }>
  /** `ifError` of nothing, of an error and of other values. */
  readonly ifError?: Outcome<{ passes: boolean[], error: Assertion, text: Assertion, zero: Assertion, ownStackKept: boolean }>
  /** `CallTracker`: a function called the expected number of times, one called too seldom or too often, the calls it recorded and `reset`. */
  readonly callTracker?: Outcome<{
    verified: boolean
    returned: number
    reportEmpty: number
    tooFew: Assertion
    tooMany: Assertion
    report: Array<{ message: string, actual: number, expected: number, operator: string }>
    calls: Array<{ arguments: unknown[] }>
    afterReset: number
    notTracked: Failure
  }>
  /** The `Assert` class: strict by default, loose with `strict: false`, and what it refuses. */
  readonly assertClass?: Outcome<{
    isFunction: boolean
    strictDefault: Assertion
    loose: boolean[]
    looseStrictMethod: Assertion
    badDiff: Failure
    instanceOfError: boolean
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

/** What an error's `actual` or `expected` holds, in a form that crosses to the test as the same value: an error or a RegExp as its text. */
function carried (value: unknown): unknown {
  if (value instanceof Error) return `${value.name}: ${value.message}`
  if (value instanceof RegExp) return String(value)
  if (typeof value === 'function') return `[Function ${value.name}]`
  return value
}

/** The fields of an error that is an `AssertionError`, with the first line of its stack. */
function assertion (error: unknown): Assertion {
  const thrown = error as assert.AssertionError
  return {
    name: thrown.name,
    code: thrown.code,
    message: thrown.message,
    generatedMessage: thrown.generatedMessage,
    operator: thrown.operator,
    actual: carried(thrown.actual),
    expected: carried(thrown.expected),
    isAssertionError: error instanceof assert.AssertionError,
    isError: error instanceof Error,
    firstStackLine: String(thrown.stack).split('\n')[0] ?? ''
  }
}

/** What `call` throws: the case fails when it throws nothing. */
function thrownBy (call: () => unknown): Failure {
  try { call() } catch (error) { return failure(error) }
  throw new Error('the call did not throw')
}

/** The `AssertionError` `call` throws. */
function failedWith (call: () => unknown): Assertion {
  try { call() } catch (error) { return assertion(error) }
  throw new Error('the call did not throw')
}

/** The `AssertionError` `promise` rejects with. */
async function rejectedAssertion (promise: Promise<unknown>): Promise<Assertion> {
  try { await promise } catch (error) { return assertion(error) }
  throw new Error('the promise did not reject')
}

/** Whether `call` returned without throwing. */
function passes (call: () => unknown): boolean {
  call()
  return true
}

function partial (): NonNullable<AssertResults['partial']> {
  return {
    passes: [
      passes(() => { partialDeepStrictEqual({ a: 1, b: { c: 2, d: 3 }, e: [1, 2, 3] }, { b: { c: 2 } }) }),
      passes(() => { partialDeepStrictEqual([1, 2, 3, 4], [2, 4]) }),
      passes(() => { partialDeepStrictEqual(new Set([1, 2, 3]), new Set([1, 3])) }),
      passes(() => { partialDeepStrictEqual(new Map([['a', 1], ['b', 2]]), new Map([['b', 2]])) }),
      passes(() => { partialDeepStrictEqual({ a: 1 }, {}) })
    ],
    failures: [
      failedWith(() => { partialDeepStrictEqual({ a: 1, b: 2 }, { a: 2 }) }),
      failedWith(() => { partialDeepStrictEqual([1, 2], [3]) }),
      failedWith(() => { partialDeepStrictEqual({ a: 1 }, { a: 1, b: 2 }, 'a message of its own') })
    ],
    // Strict: `1` is not `'1'`.
    strictKinds: failedWith(() => { partialDeepStrictEqual(1, '1') })
  }
}

function assertionErrors (): NonNullable<AssertResults['assertionErrors']> {
  const own = new TypeError('the caller\'s own error')
  let ownError = false
  try { assert.strictEqual(1, 2, own) } catch (error) { ownError = error === own }
  const constructed = new assert.AssertionError({ actual: 1, expected: 2, operator: 'strictEqual' })
  return {
    deepStrict: failedWith(() => { assert.deepStrictEqual({ a: 1, b: [1, 2, 3], c: 'same' }, { a: 1, b: [1, 2, 4], c: 'same' }) }),
    strict: failedWith(() => { assert.strictEqual(1, 2) }),
    multiline: failedWith(() => { assert.strictEqual('first\nsecond\nthird', 'first\nchanged\nthird') }),
    notStrict: failedWith(() => { assert.notStrictEqual(5, 5) }),
    loose: failedWith(() => { assert.equal(1, 2) }),
    custom: failedWith(() => { assert.strictEqual(1, 2, 'custom message') }),
    ownError,
    constructed: {
      name: constructed.name,
      code: constructed.code,
      message: constructed.message,
      generatedMessage: constructed.generatedMessage,
      operator: constructed.operator,
      actual: carried(constructed.actual),
      expected: carried(constructed.expected),
      stackStartsWithName: String(constructed.stack).startsWith('AssertionError [ERR_ASSERTION]: ')
    },
    ok: failedWith(() => { assert.ok(0, 'zero is not truthy') }),
    fail: failedWith(() => { assert.fail() }),
    failWith: failedWith(() => { assert.fail('stopped on purpose') })
  }
}

async function throws (): Promise<NonNullable<AssertResults['throws']>> {
  const bad = (): never => { throw new TypeError('bad value') }
  return {
    passes: [
      passes(() => { assert.throws(bad, { name: 'TypeError', message: 'bad value' }) }),
      passes(() => { assert.throws(bad, /bad/) }),
      passes(() => { assert.throws(bad, { message: /^bad/, name: 'TypeError' }) }),
      passes(() => { assert.throws(bad, TypeError) }),
      passes(() => { assert.throws(bad) }),
      passes(() => { assert.throws(bad, Error, 'a message nobody sees') })
    ],
    objectMismatch: failedWith(() => { assert.throws(bad, { name: 'RangeError', message: 'bad value' }) }),
    regexpMismatch: failedWith(() => { assert.throws(bad, /^good/) }),
    nothingThrown: failedWith(() => { assert.throws(() => {}) }),
    classMismatch: failedWith(() => { assert.throws(bad, RangeError) }),
    functionValidator: [
      passes(() => { assert.throws(bad, (error: unknown) => error instanceof TypeError) }),
      (() => { try { assert.throws(bad, (): boolean => false) } catch { return true } return false })()
    ],
    doesNotThrow: failedWith(() => { assert.doesNotThrow(bad) }),
    rejectsPasses: [
      await (async () => { await assert.rejects(Promise.reject(new Error('no')), /no/); return true })(),
      await (async () => { await assert.rejects(async () => { throw new TypeError('async') }, { name: 'TypeError', message: 'async' }); return true })(),
      await (async () => { await assert.doesNotReject(Promise.resolve(1)); return true })()
    ],
    rejectsNothing: await rejectedAssertion(assert.rejects(async () => {})),
    rejectsNotPromise: await (async () => { try { await assert.rejects((() => 5) as unknown as () => Promise<unknown>) } catch (error) { return failure(error) } throw new Error('did not reject') })(),
    doesNotRejectFails: await rejectedAssertion(assert.doesNotReject(Promise.reject(new Error('it did'))))
  }
}

function match (): NonNullable<AssertResults['match']> {
  return {
    passes: [
      passes(() => { assert.match('I will pass', /pass/) }),
      passes(() => { assert.doesNotMatch('I will pass', /fail/) })
    ],
    noMatch: failedWith(() => { assert.match('I will fail', /pass/) }),
    matchedButMustNot: failedWith(() => { assert.doesNotMatch('I will fail', /fail/) }),
    notText: failedWith(() => { assert.match(123 as unknown as string, /x/) }),
    notRegExp: thrownBy(() => { assert.match('x', 'x' as unknown as RegExp) })
  }
}

function ifError (): NonNullable<AssertResults['ifError']> {
  const own = new Error('boom')
  let ownStackKept = false
  try { assert.ifError(own) } catch (error) { ownStackKept = String((error as Error).stack).includes('boom') }
  return {
    passes: [passes(() => { assert.ifError(null) }), passes(() => { assert.ifError(undefined) })],
    error: failedWith(() => { assert.ifError(new Error('boom')) }),
    text: failedWith(() => { assert.ifError('went wrong') }),
    zero: failedWith(() => { assert.ifError(0) }),
    ownStackKept
  }
}

function callTracker (): NonNullable<AssertResults['callTracker']> {
  const tracker = new assert.CallTracker()
  const twice = tracker.calls(function double (value: number) { return value * 2 }, 2)
  const first = twice(1)
  twice(2)
  const verified = passes(() => { tracker.verify() })
  const reportEmpty = tracker.report().length
  const few = new assert.CallTracker()
  const seldomCalled = few.calls(function seldom () {}, 2)
  seldomCalled()
  const tooFew = failedWith(() => { few.verify() })
  const report = few.report().map((entry) => ({ message: entry.message, actual: entry.actual, expected: entry.expected, operator: entry.operator }))
  const many = new assert.CallTracker()
  const onceCalled = many.calls(function once () {}, 1)
  onceCalled()
  onceCalled()
  const tooMany = failedWith(() => { many.verify() })
  const recording = new assert.CallTracker()
  const sum = recording.calls((a: number, b: number) => a + b)
  sum(1, 2)
  sum(3, 4)
  const calls = recording.getCalls(sum).map((call) => ({ arguments: call.arguments }))
  recording.reset(sum)
  return {
    verified,
    returned: first,
    reportEmpty,
    tooFew,
    tooMany,
    report,
    calls,
    afterReset: recording.getCalls(sum).length,
    notTracked: thrownBy(() => recording.getCalls(() => {}))
  }
}

function assertClass (): NonNullable<AssertResults['assertClass']> {
  const strict = new Assert()
  const loose = new Assert({ strict: false })
  return {
    isFunction: typeof Assert === 'function',
    strictDefault: failedWith(() => { strict.equal(1, '1') }),
    loose: [
      passes(() => { loose.equal(1, '1') }),
      passes(() => { loose.deepEqual({ a: 1 }, { a: '1' }) })
    ],
    looseStrictMethod: failedWith(() => { loose.strictEqual(1, '1') }),
    badDiff: thrownBy(() => new Assert({ diff: 'bad' })),
    instanceOfError: (() => { try { strict.strictEqual(1, 2) } catch (error) { return error instanceof assert.AssertionError } return false })()
  }
}

async function run (): Promise<AssertResults> {
  return {
    partial: await attempt(partial),
    assertionErrors: await attempt(assertionErrors),
    throws: await attempt(throws),
    match: await attempt(match),
    ifError: await attempt(ifError),
    callTracker: await attempt(callTracker),
    assertClass: await attempt(assertClass)
  }
}

;(globalThis as unknown as { assertE2e: { run: () => Promise<AssertResults> } }).assertE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
