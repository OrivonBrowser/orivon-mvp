// What a Node program counts on from `worker_threads` and `vm` in a bundled app page. `worker_threads`: a `Worker` started from
// a file of the app with `workerData`, answering through `parentPort` and ending by itself, by an error, by `process.exit` or
// by `terminate()`; a `MessageChannel` port handed over in a message's `transferList` and in `workerData`; a `BroadcastChannel`
// the page and a thread both open; `markAsUntransferable`; `setEnvironmentData` and `getEnvironmentData`; and `threadId` and
// `isMainThread` on both sides. `vm`: `runInNewContext` with a sandbox, `new vm.Script(...).runInContext`, `createContext`
// with `isContext` before and after, the `timeout` option, and `runInThisContext`. One launch runs every case, each module at
// an origin of its own and in its own bundle, and the expected values are the answers Node 24 gives to the same code, but for
// the ones marked Orivon's.
//
// Run with `npm run test:e2e`, or directly:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-node-workers-vm.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { evaluateRetrying, HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { WorkerThreadsResults } from './worker-threads-entry.js'
import type { VmResults } from './vm-module-entry.js'
import type { Manifest } from '../../src/contracts/index.js'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { shimRoot } from '../../scripts/build/shim-package.js'

// A shim that enforces `vm`'s `timeout` stops the run as Node does; one that only checks the option lets the run end by itself.
const ENFORCES_TIMEOUT = existsSync(join(shimRoot, 'src/shim/polyfills/vm-timeout.ts'))

let app: ElectronApplication | undefined
let workers: WorkerThreadsResults
let vm: VmResults
let workersDetail = ''
let vmDetail = ''

/** The bundled script of an entry file next to this spec, for a page (`iife`) or for a thread's file (`esm`). */
const bundled = async (entry: string, format: 'iife' | 'esm' = 'iife'): Promise<Uint8Array> => await bundleForApp(fileURLToPath(new URL(entry, import.meta.url)), format)

/** `files` served as a fixture app of its own at `name`, and the page showing it once its `global` is set. */
async function openFixture (name: string, global: string, files: Record<string, Uint8Array>): Promise<Awaited<ReturnType<typeof navigateToFixture>>> {
  const origin = `https://node-${name}-e2e.orivon.test`
  const title = `node ${name} fixture`
  const manifest: Manifest = {
    orivonApiVersion: 0,
    id: `app.orivon.node-${name}-e2e`,
    name: `node ${name} e2e fixture`,
    version: '1.0.0',
    entry: 'index.html',
    assets: Object.keys(files).filter((path) => path !== '/index.html').map((path) => path.slice(1)),
    capabilities: {}
  }
  const html = `<!doctype html><html><head><title>${title}</title><script src="/page.js"></script></head><body><h1>${title}</h1></body></html>`
  const served = await serveApp(app as ElectronApplication, origin, manifest, null, { '/index.html': new TextEncoder().encode(html), ...files })
  expect(served, `the ${name} fixture is registered for serving`).toEqual({ granted: true, registered: true })
  const view = await navigateToFixture(app as ElectronApplication, `${origin}/`, title)
  await waitForPageGlobal(view, global)
  return view
}

beforeAll(async () => {
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  type Global = Record<string, { run: () => Promise<unknown> }>
  let view = await openFixture('worker-threads', 'workerThreadsE2e', {
    '/page.js': await bundled('./worker-threads-entry.ts'),
    '/thread.js': await bundled('./worker-threads-thread-entry.ts', 'esm')
  })
  workers = await evaluateRetrying(view, async () => await (globalThis as unknown as Global).workerThreadsE2e?.run(), 120_000) as WorkerThreadsResults
  view = await openFixture('vm', 'vmE2e', { '/page.js': await bundled('./vm-module-entry.ts') })
  vm = await evaluateRetrying(view, async () => await (globalThis as unknown as Global).vmE2e?.run(), 120_000) as VmResults
  workersDetail = JSON.stringify(workers)
  vmDetail = JSON.stringify(vm)
}, 300_000)

// Closing takes longer than the default hook time on a loaded runner.
afterAll(async () => {
  if (app !== undefined) await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

it('[app:node-worker-threads-data-ports-broadcast-environment-and-untransferable] a worker_threads Worker started from a file of the app gets its workerData and answers through parentPort, with isMainThread false and the next threadId on its side and the page reading true and 0, ends by itself with exit code 0, by an error with an error event and exit code 1, by process.exit with its code and by terminate() with 1; a MessageChannel port in a message\'s transferList or in workerData reaches the thread and works both ways, and a buffer transferred over it is gone from the page; a BroadcastChannel opened by the page and the thread carries a message each way; setEnvironmentData reaches the threads started after it and not those before, and a thread\'s own stays in it; and markAsUntransferable makes a port\'s postMessage and a Worker\'s transferList refuse a buffer with DataCloneError', () => {
  expect(workers.error, workersDetail).toBeUndefined()
  expect(workers.page, workersDetail).toEqual({ isMainThread: true, threadId: 0, parentPort: null, workerData: null, environmentUnset: 'undefined', workerIsFunction: true })
  // The thread is the first made: id 1. `workerData` is a structured clone, so a `Map`, a `Date` and a typed array come through as themselves. Environment data nobody set reads as missing.
  expect(workers.serve, workersDetail).toEqual({
    start: {
      kind: 'start',
      isMainThread: false,
      threadId: 1,
      parentPortCanPost: true,
      workerData: {
        mode: 'serve',
        text: 'hello thread',
        numbers: [1, 2, 3],
        when: { date: 86_400_000 },
        table: { map: [['one', 1]] },
        bytes: { bytes: [7, 8, 9], type: 'Uint8Array' },
        nested: { deep: { flag: true } }
      },
      environment: { greeting: { missing: true }, shape: { missing: true }, unset: { missing: true } }
    },
    echo: { kind: 'echo', value: { list: [1, 'two'], when: { date: 1000 }, bytes: { bytes: [4, 5], type: 'Uint8Array' } }, threadId: 1 },
    threadIdOnPage: 1,
    onlineEvents: 1,
    errorEvents: 0,
    terminated: 1,
    exitCode: 1
  })
  // The next three ids are 2, 3 and 4. A thread with no listener ends with 0, and an uncaught error gives an `'error'` event and 1.
  expect(workers.ends, workersDetail).toEqual({
    finish: { threadId: 2, startedAs: 2, exitCode: 0, errorEvents: 0 },
    thrown: { threadId: 3, errors: [{ name: 'Error', message: 'thread failed on purpose' }], exitCode: 1 },
    exited: { threadId: 4, exitCode: 3, errorEvents: 0 }
  })
  expect(workers.ports, workersDetail).toEqual({
    held: { kind: 'port-held', isPort: true },
    hello: { hello: 'from the thread', threadId: 5 },
    echoed: { echoed: { question: 'ping', list: [1, 2] }, threadId: 5 },
    buffer: { lengthBefore: 4, lengthAfter: 0, echoedLength: 4, echoedBytes: [1, 2, 3, 4] }
  })
  expect(workers.dataPort, workersDetail).toEqual({
    hello: { hello: 'from the thread', threadId: 6 },
    echoed: { echoed: 'ping', threadId: 6 },
    start: {
      kind: 'start',
      isMainThread: false,
      threadId: 6,
      parentPortCanPost: true,
      workerData: { mode: 'data-port', label: 'a port in workerData' },
      environment: { greeting: { missing: true }, shape: { missing: true }, unset: { missing: true } }
    }
  })
  expect(workers.broadcast, workersDetail).toEqual({
    name: 'orivon-e2e-node-broadcast',
    listening: { kind: 'listening', name: 'orivon-e2e-node-broadcast' },
    announcement: { announce: 7 },
    answer: { heard: { greeting: 'from the page', numbers: [1, 2] }, threadId: 7 },
    afterClose: 'InvalidStateError',
    uncloneable: 'DataCloneError'
  })
  // Setting a value to `undefined` removes it; a value set after the thread started, and the thread's own, stay on their side.
  expect(workers.environment, workersDetail).toEqual({
    page: { greeting: 'hello from the page', unset: 'undefined', shape: true },
    start: {
      greeting: 'hello from the page',
      shape: { list: [1, 2], when: { date: 5 }, table: { map: [['k', 'v']] } },
      unset: { missing: true }
    },
    thread: {
      kind: 'environment',
      before: { late: { missing: true }, greeting: 'hello from the page', 'thread-only': { missing: true } },
      afterSet: 'set in the thread'
    },
    pageAfter: { late: 'set after the thread started', threadOnly: 'undefined' }
  })
  expect(workers.workerRefuses, workersDetail).toEqual({
    refused: { name: 'DataCloneError', code: 25, message: 'Cannot transfer object of unsupported type.' },
    bufferLength: 16
  })
  expect(workers.untransferable, workersDetail).toEqual({
    marks: { marked: true, plain: false },
    refused: { name: 'DataCloneError', code: 25, message: 'Cannot transfer object of unsupported type.' },
    lengthAfterRefusal: 8,
    cloned: { receivedLength: 8, originalLength: 8 },
    plainTransferred: { lengthBefore: 8, lengthAfter: 0 },
    // Orivon's: `structuredClone` and the page's own `postMessage` never read the mark, so a marked buffer is transferred there (Node refuses it: `threw: true`, `lengthAfter: 8`).
    structuredClone: { threw: false, lengthAfter: 0 }
  })
})

it('[app:node-vm-contexts-scripts-timeout-and-this-context] vm.runInNewContext runs code against a sandbox object whose properties are its globals and into which a var, a name assigned and a property of this are written, a context holds none of the page\'s or Node\'s names, vm.Script runs again and again in a context that keeps its state and declares var and function as properties and let, const and class for later runs, createContext makes the object itself a context that isContext tells, timeout is checked as Node checks it, and runInThisContext runs in the page\'s own globals', () => {
  expect(vm.error, vmDetail).toBeUndefined()
  expect(vm.newContext, vmDetail).toEqual({
    sum: 3,
    assigned: 6,
    sandboxAfter: { a: 1, b: 2, list: [1, 2, 3], made: 6, extra: 'x', viaThis: 1 },
    thisIsGlobal: true,
    undeclared: { name: 'ReferenceError', message: 'missing is not defined' },
    typeofs: ['undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'undefined'],
    intrinsics: [true, 'function', 'object', 'function', 'function', 'symbol', 'function']
  })
  expect(vm.script, vmDetail).toEqual({
    runs: [5, 10, 11],
    inNewContext: 101,
    declared: 2,
    contextAfter: { v: 2, f: 'function', l: 'undefined', k: 'undefined', C: 'undefined', fResult: 4 },
    laterRun: 13,
    inThisContext: 2,
    syntaxError: 'SyntaxError'
  })
  expect(vm.contexts, vmDetail).toEqual({
    before: false,
    after: true,
    sameObject: true,
    plainObject: false,
    emptyContext: true,
    isContextRefused: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "object" argument must be of type object. Received type number (5)' },
    runInContextRefused: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "contextifiedObject" argument must be an vm.Context. Received an instance of Object' },
    createContextRefused: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "object" argument must be of type object. Received type number (5)' }
  })
  expect(vm.timeout, vmDetail).toEqual({
    inTime: 2,
    scriptInTime: 6,
    zero: { name: 'RangeError', code: 'ERR_OUT_OF_RANGE', message: 'The value of "options.timeout" is out of range. It must be >= 1 && <= 4294967295. Received 0' },
    notNumber: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "options.timeout" property must be of type number. Received type string (\'soon\')' },
    overrun: ENFORCES_TIMEOUT
      ? { thrown: { name: 'Error', code: 'ERR_SCRIPT_EXECUTION_TIMEOUT', message: 'Script execution timed out after 20ms' } }
      : { returned: 'finished' },
    reachedEnd: !ENFORCES_TIMEOUT
  })
  expect(vm.thisContext, vmDetail).toEqual({
    seen: 42,
    declared: { madeByVm: 7, alsoMade: 8 },
    thisIsGlobal: true,
    scriptSeen: 'number',
    thrown: { name: 'RangeError', message: 'boom', isPageClass: true },
    syntaxError: 'SyntaxError'
  })
  // Orivon's: a context is the page's own realm behind a scope, so an `Error` or an array it makes is the page's class (Node's are another realm's: both `false`),
  // and a name of the page's global read by name is `undefined` (Node throws `ReferenceError` for `orivon` and for `process`).
  expect(vm.realm, vmDetail).toEqual({
    errorIsPageClass: true,
    arrayIsPageClass: true,
    pageNameRead: { returned: 'undefined' },
    processRead: { returned: 'undefined' }
  })
})
