// What a Node library counts on from a timer handle in a bundled app page: `setTimeout` and `setInterval` return a `Timeout`
// and `setImmediate` an `Immediate`, so `timer.unref()` does not throw, `ref()` and `hasRef()` follow it, an unref'd timer still
// runs (a page has no event loop to leave idle), `refresh()` restarts the wait of a timeout, also one that already ran, and
// `+handle` is a number that stays the same and that `clearTimeout` takes in place of the handle. One launch runs every case.
//
// Run with `npm run test:e2e`, or directly:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-timer-handles.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { evaluateRetrying, HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { TimerHandleResults } from './timer-handles-entry.js'
import type { Manifest } from '../../src/contracts/index.js'

const ORIGIN = 'https://timer-handles-e2e.orivon.test'
const MANIFEST: Manifest = {
  orivonApiVersion: 0,
  id: 'app.orivon.timer-handles-e2e',
  name: 'timer handles e2e fixture',
  version: '1.0.0',
  entry: 'index.html',
  assets: ['app.js'],
  capabilities: {}
}
/** A browser timer may run a millisecond or so before its delay is up. */
const EARLY_MS = 15

let app: ElectronApplication | undefined
let results: TimerHandleResults
let detail = ''

beforeAll(async () => {
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  const html = '<!doctype html><html><head><title>timer handles fixture</title><script src="/app.js"></script></head><body><h1>timer handles fixture</h1></body></html>'
  const served = await serveApp(app, ORIGIN, MANIFEST, null, {
    '/index.html': new TextEncoder().encode(html),
    '/app.js': await bundleForApp(fileURLToPath(new URL('./timer-handles-entry.ts', import.meta.url)))
  })
  expect(served, 'the fixture is registered for serving').toEqual({ granted: true, registered: true })
  const view = await navigateToFixture(app, `${ORIGIN}/`, 'timer handles fixture')
  await waitForPageGlobal(view, 'timerHandlesE2e')
  results = await evaluateRetrying(view, async () => await (globalThis as unknown as { timerHandlesE2e: { run: () => Promise<TimerHandleResults> } }).timerHandlesE2e.run(), 60_000)
  detail = JSON.stringify(results)
}, 240_000)

afterAll(async () => {
  if (app !== undefined) await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const ofKinds = <T>(answer: T): Record<'timeout' | 'interval' | 'immediate', T> => ({ timeout: answer, interval: answer, immediate: answer })

it('[app:node-timer-handle-unref-ref-refresh] setTimeout and setInterval return a Timeout and setImmediate an Immediate: unref, ref and hasRef follow each other, an unref\'d timer still runs, and refresh restarts a timeout, one that already ran included', () => {
  expect(results.error, detail).toBeUndefined()
  const timeout = { type: 'object', name: 'Timeout', methods: ['ref', 'unref', 'hasRef', 'refresh'] }
  expect(results.shapes).toEqual({ timeout, interval: timeout, immediate: { type: 'object', name: 'Immediate', methods: ['ref', 'unref', 'hasRef'] } })
  expect(results.refs).toEqual(ofKinds({ initial: true, unrefReturnsHandle: true, afterUnref: false, refReturnsHandle: true, afterRef: true }))
  expect(results.unrefedFires).toEqual(ofKinds(true))
  expect(results.refreshAfterFire).toEqual({ returnsHandle: true, fires: 2 })
  const wait = results.refreshRestartsWait
  expect(wait).toHaveProperty('ranAtMs')
  const { delayMs, refreshedAtMs, ranAtMs } = wait as { delayMs: number, refreshedAtMs: number, ranAtMs: number }
  // Without the restart it would have run at `delayMs`, half a delay before it is due after the refresh.
  expect(ranAtMs - refreshedAtMs, detail).toBeGreaterThanOrEqual(delayMs - EARLY_MS)
})

it('[app:node-timer-handle-number-and-clear] +handle of a timer object is a number that refresh leaves alone, and clearTimeout, clearInterval and clearImmediate stop a timer given its handle or that number', () => {
  expect(results.error, detail).toBeUndefined()
  expect(results.numbers).toEqual({ handleType: 'object', integer: true, positive: true, stableAcrossRefresh: true, distinct: true })
  expect(results.clears).toEqual({ ran: ['left alone'] })
  expect(results.clearsAfterRefresh).toEqual({ ran: ['left alone'] })
})
