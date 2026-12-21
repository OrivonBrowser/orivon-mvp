// What a Node program counts on from `assert`, `timers/promises`, `console` and `process` (with `tty`) in a bundled app
// page, beyond their everyday members. `assert`: `partialDeepStrictEqual`, the `AssertionError` of a failed
// `deepStrictEqual` or `strictEqual` with Node's diff in its message, `throws` and `rejects` with a validation object, a
// RegExp and a class, `match` and `doesNotMatch`, `ifError`, `CallTracker` and the `Assert` class. `timers/promises`:
// `setTimeout` with a value and with an aborted signal, `setInterval` as an async iterator, `scheduler.wait` and
// `scheduler.yield`; `console`: `console.Console` over streams, `timeStamp`, `context` and `createTask`. `process`:
// `hrtime`, `emitWarning`, `stdout.write` with a callback, `cpuUsage`, `resourceUsage` and `memoryUsage`, the user and
// group ids, `getBuiltinModule`, `exitCode`, and the error `tty.WriteStream` throws for a descriptor that is no terminal.
// One launch runs every case, each module in its own bundle. A case never reads a clock or a value of this host: it asks
// for an order, a type or a range, and a timer of 1 ms stands for the clock. The expected values are the answers Node 24
// gives to the same code, but for the ones marked Orivon's.
//
// Run with `npm run test:e2e`, or directly:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-node-assert-timers-process.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { evaluateRetrying, HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { AssertResults } from './assert-module-entry.js'
import type { TimersResults } from './timers-module-entry.js'
import type { ProcessResults } from './process-module-entry.js'
import type { Manifest } from '../../src/contracts/index.js'

const ORIGIN = 'https://node-assert-timers-process-e2e.orivon.test'
const MANIFEST: Manifest = {
  orivonApiVersion: 0,
  id: 'app.orivon.node-assert-timers-process-e2e',
  name: 'node assert, timers and process e2e fixture',
  version: '1.0.0',
  entry: 'index.html',
  assets: ['assert.js', 'timers.js', 'process.js'],
  capabilities: {}
}

let app: ElectronApplication | undefined
let assertion: AssertResults
let timers: TimersResults
let proc: ProcessResults
let assertDetail = ''
let timersDetail = ''
let processDetail = ''

beforeAll(async () => {
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  const entry = async (name: string): Promise<Uint8Array> => await bundleForApp(fileURLToPath(new URL(name, import.meta.url)))
  const page = '<!doctype html><html><head><title>node assert timers process fixture</title>' +
    '<script src="/assert.js"></script><script src="/timers.js"></script><script src="/process.js"></script></head>' +
    '<body><h1>node assert timers process fixture</h1></body></html>'
  const served = await serveApp(app, ORIGIN, MANIFEST, null, {
    '/index.html': new TextEncoder().encode(page),
    '/assert.js': await entry('./assert-module-entry.ts'),
    '/timers.js': await entry('./timers-module-entry.ts'),
    '/process.js': await entry('./process-module-entry.ts')
  })
  expect(served, 'the fixture is registered for serving').toEqual({ granted: true, registered: true })
  const view = await navigateToFixture(app, `${ORIGIN}/`, 'node assert timers process fixture')
  for (const global of ['assertE2e', 'timersE2e', 'processE2e'] as const) await waitForPageGlobal(view, global)
  assertion = await evaluateRetrying(view, async () => await (globalThis as unknown as { assertE2e: { run: () => Promise<AssertResults> } }).assertE2e.run(), 60_000)
  timers = await evaluateRetrying(view, async () => await (globalThis as unknown as { timersE2e: { run: () => Promise<TimersResults> } }).timersE2e.run(), 60_000)
  proc = await evaluateRetrying(view, async () => await (globalThis as unknown as { processE2e: { run: () => Promise<ProcessResults> } }).processE2e.run(), 60_000)
  assertDetail = JSON.stringify(assertion)
  timersDetail = JSON.stringify(timers)
  processDetail = JSON.stringify(proc)
}, 300_000)

afterAll(async () => {
  if (app !== undefined) await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The failure a step recorded, narrowed to the part of it a program tells failures apart by. */
const kindOf = (failure: { name: string, code?: string | undefined } | undefined): string => `${failure?.name} ${failure?.code}`

it('[app:node-assert-partial-deep-equal-errors-and-call-tracker] assert.partialDeepStrictEqual, deepStrictEqual and strictEqual throw an AssertionError with Node\'s class, code, operator, generatedMessage, fields and diff, throws and rejects check a validation object, a RegExp, a class or a function, match, doesNotMatch and ifError fail with Node\'s messages, CallTracker reports a function called the wrong number of times, and the Assert class is strict unless told otherwise', () => {
  expect(assertion.error, assertDetail).toBeUndefined()
  // Passing subsets and the failures of values that are not; the message holds Node's diff, `+` for what was given and `-` for what was expected.
  expect(assertion.partial, assertDetail).toEqual({
    passes: [true, true, true, true, true],
    failures: [
      {
        name: 'AssertionError',
        code: 'ERR_ASSERTION',
        message: 'Expected values to be partially and strictly deep-equal:\n+ actual - expected\n\n  {\n+   a: 1,\n+   b: 2\n-   a: 2\n  }\n',
        generatedMessage: true,
        operator: 'partialDeepStrictEqual',
        actual: { a: 1, b: 2 },
        expected: { a: 2 },
        isAssertionError: true,
        isError: true,
        firstStackLine: 'AssertionError [ERR_ASSERTION]: Expected values to be partially and strictly deep-equal:'
      },
      {
        name: 'AssertionError',
        code: 'ERR_ASSERTION',
        message: 'Expected values to be partially and strictly deep-equal:\n+ actual - expected\n\n  [\n+   1,\n+   2\n-   3\n  ]\n',
        generatedMessage: true,
        operator: 'partialDeepStrictEqual',
        actual: [1, 2],
        expected: [3],
        isAssertionError: true,
        isError: true,
        firstStackLine: 'AssertionError [ERR_ASSERTION]: Expected values to be partially and strictly deep-equal:'
      },
      {
        name: 'AssertionError',
        code: 'ERR_ASSERTION',
        message: 'a message of its own\n+ actual - expected\n\n  {\n    a: 1,\n-   b: 2\n  }\n',
        generatedMessage: false,
        operator: 'partialDeepStrictEqual',
        actual: { a: 1 },
        expected: { a: 1, b: 2 },
        isAssertionError: true,
        isError: true,
        firstStackLine: 'AssertionError [ERR_ASSERTION]: a message of its own'
      }
    ],
    strictKinds: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'Expected values to be partially and strictly deep-equal:\n\n1 !== \'1\'\n',
      generatedMessage: true,
      operator: 'partialDeepStrictEqual',
      actual: 1,
      expected: '1',
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: Expected values to be partially and strictly deep-equal:'
    }
  })
  expect(assertion.assertionErrors, assertDetail).toEqual({
    deepStrict: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'Expected values to be strictly deep-equal:\n+ actual - expected\n\n  {\n    a: 1,\n    b: [\n      1,\n      2,\n+     3\n-     4\n    ],\n    c: \'same\'\n  }\n',
      generatedMessage: true,
      operator: 'deepStrictEqual',
      actual: { a: 1, b: [1, 2, 3], c: 'same' },
      expected: { a: 1, b: [1, 2, 4], c: 'same' },
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:'
    },
    strict: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'Expected values to be strictly equal:\n\n1 !== 2\n',
      generatedMessage: true,
      operator: 'strictEqual',
      actual: 1,
      expected: 2,
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:'
    },
    multiline: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'Expected values to be strictly equal:\n+ actual - expected\n\n+ \'first\\nsecond\\nthird\'\n- \'first\\nchanged\\nthird\'\n          ^\n',
      generatedMessage: true,
      operator: 'strictEqual',
      actual: 'first\nsecond\nthird',
      expected: 'first\nchanged\nthird',
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:'
    },
    notStrict: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'Expected "actual" to be strictly unequal to: 5',
      generatedMessage: true,
      operator: 'notStrictEqual',
      actual: 5,
      expected: 5,
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: Expected "actual" to be strictly unequal to: 5'
    },
    loose: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: '1 == 2',
      generatedMessage: true,
      operator: '==',
      actual: 1,
      expected: 2,
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: 1 == 2'
    },
    custom: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'custom message\n\n1 !== 2\n',
      generatedMessage: false,
      operator: 'strictEqual',
      actual: 1,
      expected: 2,
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: custom message'
    },
    ownError: true,
    constructed: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'Expected values to be strictly equal:\n\n1 !== 2\n',
      generatedMessage: true,
      operator: 'strictEqual',
      actual: 1,
      expected: 2,
      stackStartsWithName: true
    },
    ok: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'zero is not truthy',
      generatedMessage: false,
      operator: '==',
      actual: 0,
      expected: true,
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: zero is not truthy'
    },
    fail: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'Failed',
      generatedMessage: true,
      operator: 'fail',
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: Failed'
    },
    failWith: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'stopped on purpose',
      generatedMessage: false,
      operator: 'fail',
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: stopped on purpose'
    }
  })
  expect(assertion.throws, assertDetail).toEqual({
    passes: [true, true, true, true, true, true],
    objectMismatch: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'Expected values to be strictly deep-equal:\n+ actual - expected\n\n  Comparison {\n    message: \'bad value\',\n+   name: \'TypeError\'\n-   name: \'RangeError\'\n  }\n',
      generatedMessage: true,
      operator: 'throws',
      actual: 'TypeError: bad value',
      expected: { name: 'RangeError', message: 'bad value' },
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:'
    },
    regexpMismatch: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'The input did not match the regular expression /^good/. Input:\n\n\'TypeError: bad value\'\n',
      generatedMessage: true,
      operator: 'throws',
      actual: 'TypeError: bad value',
      expected: '/^good/',
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: The input did not match the regular expression /^good/. Input:'
    },
    nothingThrown: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'Missing expected exception.',
      generatedMessage: false,
      operator: 'throws',
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: Missing expected exception.'
    },
    classMismatch: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'The error is expected to be an instance of "RangeError". Received "TypeError"\n\nError message:\n\nbad value',
      generatedMessage: true,
      operator: 'throws',
      actual: 'TypeError: bad value',
      expected: '[Function RangeError]',
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: The error is expected to be an instance of "RangeError". Received "TypeError"'
    },
    functionValidator: [true, true],
    doesNotThrow: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'Got unwanted exception.\nActual message: "bad value"',
      generatedMessage: false,
      operator: 'doesNotThrow',
      actual: 'TypeError: bad value',
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: Got unwanted exception.'
    },
    rejectsPasses: [true, true, true],
    rejectsNothing: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'Missing expected rejection.',
      generatedMessage: false,
      operator: 'rejects',
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: Missing expected rejection.'
    },
    rejectsNotPromise: {
      name: 'TypeError',
      code: 'ERR_INVALID_RETURN_VALUE',
      message: 'Expected instance of Promise to be returned from the "promiseFn" function but got type number (5).'
    },
    doesNotRejectFails: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'Got unwanted rejection.\nActual message: "it did"',
      generatedMessage: false,
      operator: 'doesNotReject',
      actual: 'Error: it did',
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: Got unwanted rejection.'
    }
  })
  expect(assertion.match, assertDetail).toEqual({
    passes: [true, true],
    noMatch: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'The input did not match the regular expression /pass/. Input:\n\n\'I will fail\'\n',
      generatedMessage: true,
      operator: 'match',
      actual: 'I will fail',
      expected: '/pass/',
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: The input did not match the regular expression /pass/. Input:'
    },
    matchedButMustNot: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'The input was expected to not match the regular expression /fail/. Input:\n\n\'I will fail\'\n',
      generatedMessage: true,
      operator: 'doesNotMatch',
      actual: 'I will fail',
      expected: '/fail/',
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: The input was expected to not match the regular expression /fail/. Input:'
    },
    notText: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'The "string" argument must be of type string. Received type number (123)',
      generatedMessage: true,
      operator: 'match',
      actual: 123,
      expected: '/x/',
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: The "string" argument must be of type string. Received type number (123)'
    },
    notRegExp: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "regexp" argument must be an instance of RegExp. Received type string (\'x\')' }
  })
  expect(assertion.ifError, assertDetail).toEqual({
    passes: [true, true],
    error: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'ifError got unwanted exception: boom',
      generatedMessage: false,
      operator: 'ifError',
      actual: 'Error: boom',
      expected: null,
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: ifError got unwanted exception: boom'
    },
    text: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'ifError got unwanted exception: \'went wrong\'',
      generatedMessage: false,
      operator: 'ifError',
      actual: 'went wrong',
      expected: null,
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: ifError got unwanted exception: \'went wrong\''
    },
    zero: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'ifError got unwanted exception: 0',
      generatedMessage: false,
      operator: 'ifError',
      actual: 0,
      expected: null,
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: ifError got unwanted exception: 0'
    },
    ownStackKept: true
  })
  expect(assertion.callTracker, assertDetail).toEqual({
    verified: true,
    returned: 2,
    reportEmpty: 0,
    tooFew: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'Expected the seldom function to be executed 2 time(s) but was executed 1 time(s).',
      generatedMessage: false,
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: Expected the seldom function to be executed 2 time(s) but was executed 1 time(s).'
    },
    tooMany: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'Expected the once function to be executed 1 time(s) but was executed 2 time(s).',
      generatedMessage: false,
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: Expected the once function to be executed 1 time(s) but was executed 2 time(s).'
    },
    report: [{ message: 'Expected the seldom function to be executed 2 time(s) but was executed 1 time(s).', actual: 1, expected: 2, operator: 'seldom' }],
    calls: [{ arguments: [1, 2] }, { arguments: [3, 4] }],
    afterReset: 0,
    notTracked: {
      name: 'TypeError',
      code: 'ERR_INVALID_ARG_VALUE',
      message: 'The argument \'tracked\' is not a tracked function. Received [Function (anonymous)]'
    }
  })
  expect(assertion.assertClass, assertDetail).toEqual({
    isFunction: true,
    strictDefault: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'Expected values to be strictly equal:\n\n1 !== \'1\'\n',
      generatedMessage: true,
      operator: 'strictEqual',
      actual: 1,
      expected: '1',
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:'
    },
    loose: [true, true],
    looseStrictMethod: {
      name: 'AssertionError',
      code: 'ERR_ASSERTION',
      message: 'Expected values to be strictly equal:\n\n1 !== \'1\'\n',
      generatedMessage: true,
      operator: 'strictEqual',
      actual: 1,
      expected: '1',
      isAssertionError: true,
      isError: true,
      firstStackLine: 'AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:'
    },
    badDiff: {
      name: 'TypeError',
      code: 'ERR_INVALID_ARG_VALUE',
      message: 'The property \'options.diff\' must be one of: \'simple\', \'full\'. Received \'bad\''
    },
    instanceOfError: true
  })
})

it('[app:node-timers-promises-scheduler-and-console-class] timers/promises setTimeout resolves with its value and rejects with Node\'s AbortError for a signal that aborted before or while it waits, setInterval is an async iterator that a break or an abort ends, scheduler.wait and scheduler.yield resolve in Node\'s order, console.Console writes Node\'s text for each method to the streams it is given, and console.timeStamp, profile, context and createTask answer as Node\'s do', () => {
  expect(timers.error, timersDetail).toBeUndefined()
  expect(timers.timeouts, timersDetail).toEqual({
    value: 'value',
    noValue: 'undefined',
    immediate: 'now',
    alreadyAborted: { name: 'AbortError', code: 'ABORT_ERR', message: 'The operation was aborted' },
    abortedWhileWaiting: { name: 'AbortError', code: 'ABORT_ERR', message: 'The operation was aborted' },
    causeIsReason: true,
    causeIsTheReasonGiven: true,
    badSignal: {
      name: 'TypeError',
      code: 'ERR_INVALID_ARG_TYPE',
      message: 'The "options.signal" property must be an instance of AbortSignal. Received an instance of Object'
    },
    badDelay: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "delay" argument must be of type number. Received type string (\'x\')' },
    badOptions: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "options" argument must be of type object. Received type string (\'x\')' },
    immediateAborted: { name: 'AbortError', code: 'ABORT_ERR', message: 'The operation was aborted' }
  })
  expect(timers.intervals, timersDetail).toEqual({
    ticks: ['tick', 'tick', 'tick'],
    noValue: ['undefined', 'undefined'],
    afterBreak: 3,
    aborted: { ticks: ['again'], error: { name: 'AbortError', code: 'ABORT_ERR', message: 'The operation was aborted' } },
    alreadyAborted: { name: 'AbortError', code: 'ABORT_ERR', message: 'The operation was aborted' }
  })
  // `scheduler.yield` lets an immediate that was queued first run before it resolves.
  expect(timers.scheduler, timersDetail).toEqual({
    isScheduler: true,
    waited: 'undefined',
    yielded: 'undefined',
    order: ['immediate', 'after yield'],
    abortedWait: { name: 'AbortError', code: 'ABORT_ERR', message: 'The operation was aborted' },
    badWait: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "delay" argument must be of type number. Received type string (\'x\')' },
    promisesAreTheModule: true
  })
  expect(timers.console, timersDetail).toEqual({
    isConsole: true,
    globalHasConsole: true,
    stdout: 'plain text 42 {"a":1}\ninfo\ndebug\nGroup\n  inside\n    deeper\noutside\ndefault: 1\ndefault: 2\nnamed: 1\ndefault: 1\n{ a: [Object] }\n\u250c\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u252c\u2500\u2500\u2500\u252c\u2500\u2500\u2500\u2500\u2500\u2510\n\u2502 (index) \u2502 a \u2502 b   \u2502\n\u251c\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u253c\u2500\u2500\u2500\u253c\u2500\u2500\u2500\u2500\u2500\u2524\n\u2502 0       \u2502 1 \u2502 \'x\' \u2502\n\u2502 1       \u2502 2 \u2502     \u2502\n\u2514\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2534\u2500\u2500\u2500\u2534\u2500\u2500\u2500\u2500\u2500\u2518\n\u250c\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u252c\u2500\u2500\u2500\u252c\u2500\u2500\u2500\u2510\n\u2502 (index) \u2502 0 \u2502 1 \u2502\n\u251c\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u253c\u2500\u2500\u2500\u253c\u2500\u2500\u2500\u2524\n\u2502 0       \u2502 1 \u2502 2 \u2502\n\u2502 1       \u2502 3 \u2502 4 \u2502\n\u2514\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2534\u2500\u2500\u2500\u2534\u2500\u2500\u2500\u2518\n',
    stderr: 'warn\nerror text\nAssertion failed: written with a format\n',
    time: { end: true, log: true },
    withoutNew: 'no new\n',
    singleStream: 'one stream\n',
    noStream: { name: 'TypeError', code: 'ERR_CONSOLE_WRITABLE_STREAM', message: 'Console expects a writable stream instance for stdout' }
  })
  // The page console's `context` has Node's 22 members in Node's order (spelled in lower case here, as Chromium spells `dirxml`).
  expect(timers.pageConsole, timersDetail).toEqual({
    answers: ['undefined', 'undefined', 'undefined'],
    contextMembers: [
      'dir',
      'dirxml',
      'table',
      'groupend',
      'clear',
      'count',
      'countreset',
      'profile',
      'profileend',
      'debug',
      'error',
      'info',
      'log',
      'warn',
      'trace',
      'group',
      'groupcollapsed',
      'assert',
      'time',
      'timelog',
      'timeend',
      'timestamp'
    ],
    contextLogIsFunction: true,
    task: {
      run: 'ran',
      noCallback: { name: 'Error', message: 'First argument must be a function.' },
      noName: { name: 'Error', message: 'First argument must be a non-empty string.' },
      hasRun: true
    }
  })
})

it('[app:node-process-hrtime-warnings-usage-ids-and-tty] process.hrtime and hrtime.bigint count up, emitWarning reaches a warning listener in each of its forms, stdout.write calls its callback once, cpuUsage, resourceUsage and memoryUsage have Node\'s keys, the ids are those of a user who is not root and the setters refuse any other, getBuiltinModule finds a module the bundle holds, exitCode is validated, and tty.WriteStream and ReadStream throw Node\'s error for a descriptor that is no terminal', () => {
  expect(proc.error, processDetail).toBeUndefined()
  expect(proc.hrtime, processDetail).toEqual({
    bigintType: 'bigint',
    pair: { isArray: true, length: 2, integers: true, nanosecondsInRange: true },
    ordered: true,
    monotonic: true,
    difference: { length: 2, secondsNotNegative: true, nanosecondsInRange: true, integers: true },
    wrongLength: { name: 'RangeError', code: 'ERR_OUT_OF_RANGE', message: 'The value of "time" is out of range. It must be 2. Received 1' },
    notAnArray: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "time" argument must be an instance of Array. Received type number (5)' }
  })
  // A warning is an `Error` named for its type, with the `code` and `detail` it was given.
  expect(proc.warnings, processDetail).toEqual({
    heard: [
      { name: 'CustomWarning', message: 'careful', code: 'XX001', detail: 'more detail', isError: true },
      { name: 'Warning', message: 'plain text', isError: true },
      { name: 'PositionalWarning', message: 'with positional arguments', code: 'XX002', isError: true },
      { name: 'DeprecationWarning', message: 'retired', code: 'DEP9999', isError: true },
      { name: 'Error', message: 'an error as the warning', isError: true },
      { name: 'Warning', message: 'again', code: 'XX001', isError: true }
    ],
    notAWarning: {
      name: 'TypeError',
      code: 'ERR_INVALID_ARG_TYPE',
      message: 'The "warning" argument must be of type string or an instance of Error. Received type number (5)'
    },
    badType: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "type" argument must be of type string. Received type number (5)' }
  })
  const stdio = proc.stdio as { badChunk: { name: string, code?: string } } & Record<string, unknown>
  const { badChunk, ...written } = stdio
  expect(written, processDetail).toEqual({
    stdout: { callbackCalls: 1, callbackFailed: false, returned: true, fd: 1, isTTY: 'undefined', writable: true },
    stderr: { callbackCalls: 1, callbackFailed: false, returned: true, fd: 2 },
    buffer: { callbackCalls: 1, returned: true },
    hasWriteStreamMethods: true
  })
  // The wording of the message is the stream module's; the class and code are Node's.
  expect(kindOf(badChunk), processDetail).toBe('TypeError ERR_INVALID_ARG_TYPE')
  expect(proc.usage, processDetail).toEqual({
    cpu: { keys: ['system', 'user'], allNumbers: true, notNegative: true },
    difference: { keys: ['system', 'user'], notNegative: true },
    thread: { keys: ['system', 'user'], notNegative: true },
    resource: {
      keys: [
        'fsRead',
        'fsWrite',
        'involuntaryContextSwitches',
        'ipcReceived',
        'ipcSent',
        'majorPageFault',
        'maxRSS',
        'minorPageFault',
        'sharedMemorySize',
        'signalsCount',
        'swappedOut',
        'systemCPUTime',
        'unsharedDataSize',
        'unsharedStackSize',
        'userCPUTime',
        'voluntaryContextSwitches'
      ],
      allNotNegative: true
    },
    memory: { keys: ['arrayBuffers', 'external', 'heapTotal', 'heapUsed', 'rss'], allNotNegative: true, rssIsFunction: true, rssIsNumber: true },
    availableMemory: 'number',
    constrainedMemory: 'number',
    refused: {
      notAnObject: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "prevValue" argument must be of type object. Received type string (\'x\')' },
      negative: { name: 'RangeError', code: 'ERR_INVALID_ARG_VALUE', message: 'The property \'prevValue.user\' is invalid. Received -1' },
      missingKey: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "prevValue.system" property must be of type number. Received undefined' }
    }
  })
  // Orivon's: the page is the user 1000 in the group 1000, whatever the system; Node answers the host's ids. The refusals are Node's for a user who is not root.
  expect(proc.ids, processDetail).toEqual({
    getters: { uid: 1000, euid: 1000, gid: 1000, egid: 1000, groups: [1000] },
    sameIdChangesNothing: ['undefined', 'undefined', 'undefined', 'undefined'],
    refused: {
      setuidOther: { name: 'Error', code: 'EPERM', message: 'EPERM, Operation not permitted' },
      setgidOther: { name: 'Error', code: 'EPERM', message: 'EPERM, Operation not permitted' },
      seteuidOther: { name: 'Error', code: 'EPERM', message: 'EPERM, Operation not permitted' },
      setegidOther: { name: 'Error', code: 'EPERM', message: 'EPERM, Operation not permitted' },
      setgroups: { name: 'Error', code: 'EPERM', message: 'EPERM, Operation not permitted' },
      unknownName: { name: 'Error', code: 'ERR_UNKNOWN_CREDENTIAL', message: 'User identifier does not exist: no-such-user-orivon-e2e' },
      notAnId: {
        name: 'TypeError',
        code: 'ERR_INVALID_ARG_TYPE',
        message: 'The "id" argument must be one of type number or string. Received an instance of Object'
      },
      negative: { name: 'RangeError', code: 'ERR_OUT_OF_RANGE', message: 'The value of "id" is out of range. It must be >= 0 && <= 4294967295. Received -1' },
      fraction: { name: 'RangeError', code: 'ERR_OUT_OF_RANGE', message: 'The value of "id" is out of range. It must be an integer. Received 1.5' }
    }
  })
  expect(proc.builtin, processDetail).toEqual({
    path: true,
    pathWithoutPrefix: true,
    util: true,
    missing: 'undefined',
    noPrefixNeeded: 'undefined',
    notAString: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "id" argument must be of type string. Received type number (5)' },
    modulesListPath: true
  })
  expect(proc.exitCode, processDetail).toEqual({
    initial: 'undefined',
    integer: 3,
    afterClear: 'undefined',
    refusedText: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "code" argument must be of type number. Received type string (\'x\')' },
    refusedFraction: { name: 'RangeError', code: 'ERR_OUT_OF_RANGE', message: 'The value of "code" is out of range. It must be an integer. Received 3.5' },
    stringOfDigits: '4'
  })
  expect(proc.tty, processDetail).toEqual({
    isatty: [false, false, false, false, false],
    writeStream: {
      integer: { name: 'SystemError', code: 'ERR_TTY_INIT_FAILED', message: 'TTY initialization failed: uv_tty_init returned EINVAL (invalid argument)' },
      withoutNew: { name: 'SystemError', code: 'ERR_TTY_INIT_FAILED', message: 'TTY initialization failed: uv_tty_init returned EINVAL (invalid argument)' },
      notInteger: { name: 'RangeError', code: 'ERR_INVALID_FD', message: '"fd" must be a positive integer: x' },
      negative: { name: 'RangeError', code: 'ERR_INVALID_FD', message: '"fd" must be a positive integer: -1' }
    },
    readStream: {
      integer: { name: 'SystemError', code: 'ERR_TTY_INIT_FAILED', message: 'TTY initialization failed: uv_tty_init returned EINVAL (invalid argument)' },
      withoutNew: { name: 'SystemError', code: 'ERR_TTY_INIT_FAILED', message: 'TTY initialization failed: uv_tty_init returned EINVAL (invalid argument)' },
      notInteger: { name: 'RangeError', code: 'ERR_INVALID_FD', message: '"fd" must be a positive integer: x' },
      negative: { name: 'RangeError', code: 'ERR_INVALID_FD', message: '"fd" must be a positive integer: -1' }
    },
    writeMembers: ['_refreshSize', 'clearLine', 'clearScreenDown', 'cursorTo', 'getColorDepth', 'getWindowSize', 'hasColors', 'isTTY', 'moveCursor'],
    readMembers: ['setRawMode']
  })
})
