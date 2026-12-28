// `orivon.fetch`, a body the page dropped unread: the browser sends no more than the read window ahead of what the page has taken, so a body larger than the
// window holds its place among `LIMITS.concurrentFetches` until the page reads it, cancels it or drops it and the page's heap collects it. Only a real page
// shows the last of these: the Response lives in the page's world and the callbacks that feed it in another, and how Blink collects across the two is what the
// finalizer in src/preload/surface/main-world-fetch.ts depends on (`--js-flags=--expose-gc` makes `gc()` a page global, as in e2e-routed-body-gc.test.ts).
//   - The control keeps every Response it opened and the page collects its heap over and over: the origin's places stay taken and one read more is `limit`,
//     so the other half of the spec cannot pass because the places were never taken.
//   - The test drops every Response unread, collects until the places are free, and one read more then arrives whole.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/capabilities/e2e-orivon-fetch-body-gc.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { findChrome, findViewShowing } from '../support/smoke-helpers.mjs'
import { runPhase } from '../support/e2e-helpers.js'
import { visit } from '../support/qa-helpers.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { appManifest, grantApp, pageCall, startAppServer } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { BIG_BYTES, installSite, lettersSha256, readAddress } from './orivon-fetch-support.js'

const TEST_TIMEOUT_MS = 600_000
const SETUP_TIMEOUT_MS = 300_000
const PROTOCOL_SITE = 'fetchbodygc.eth'
/** The integration's body of 3 MiB: three times the read window, so a read of it that nobody takes from keeps its place. */
const BODY = 'fixproto://hello/big'
const CONCURRENT_FETCHES = 16
const CONTROL_ROUNDS = 40
/** Below the 30 s a page call may take, so a place that never frees ends the call with `free: false` and a failed check, never a timeout. */
const FREE_WITHIN_MS = 20_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

let rig: Rig
let app: ElectronApplication
let chrome: Page
let caller: AppServer

const callerView = async (): Promise<Page> => (findViewShowing(app, chrome, `${caller.origin}/`) as Page | undefined) ?? await visit(app, chrome, `${caller.origin}/`)
const inPage = async <T>(fn: (...args: never[]) => T | Promise<T>, ...args: readonly unknown[]): Promise<T> => await pageCall(caller, await callerView(), fn, ...args)

beforeAll(async () => {
  const protocol = await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.fetch.body-gc', protocolId: 'fix', protocolName: 'Fetch body protocol', slowMs: 1_000 }))
  rig = await startRig({ protocol }, {})
  app = await launchPhase(rig, {
    names: { [PROTOCOL_SITE]: 'protocol' },
    owners: ownedByPublisher(PROTOCOL_SITE),
    env: { ORIVON_DEV_ORIGINS: '1' },
    args: ['--js-flags=--expose-gc']
  })
  await stubNativeDialogs(app)
  chrome = findChrome(app)
  await installSite(app, `https://${PROTOCOL_SITE}`, 1)
  caller = await startAppServer()
  await grantApp(app, caller.origin, appManifest('fetch-body-gc', { fetch: {} }), [{ capability: 'fetch', patterns: [] }])
}, SETUP_TIMEOUT_MS)

afterAll(async () => {
  expect(await noNativeDialogs(app).catch(() => [])).toEqual([])
  if (app !== undefined) await closeElectron(app)
  await caller?.close()
  await rig?.close()
})

/**
 * `count` reads of `address`, each answered with its head and none read. The Responses are kept on `window.__kept` when `keep`, and let go the moment their head
 * arrived when not. Then waits for the browser to send the window ahead of each. Runs in the page.
 */
async function startReads (address: string, count: number, keep: boolean): Promise<{ heads: number, codes: string[] }> {
  const orivon = (window as unknown as { orivon: { fetch: (input: string) => Promise<Response> } }).orivon
  const kept: Response[] = []
  ;(window as unknown as { __kept: Response[] }).__kept = kept
  let heads = 0
  const codes: string[] = []
  for (let index = 0; index < count; index += 1) {
    try {
      if (keep) kept.push(await orivon.fetch(address))
      else await (async () => { await orivon.fetch(address) })()
      heads += 1
    } catch (error) {
      codes.push((error as { code?: string })?.code ?? 'error')
    }
  }
  await new Promise<void>((resolve) => { setTimeout(resolve, 2_000) })
  return { heads, codes }
}

/** Forces `rounds` full collections of the page's heap, with a pause after each for the finalizers to run. Runs in the page. */
async function collectRounds (rounds: number): Promise<{ ran: boolean }> {
  const collect = (globalThis as unknown as { gc?: () => void }).gc
  if (typeof collect !== 'function') return { ran: false }
  for (let round = 0; round < rounds; round += 1) {
    collect()
    await new Promise<void>((resolve) => { setTimeout(resolve, 100) })
  }
  return { ran: true }
}

/** Cancels every Response `startReads` kept and forgets them, giving their places back. Runs in the page. */
async function releaseKept (): Promise<number> {
  const world = window as unknown as { __kept?: Response[] }
  const kept = world.__kept ?? []
  world.__kept = []
  await Promise.all(kept.map(async (response) => { await response.body?.cancel().catch(() => undefined) }))
  return kept.length
}

/**
 * Collects the page's heap, then opens `count` reads at once and cancels them, until all of them are answered with a head: each of them holds a place, so that
 * is every place of the origin free. A `limit` ends one try and the next collects again. Runs in the page.
 */
async function collectUntilFree (address: string, count: number, withinMs: number): Promise<{ free: boolean, tries: number, limits: number, other: string[] }> {
  const orivon = (window as unknown as { orivon: { fetch: (input: string) => Promise<Response> } }).orivon
  const collect = (globalThis as unknown as { gc?: () => void }).gc
  const deadline = Date.now() + withinMs
  let tries = 0
  let limits = 0
  while (Date.now() < deadline) {
    tries += 1
    if (typeof collect === 'function') collect()
    await new Promise<void>((resolve) => { setTimeout(resolve, 100) })
    const opened: Response[] = []
    const other: string[] = []
    let limited = false
    for (let index = 0; index < count && !limited; index += 1) {
      try {
        opened.push(await orivon.fetch(address))
      } catch (error) {
        const code = (error as { code?: string })?.code ?? 'error'
        if (code === 'limit') limited = true
        else other.push(code)
      }
    }
    await Promise.all(opened.map(async (response) => { await response.body?.cancel().catch(() => undefined) }))
    if (other.length > 0) return { free: false, tries, limits, other }
    if (!limited) return { free: true, tries, limits, other }
    limits += 1
    await new Promise<void>((resolve) => { setTimeout(resolve, 500) })
  }
  return { free: false, tries, limits, other: [] }
}

it('[app:orivon-fetch-a-dropped-unread-body-frees-its-place] reads whose Responses the page still holds keep the origin\'s places however often its heap is collected, and reads it dropped unread give them back once it is: one read more then arrives whole', async () => {
  await runPhase('orivon-fetch-body-gc', async (check) => {
    const control = await inPage(startReads, BODY, CONCURRENT_FETCHES, true)
    check(`the control opened every one of its ${String(CONCURRENT_FETCHES)} reads (${JSON.stringify(control)})`, control.heads === CONCURRENT_FETCHES && control.codes.length === 0)
    const collected = await inPage(collectRounds, CONTROL_ROUNDS)
    check('the page collected its heap, so `gc` is exposed to it', collected.ran)
    const refused = await inPage(readAddress, BODY, null, false)
    check(`while the page holds the Responses a read more is limit, however often the heap was collected (${JSON.stringify(refused)})`, !refused.ok && refused.code === 'limit')
    const released = await inPage(releaseKept)
    check(`cancelling them gives the places back (${String(released)} cancelled)`, released === CONCURRENT_FETCHES)
    const clear = await inPage(collectUntilFree, BODY, CONCURRENT_FETCHES, FREE_WITHIN_MS)
    check(`and every place of the origin is free again (${JSON.stringify(clear)})`, clear.free)

    const dropped = await inPage(startReads, BODY, CONCURRENT_FETCHES, false)
    check(`the test opened ${String(CONCURRENT_FETCHES)} reads and let each Response go unread (${JSON.stringify(dropped)})`, dropped.heads === CONCURRENT_FETCHES && dropped.codes.length === 0)
    const freed = await inPage(collectUntilFree, BODY, CONCURRENT_FETCHES, FREE_WITHIN_MS)
    check(`collecting the page's heap gives every place back, though no dropped read was read or cancelled (${JSON.stringify(freed)})`, freed.free)
    const last = await inPage(readAddress, BODY, null, true)
    check(`and one read more is answered, with no limit, and arrives whole, every byte (${JSON.stringify([last.ok, last.code, last.status, last.bytes, last.bodyError])})`, last.ok && last.status === 200 && last.bytes === BIG_BYTES && last.sha256 === lettersSha256(0, BIG_BYTES))
    expect(await noNativeDialogs(app)).toEqual([])
  })
}, TEST_TIMEOUT_MS)
