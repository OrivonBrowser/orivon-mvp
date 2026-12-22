// What a Node program counts on from `async_hooks` and `perf_hooks` in a bundled app page. `async_hooks`: `createHook` and the
// `init`, `before`, `after` and `destroy` it hears for an `AsyncResource` and for a `setTimeout`, `AsyncResource#bind`, an
// `AsyncLocalStorage` store that follows `run` into a timer, an interval, an immediate, a tick and a microtask, and
// `asyncWrapProviders`. `perf_hooks`: `createHistogram` over a fixed corpus, `monitorEventLoopDelay` and `constants`. One launch
// runs every case, each module at an origin of its own and in its own bundle, and the expected values are the answers Node 24
// gives to the same code. A store across an `await` or a `.then` is held to what the installed shim's support table says of it.
//
// Run with `npm run test:e2e`, or directly:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-node-hooks.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { evaluateRetrying, HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { AsyncHooksResults } from './async-hooks-entry.js'
import type { PerfHooksResults } from './perf-hooks-entry.js'
import type { Manifest } from '../../src/contracts/index.js'

let app: ElectronApplication | undefined
let asyncHooks: AsyncHooksResults
let perfHooks: PerfHooksResults
let asyncDetail = ''
let perfDetail = ''

/** The bundled `script` served as a fixture app of its own at `name`, and the page showing it once its `global` is set. */
async function openFixture (name: string, global: string, script: string): Promise<Awaited<ReturnType<typeof navigateToFixture>>> {
  const origin = `https://node-${name}-e2e.orivon.test`
  const title = `node ${name} fixture`
  const manifest: Manifest = {
    orivonApiVersion: 0,
    id: `app.orivon.node-${name}-e2e`,
    name: `node ${name} e2e fixture`,
    version: '1.0.0',
    entry: 'index.html',
    assets: ['page.js'],
    capabilities: {}
  }
  const html = `<!doctype html><html><head><title>${title}</title><script src="/page.js"></script></head><body><h1>${title}</h1></body></html>`
  const files = { '/index.html': new TextEncoder().encode(html), '/page.js': await bundleForApp(fileURLToPath(new URL(script, import.meta.url))) }
  const served = await serveApp(app as ElectronApplication, origin, manifest, null, files)
  expect(served, `the ${name} fixture is registered for serving`).toEqual({ granted: true, registered: true })
  const view = await navigateToFixture(app as ElectronApplication, `${origin}/`, title)
  await waitForPageGlobal(view, global)
  return view
}

beforeAll(async () => {
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  type Global = Record<string, { run: () => Promise<unknown> }>
  let view = await openFixture('async-hooks', 'asyncHooksE2e', './async-hooks-entry.ts')
  asyncHooks = await evaluateRetrying(view, async () => await (globalThis as unknown as Global).asyncHooksE2e?.run(), 120_000) as AsyncHooksResults
  view = await openFixture('perf-hooks', 'perfHooksE2e', './perf-hooks-entry.ts')
  perfHooks = await evaluateRetrying(view, async () => await (globalThis as unknown as Global).perfHooksE2e?.run(), 120_000) as PerfHooksResults
  asyncDetail = JSON.stringify(asyncHooks)
  perfDetail = JSON.stringify(perfHooks)
}, 300_000)

// Closing takes longer than the default hook time on a loaded runner.
afterAll(async () => {
  if (app !== undefined) await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

/** Whether the installed shim carries a store across an `await` and a `.then`: its support table says so of `AsyncLocalStorage`. */
function carriesStore (): boolean {
  const path = createRequire(import.meta.url).resolve('@orivon/shim/support.json')
  const table = JSON.parse(readFileSync(path, 'utf8')) as { modules: Array<{ runtime: string, name: string, rows: Array<{ note: string, members: string[] }> }> }
  const row = table.modules.find((entry) => entry.runtime === 'node' && entry.name === 'async_hooks')?.rows.find((entry) => entry.members.includes('AsyncLocalStorage'))
  if (row === undefined) throw new Error('the shim\'s support table has no row for AsyncLocalStorage')
  return row.note.includes('every `await`')
}

/** Node 24.11.1's `asyncWrapProviders`, in the order it lists them: 69 names, each valued with its index. */
const PROVIDERS = [
  'NONE', 'DIRHANDLE', 'DNSCHANNEL', 'ELDHISTOGRAM', 'FILEHANDLE', 'FILEHANDLECLOSEREQ', 'BLOBREADER', 'FSEVENTWRAP', 'FSREQCALLBACK', 'FSREQPROMISE',
  'GETADDRINFOREQWRAP', 'GETNAMEINFOREQWRAP', 'HEAPSNAPSHOT', 'HTTP2SESSION', 'HTTP2STREAM', 'HTTP2PING', 'HTTP2SETTINGS', 'HTTPINCOMINGMESSAGE',
  'HTTPCLIENTREQUEST', 'LOCKS', 'JSSTREAM', 'JSUDPWRAP', 'MESSAGEPORT', 'PIPECONNECTWRAP', 'PIPESERVERWRAP', 'PIPEWRAP', 'PROCESSWRAP', 'PROMISE',
  'QUERYWRAP', 'QUIC_ENDPOINT', 'QUIC_LOGSTREAM', 'QUIC_PACKET', 'QUIC_SESSION', 'QUIC_STREAM', 'QUIC_UDP', 'SHUTDOWNWRAP', 'SIGNALWRAP', 'STATWATCHER',
  'STREAMPIPE', 'TCPCONNECTWRAP', 'TCPSERVERWRAP', 'TCPWRAP', 'TTYWRAP', 'UDPSENDWRAP', 'UDPWRAP', 'SIGINTWATCHDOG', 'WORKER', 'WORKERCPUPROFILE',
  'WORKERCPUUSAGE', 'WORKERHEAPPROFILE', 'WORKERHEAPSNAPSHOT', 'WORKERHEAPSTATISTICS', 'WRITEWRAP', 'ZLIB', 'CHECKPRIMEREQUEST', 'PBKDF2REQUEST',
  'KEYPAIRGENREQUEST', 'KEYGENREQUEST', 'KEYEXPORTREQUEST', 'ARGON2REQUEST', 'CIPHERREQUEST', 'DERIVEBITSREQUEST', 'HASHREQUEST', 'RANDOMBYTESREQUEST',
  'RANDOMPRIMEREQUEST', 'SCRYPTREQUEST', 'SIGNREQUEST', 'TLSWRAP', 'VERIFYREQUEST'
]

it('[app:node-async-hooks-create-hook-resources-timers-and-storage] async_hooks.createHook hears init with the type the resource was given, before, after and destroy, in that order and for that resource alone, for an AsyncResource run in its scope (where executionAsyncId is the resource\'s and triggerAsyncId its creator\'s) and for a setTimeout (init with the type Timeout, before, the callback, after, destroy, the ids in the callback the timer\'s), hears nothing once disabled and the next resource again once a hook is enabled, and refuses a callback that is no function with ERR_ASYNC_CALLBACK; AsyncResource#bind and AsyncResource.bind run a function in the resource\'s scope with the this it was given; an AsyncLocalStorage store follows run into the callbacks of setTimeout, setInterval, setImmediate, process.nextTick and queueMicrotask, into a nested run and out of it, hides in exit, is held apart from another storage\'s, and comes with a function from AsyncLocalStorage.bind, and is read after an await and in a .then where the shim carries it there, and lost where it does not; and asyncWrapProviders lists Node 24.11.1\'s 69 provider names in a frozen object with no prototype', () => {
  expect(asyncHooks.error, asyncDetail).toBeUndefined()
  expect(asyncHooks.resource, asyncDetail).toEqual({
    heard: { events: ['init', 'before', 'inside', 'after', 'destroy'], type: 'orivon-e2e-resource', sameIdInEveryEvent: true, triggerIsCreator: true },
    insideScope: { executionIsResource: true, triggerIsCreator: true },
    afterDisable: [],
    enableAgain: ['init', 'before', 'after', 'destroy'],
    methods: { asyncIdIsNumber: true, triggerIsNumber: true, runReturns: 'argument returned', thisInScope: 'the value' },
    refused: {
      badInit: { name: 'TypeError', code: 'ERR_ASYNC_CALLBACK', message: 'hook.init must be a function' },
      badType: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "type" argument must be of type string. Received type number (5)' }
    }
  })
  expect(asyncHooks.timer, asyncDetail).toEqual({
    heard: { events: ['init', 'before', 'callback', 'after', 'destroy'], type: 'Timeout', sameIdInEveryEvent: true, triggerIsCreator: true },
    idsInCallback: { executionIsTimer: true, triggerIsCreator: true },
    twoTimers: { distinctIds: true, eachHeardOnce: true }
  })
  expect(asyncHooks.bind, asyncDetail).toEqual({ boundRunsInScope: true, valueBack: 5, thisIsGiven: true, staticBound: true, nameKept: 'bound runInAsyncScope', lengthKept: 2 })
  // As in Node, a store is read after an `await` and in a `.then`; a shim that carries none across a promise reads `'undefined'` in both.
  const carried = carriesStore()
  expect(asyncHooks.storage, asyncDetail).toEqual({
    outside: 'undefined',
    insideRun: 'kept',
    runReturns: 'the callback returned',
    timeout: 'kept',
    immediate: 'kept',
    microtask: 'kept',
    tick: 'kept',
    interval: 'kept',
    nested: { inner: 'inner', afterInner: 'outer' },
    exit: { inside: 'undefined', after: 'hidden' },
    twoStorages: { first: 'one', second: 'two' },
    boundFunction: { called: 'captured', outside: 'undefined' },
    afterAwait: carried ? 'awaited' : 'undefined',
    inThen: carried ? 'thenned' : 'undefined',
    disabled: 'after disable'
  })
  expect(asyncHooks.providers, asyncDetail).toEqual({ count: 69, names: PROVIDERS, frozen: true, nullPrototype: true, first: 0, valuesAreIndices: true })
})

it('[app:node-perf-hooks-histogram-event-loop-delay-and-constants] perf_hooks.createHistogram records a corpus of 25 values spread over five magnitudes and answers Node\'s count, min, max, exceeds, mean, standard deviation, bigint twins, percentiles and percentiles map to the digit, with its own lowest, highest and figures too, adds another histogram\'s counts, and reset puts it back to nothing (a minimum of 2^63 and a standard deviation of NaN), and refuses a value of 0, a text, a percentile of 101, a lowest of 0, a highest below twice the lowest and an add of a plain object with Node\'s ERR_OUT_OF_RANGE and ERR_INVALID_ARG_TYPE; monitorEventLoopDelay enable and disable answer true when the state changes and false when it does not, its histogram has a count above 0 and numbers for min, max, mean, standard deviation and percentile while it runs, stops counting when it is disabled and is empty after reset, and refuses a resolution of 0 and of text; and constants is Node\'s table of the eleven NODE_PERFORMANCE_GC values, which an assignment does not change', () => {
  expect(perfHooks.error, perfDetail).toBeUndefined()
  expect(perfHooks.histogram, perfDetail).toEqual({
    shape: { count: 25, min: 1, max: 121407, exceeds: 0, mean: 12713.12, stddev: 28144.638492359427, minBigInt: '1', maxBigInt: '121407', countBigInt: '25' },
    percentiles: { 1: 1, 25: 13, 50: 377, 75: 6767, 90: 46399, 99: 121407, 99.9: 121407, 100: 121407 },
    percentileBigInt: '0',
    map: [[0, 1], [50, 377], [75, 10944], [87.5, 46368], [93.75, 121344], [96.875, 499968]],
    custom: { count: 24, min: 1, max: 75263, mean: 8187.041666666667, stddev: 17681.976806622344, exceeds: 1, p50: 233, p99: 75263 },
    added: { count: 27, max: 500223, min: 1 },
    reset: { count: 0, min: 2 ** 63, max: 0, stddev: 'NaN' },
    refused: {
      zero: { name: 'RangeError', code: 'ERR_OUT_OF_RANGE', message: 'The value of "val" is out of range. It must be >= 1 && <= 9007199254740991. Received 0' },
      text: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "val" argument must be of type number. Received type string (\'1\')' },
      percentile: { name: 'RangeError', code: 'ERR_OUT_OF_RANGE', message: 'The value of "percentile" is out of range. It must be > 0 && <= 100. Received 101' },
      badOption: { name: 'RangeError', code: 'ERR_OUT_OF_RANGE', message: 'The value of "options.lowest" is out of range. It must be >= 1 && <= 9007199254740991. Received 0' },
      badHighest: { name: 'RangeError', code: 'ERR_OUT_OF_RANGE', message: 'The value of "options.highest" is out of range. It must be >= 20 && <= 9007199254740991. Received 15' },
      badAdd: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "other" argument must be an instance of RecordableHistogram. Received an instance of Object' }
    }
  })
  expect(perfHooks.loopDelay, perfDetail).toEqual({
    enable: [true, false],
    filled: true,
    valuesAreNumbers: true,
    stoppedAfterDisable: true,
    disable: [true, false],
    resetCount: 0,
    refused: {
      zero: { name: 'RangeError', code: 'ERR_OUT_OF_RANGE', message: 'The value of "options.resolution" is out of range. It must be >= 1 && <= 9007199254740991. Received 0' },
      text: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "options.resolution" property must be of type number. Received type string (\'fast\')' }
    }
  })
  expect(perfHooks.constants, perfDetail).toEqual({
    table: {
      NODE_PERFORMANCE_GC_FLAGS_ALL_AVAILABLE_GARBAGE: 16,
      NODE_PERFORMANCE_GC_FLAGS_ALL_EXTERNAL_MEMORY: 32,
      NODE_PERFORMANCE_GC_FLAGS_CONSTRUCT_RETAINED: 2,
      NODE_PERFORMANCE_GC_FLAGS_FORCED: 4,
      NODE_PERFORMANCE_GC_FLAGS_NO: 0,
      NODE_PERFORMANCE_GC_FLAGS_SCHEDULE_IDLE: 64,
      NODE_PERFORMANCE_GC_FLAGS_SYNCHRONOUS_PHANTOM_PROCESSING: 8,
      NODE_PERFORMANCE_GC_INCREMENTAL: 8,
      NODE_PERFORMANCE_GC_MAJOR: 4,
      NODE_PERFORMANCE_GC_MINOR: 1,
      NODE_PERFORMANCE_GC_WEAKCB: 16
    },
    frozen: false,
    assignmentKept: false
  })
})
