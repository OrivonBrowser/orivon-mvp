// A function of a standard that streams its result, as a page of a site reads it through `orivon.use`. The standard and the pages that answer it
// are the fixture of test/apps/integrations/stream-site/ (two copies of one page, a router-ordered pair, installed as network nodes); the asker is
// a bare site of its own. A handle gives its stream at once and `for await` reads it in the page's own world, items in order and then the final
// value on `result`; leaving the loop or calling `cancel` reaches the page that answers; a stream whose next item does not come ends
// `timeout`, one whose item is too big ends `limit`, one whose grant is taken back in the site info ends `denied`; the router falls back to
// the second copy before the first item and never after; and a stream or a `result` nobody reads leaves no unhandled rejection in the page.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-stream.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { callCode, closeSiteInfo, openSiteInfo } from './use-support.js'
import { STREAM_CODE, cancelRun, ended, launchStreams, nodeWhen, readRun, runWhen, startRun, unhandled, watchUnhandled } from './stream-support.js'
import type { StreamRun } from './stream-support.js'

let run: StreamRun
let asker: Awaited<ReturnType<StreamRun['consumer']>>

beforeAll(async () => {
  run = await launchStreams()
  asker = await run.consumer('stream-asker')
}, 240_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const ask = async (key: string, fn: string, args: readonly unknown[], options: Parameters<typeof startRun>[6] = {}): ReturnType<typeof startRun> =>
  await startRun(asker.site, asker.view, key, STREAM_CODE, fn, args, options)

it('[app:use-stream-items-and-final-value] a function that streams its result gives its CodeStream at once; for await reads the items in order in the page, result settles with the final value, and a plain function of the code still answers', async () => {
  await run.reset()
  const shape = await ask('items', 'count', [1, 5], { watchResult: true })
  expect(shape, 'a CodeStream, not a promise of one, built where the page can iterate it').toEqual({ promise: false, iterable: true, sealed: true })

  const read = await runWhen(asker.site, asker.view, 'items', (seen) => ended(seen) && seen.result !== 'pending')
  expect(read.items).toEqual([1, 2, 3, 4, 5])
  expect(read.loop).toBe('done')
  expect(read.result).toEqual({ ok: true, value: { sent: 5 } })

  expect(await callCode(asker.site, asker.view, STREAM_CODE, 'ping', [])).toEqual({ value: 1 })
  const left = await nodeWhen(run, 'a', (state) => state.left.includes('count'))
  expect(left.started).toEqual(['count'])
}, QA_TEST_TIMEOUT_MS)

it('[app:use-stream-cancel-reaches-provider] leaving the loop early and cancel() end the stream for the page without an error, reject result with closed, and reach the page that answers, even one that ignores it', async () => {
  await run.reset()

  await ask('early', 'trickle', [1000, 100], { leaveAfter: 2, watchResult: true })
  const early = await runWhen(asker.site, asker.view, 'early', (seen) => ended(seen) && seen.result !== 'pending')
  expect(early.items).toEqual([0, 1])
  expect(early.loop).toBe('left')
  expect(early.result).toEqual({ ok: false, code: 'closed' })

  await ask('explicit', 'trickle', [1000, 100], { watchResult: true })
  await runWhen(asker.site, asker.view, 'explicit', (seen) => seen.items.length >= 2)
  await cancelRun(asker.site, asker.view, 'explicit')
  const explicit = await runWhen(asker.site, asker.view, 'explicit', (seen) => ended(seen) && seen.result !== 'pending')
  expect(explicit.loop, 'the loop ends with no error').toBe('done')
  expect(explicit.result).toEqual({ ok: false, code: 'closed' })
  const stopped = explicit.items.length
  await new Promise<void>((resolve) => { setTimeout(resolve, 600) })
  expect((await readRun(asker.site, asker.view, 'explicit')).items.length, 'nothing is read after the cancel').toBe(stopped)

  const reached = await nodeWhen(run, 'a', (state) => state.cancelled.filter((fn) => fn === 'trickle').length === 2 && state.left.filter((fn) => fn === 'trickle').length === 2)
  expect(reached.cancelled).toEqual(['trickle', 'trickle'])

  await ask('stubborn', 'stubborn', [], { watchResult: true })
  await runWhen(asker.site, asker.view, 'stubborn', (seen) => seen.items.length === 1)
  await cancelRun(asker.site, asker.view, 'stubborn')
  const stubborn = await runWhen(asker.site, asker.view, 'stubborn', (seen) => ended(seen) && seen.result !== 'pending')
  expect(stubborn.items).toEqual([1])
  expect(stubborn.result).toEqual({ ok: false, code: 'closed' })
  const told = await nodeWhen(run, 'a', (state) => state.cancelled.includes('stubborn'))
  expect(told.left, 'a page that never gives its stream back is told all the same').not.toContain('stubborn')
  expect(await callCode(asker.site, asker.view, STREAM_CODE, 'ping', []), 'and the code answers the next call').toEqual({ value: 1 })
}, QA_TEST_TIMEOUT_MS)

it('[app:use-stream-idle-timeout] a stream whose next item does not come within the function\'s deadline ends with timeout, after the items it had, and the page that answers is told', async () => {
  await run.reset()
  const began = Date.now()
  await ask('slow', 'slow', [30_000], { watchResult: true })

  const read = await runWhen(asker.site, asker.view, 'slow', (seen) => ended(seen) && seen.result !== 'pending')
  expect(read.items).toEqual([1])
  expect(read.loop).toBe('error:timeout')
  expect(read.result).toEqual({ ok: false, code: 'timeout' })
  expect(Date.now() - began, 'the deadline of the function, not the minute a stream may wait at most').toBeLessThan(20_000)
  await nodeWhen(run, 'a', (state) => state.cancelled.includes('slow'))
}, QA_TEST_TIMEOUT_MS)

it('[app:use-stream-item-limit] an item past what one item may carry ends the stream with limit, after the items that fit, and the page that answers is told', async () => {
  await run.reset()
  await ask('big', 'big', [], { watchResult: true })

  const read = await runWhen(asker.site, asker.view, 'big', (seen) => ended(seen) && seen.result !== 'pending')
  expect(read.items).toEqual(['small'])
  expect(read.loop).toBe('error:limit')
  expect(read.result).toEqual({ ok: false, code: 'limit' })
  await nodeWhen(run, 'a', (state) => state.cancelled.includes('big'))
}, QA_TEST_TIMEOUT_MS)

it('[app:use-stream-falls-back-before-first-item] a provider that fails before its first item is followed by the next one, and one that fails after it is not: the page sees the failure', async () => {
  await run.reset()
  await run.setMode('a', 'refuse')
  await ask('before', 'count', [1, 3], { watchResult: true })
  const before = await runWhen(asker.site, asker.view, 'before', (seen) => ended(seen) && seen.result !== 'pending')
  expect(before.items, 'the second copy answered').toEqual([1, 2, 3])
  expect(before.result).toEqual({ ok: true, value: { sent: 3 } })
  expect((await run.state('a')).started).toEqual(['count'])
  expect((await nodeWhen(run, 'b', (state) => state.left.includes('count'))).started).toEqual(['count'])

  await run.reset()
  await run.setMode('a', 'drop')
  await ask('after', 'count', [1, 3], { watchResult: true })
  const after = await runWhen(asker.site, asker.view, 'after', (seen) => ended(seen) && seen.result !== 'pending')
  expect(after.items, 'what came before the failure is kept').toEqual([1])
  expect(after.loop).toBe('error:unavailable')
  expect(after.result).toEqual({ ok: false, code: 'unavailable' })
  expect((await run.state('b')).started, 'the second copy was never asked').toEqual([])
  await run.setMode('a', 'serve')
}, QA_TEST_TIMEOUT_MS)

it('[app:use-stream-unread-leaves-no-rejection] a stream that fails, one that is cancelled and one whose result nobody reads raise no unhandled rejection in the page', async () => {
  await run.reset()
  await watchUnhandled(asker.site, asker.view)
  await run.setMode('a', 'drop')
  await ask('unread-failure', 'count', [1, 3])
  expect((await runWhen(asker.site, asker.view, 'unread-failure', ended)).loop).toBe('error:unavailable')
  await run.setMode('a', 'serve')

  await ask('unread-cancel', 'trickle', [1000, 100])
  await runWhen(asker.site, asker.view, 'unread-cancel', (seen) => seen.items.length >= 1)
  await cancelRun(asker.site, asker.view, 'unread-cancel')
  expect((await runWhen(asker.site, asker.view, 'unread-cancel', ended)).loop).toBe('done')

  await ask('unread-timeout', 'slow', [30_000])
  expect((await runWhen(asker.site, asker.view, 'unread-timeout', ended)).loop).toBe('error:timeout')

  // The page's own handler is given every turn it needs before it is read: a rejection nobody took is reported on the turn after it happened.
  await new Promise<void>((resolve) => { setTimeout(resolve, 500) })
  expect(await unhandled(asker.site, asker.view)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

// Last: the site that asks is opened in the tab in front, and the pages before it are gone from it.
it('[app:use-stream-denied-after-revoke] taking the use back in the site info ends a stream under way with denied, and the page that answers is told', async () => {
  await run.reset()
  const revoker = await run.consumer('stream-revoker')
  await startRun(revoker.site, revoker.view, 'revoked', STREAM_CODE, 'trickle', [1000, 100], { watchResult: true })
  await runWhen(revoker.site, revoker.view, 'revoked', (seen) => seen.items.length >= 2)

  const popup = await openSiteInfo(run.app, run.chrome)
  await turnOffUse(popup)
  await closeSiteInfo(run.app, popup)

  const read = await runWhen(revoker.site, revoker.view, 'revoked', (seen) => ended(seen) && seen.result !== 'pending')
  expect(read.loop).toBe('error:denied')
  expect(read.result).toEqual({ ok: false, code: 'denied' })
  await nodeWhen(run, 'a', (state) => state.cancelled.includes('trickle'))
  expect(await unhandled(revoker.site, revoker.view)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

/** Switches off the one use the site holds on the Uses page of the site info, as the person's switch does. */
async function turnOffUse (popup: Page): Promise<void> {
  await popup.click('#uses-summary')
  await popup.waitForSelector('#uses-list')
  const row = `.use-row[data-code="${STREAM_CODE}"] .switch`
  await popup.click(row)
  expect(await waitFor(async () => (await popup.locator(row).getAttribute('aria-checked')) === 'false', 10_000)).toBe(true)
}
