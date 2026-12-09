// A standard code a site defines itself, asked through `orivon.use` from the site's own page, in the real shell. The site of
// test/apps/integrations/own-code-site/ defines QUOTE_0_1@<its host> and brings the node that answers it. While the browser holds
// no definition of the code, the question says who defines it and why nothing answers, Allow on this site leaves the page `null`, and
// asking again in the same visit draws no question; once the person adds what the site brings, the next ask draws the real question
// and the page is given a handle that answers, with no restart. A node marked to run on the fly does not change that: the code has
// no definition in the browser, so nothing is offered to run for the site alone, and nothing is chosen or started. A call that starts the
// site's own node waits for the node's page to call `provide`; one whose deadline comes before that is a timeout for the page and in the log.
// Continue on the sheet starts that node at once, so the page's first call finds it already starting or ready.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-site-defined-code.test.ts
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { ownCodeOf, ownCodeSiteFiles } from '../apps/integrations/own-code-site/site.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { ABSENCE_SETTLE_MS, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { profileOf, launchPhase, ownedByPublisher, runsAsApp, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { pageValue, withDeclaredTree } from '../web3/first-visit-support.js'
import { seam } from './install-seam-support.js'
import { readRows, waitMissingProviderSheet } from './use-support.js'

const OWN = 'ownsite.eth'
const FLY = 'flysite.eth'
// Two sites whose node runs on the fly and calls `provide` after a pause, as a page that sets itself up first does. LATE answers within the
// function's deadline; SLOW keeps the function's deadline shorter than its pause, so the first call ends at the deadline.
const LATE = 'latesite.eth'
const LATE_PAUSE_MS = 1_500
const SLOW = 'slowsite.eth'
const SLOW_PAUSE_MS = 3_000
const SLOW_DEADLINE_MS = 1_500
// WARM's function deadline is shorter than its page's pause, so a call that started the node could never be answered; the node is started at Continue.
const WARM = 'warmsite.eth'
const WARM_PAUSE_MS = 2_500
const WARM_DEADLINE_MS = 1_000
// The question names a site by the address its files came from.
const FLY_SHOWN = `ipfs://${FLY}`
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + 600_000

interface PageState { handle: { code: string, functions: string[] } | null | undefined, price: { value?: { usd: string, at: number }, error?: string } | null, error: string | null }

let rig: Rig | undefined
let app: ElectronApplication
let chrome: Page

beforeAll(async () => {
  rig = await startRig({
    own: await withDeclaredTree(ownCodeSiteFiles(OWN)),
    fly: await withDeclaredTree(ownCodeSiteFiles(FLY, { onTheFly: true })),
    late: await withDeclaredTree(ownCodeSiteFiles(LATE, { onTheFly: true, provideDelayMs: LATE_PAUSE_MS, deadlineMs: 10_000 })),
    slow: await withDeclaredTree(ownCodeSiteFiles(SLOW, { onTheFly: true, provideDelayMs: SLOW_PAUSE_MS, deadlineMs: SLOW_DEADLINE_MS })),
    warm: await withDeclaredTree(ownCodeSiteFiles(WARM, { onTheFly: true, provideDelayMs: WARM_PAUSE_MS, deadlineMs: WARM_DEADLINE_MS }))
  }, {})
  app = await launchPhase(rig, { names: { [OWN]: 'own', [FLY]: 'fly', [LATE]: 'late', [SLOW]: 'slow', [WARM]: 'warm' }, owners: ownedByPublisher(OWN, FLY, LATE, SLOW, WARM) })
  chrome = findChrome(app)
  await stubNativeDialogs(app)
}, 240_000)

afterAll(async () => {
  if (app !== undefined) await closeElectron(app).catch(() => {})
  await rig?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const urlOf = (host: string): string => `https://${host}/`

/**
 * Types the site's address into the address bar and returns once its own script runs as an app with `window.orivon`. A page that
 * merely holds `window.orivon` may be the one that is replaced by the app's, so the tab must have finished loading as an app first.
 */
async function openSite (host: string): Promise<void> {
  await clickAddressBarRetrying(chrome, urlOf(host))
  const ready = await waitFor(async () => await runsAsApp(app, urlOf(host)) && await pageValue(app, urlOf(host), 'typeof window.__state === "object"') === true, 90_000)
  expect(ready, `${host} opens and runs as an app`).toBe(true)
}

async function stateAt (host: string): Promise<PageState | undefined> {
  const text = await pageValue(app, urlOf(host), 'JSON.stringify(window.__state)')
  return typeof text === 'string' ? JSON.parse(text) as PageState : undefined
}

/** Asks the page's own script to `orivon.use` the code of the site, clearing what the last ask left. */
async function postUse (host: string): Promise<void> {
  const ready = await waitFor(async () => await runsAsApp(app, urlOf(host)) && await pageValue(app, urlOf(host), 'typeof window.__state === "object"') === true, 30_000)
  expect(ready, `the page at ${host} runs as an app`).toBe(true)
  await pageValue(app, urlOf(host), `window.__state.handle = undefined; window.__state.error = null; window.postMessage(${JSON.stringify({ op: 'use', code: ownCodeOf(host) })}, '*'); 1`)
}

/** Waits until the ask has settled one way or the other: the handle (null or not) or the error the page was given. */
async function settled (host: string, ms = 45_000): Promise<PageState | undefined> {
  let found: PageState | undefined
  await waitFor(async () => { found = await stateAt(host); return found !== undefined && (found.handle !== undefined || found.error !== null) }, ms)
  return found
}

/** What a page's ask comes to when the person is not asked: the question never comes, and the page settles. */
async function askedNothing (host: string): Promise<PageState | undefined> {
  await postUse(host)
  const state = await settled(host)
  expect(await waitFor(async () => !(await questionGone(app)), ABSENCE_SETTLE_MS), 'no question is drawn').toBe(false)
  return state
}

/** Posts the ask until a question is drawn for it: a page replaced after the message was posted never asks, so a message that draws nothing is posted again. */
async function askUntilQuestion (host: string): Promise<Page> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await postUse(host)
    if (await waitFor(async () => !(await questionGone(app)), 12_000)) return await waitQuestion(app, 30_000)
    console.log(`[use-site-defined-code] no question for ${host} after attempt ${String(attempt + 1)}: ${JSON.stringify(await stateAt(host))}`)
  }
  throw new Error(`the page at ${host} drew no question after three asks (it holds ${JSON.stringify(await stateAt(host))})`)
}

/** Asks and answers the question with Allow on this site: the rows it showed, and what the page was left with. */
async function askAndAllow (host: string): Promise<{ rows: Awaited<ReturnType<typeof readRows>>, state: PageState | undefined }> {
  const panel = await askUntilQuestion(host)
  const rows = await readRows(panel)
  await answerQuestion(app, 'Allow on this site')
  return { rows, state: await settled(host) }
}

/** Calls the handle the page holds for the code with a name, and reads what the page was left with. */
async function priceOf (host: string, name: string): Promise<PageState['price'] | undefined> {
  await pageValue(app, urlOf(host), `window.__state.price = null; window.postMessage(${JSON.stringify({ op: 'price', name })}, '*'); 1`)
  expect(await waitFor(async () => (await stateAt(host))?.price !== null, 30_000)).toBe(true)
  return (await stateAt(host))?.price
}

async function install (host: string, ids: readonly string[]): Promise<void> {
  const done = await seam<{ outcome: string }>(app, 'install', urlOf(host), ids)
  expect(done.outcome, `${ids.join(' and ')} of ${host} are installed`).toBe('installed')
}

it('[app:use-asks-again-for-a-code-defined-after-the-answer] a site that is allowed a code no module describes is answered null and not asked again that visit, and once its standard and its node are added the next ask draws the question and is answered, with no restart', async () => {
  const code = ownCodeOf(OWN)
  await openSite(OWN)

  const first = await askAndAllow(OWN)
  expect(first.rows.map((row) => row.tag), 'the question is the one row for the code').toEqual([code])
  expect(first.state?.handle, 'nothing is installed, so the page is answered null').toBeNull()

  const again = await askedNothing(OWN)
  expect(again?.handle, 'asking again with nothing added is answered null and draws no question').toBeNull()

  await install(OWN, ['quote-standard'])
  await install(OWN, ['quote'])
  const started = await seam<{ ok: boolean, reason?: string }>(app, 'start', integrationPrincipal(`https://${OWN}`, 'quote') ?? '')
  expect(started.ok, `the node's host starts (${JSON.stringify(started)})`).toBe(true)

  await postUse(OWN)
  const asked = await waitFor(async () => !(await questionGone(app)), 15_000)
  expect(asked, `the standard is defined now, so the page's next ask draws the question (the page was left with ${JSON.stringify(await stateAt(OWN))})`).toBe(true)
  const panel = await waitQuestion(app, 30_000)
  const rows = await readRows(panel)
  expect(rows.map((row) => [row.words, row.tag]), 'its row is the group the standard defines').toEqual([['See the price of a name', code]])
  expect(rows[0]?.detail, 'and says what answers it').toContain('Answered by Quote node')
  await answerQuestion(app, 'Allow on this site')
  const given = await settled(OWN)
  expect(given?.handle, 'the page is given the handle of the code').toEqual({ code, functions: ['price'] })

  const price = await priceOf(OWN, 'first-item')
  expect(price?.value?.usd, `and the node answers its call (the page was left with ${JSON.stringify(price)})`).toBe('12.50')
  expect(await noNativeDialogs(app)).toEqual([])
}, TEST_TIMEOUT_MS)

it('[app:use-own-code-says-who-defines-it] a code the asking site defines and the browser does not hold is worded as that site\'s own, its Allow leaves the page null, and a node marked to run on the fly is neither offered nor chosen nor started for it', async () => {
  const code = ownCodeOf(FLY)
  const userData = profileOf(app)
  await openSite(FLY)

  const first = await askAndAllow(FLY)
  expect(first.rows).toHaveLength(1)
  expect(first.rows[0]?.words).toBe(`Use ${code}, a standard ${FLY_SHOWN} defines`)
  expect(first.rows[0]?.detail).toContain(`Your browser does not hold ${FLY_SHOWN}'s definition of it, so nothing answers it yet.`)
  expect(first.rows[0]?.detail, 'and says what to add, and that a node run for the site alone cannot define it').toContain(`Add the integrations ${FLY_SHOWN} brings`)
  expect(first.state?.handle, 'nothing answers, so the page is answered null').toBeNull()

  // The node is marked onTheFly, but the sheet that offers it comes only for a code the browser describes: none is drawn, nothing is chosen, nothing runs.
  expect(await waitFor(async () => !(await questionGone(app)), ABSENCE_SETTLE_MS * 2), 'no sheet follows the answer').toBe(false)
  expect(existsSync(join(userData, 'integrations', 'on-the-fly.json')), 'no choice of the site is written').toBe(false)
  expect((await seam<string[]>(app, 'live')).filter((live) => live.includes(`https://${FLY}`)), 'and no host runs for the site').toEqual([])
  expect(await noNativeDialogs(app)).toEqual([])
}, TEST_TIMEOUT_MS)

it('[app:use-own-code-on-the-fly-after-its-standard-is-added] once the site\'s standard is added to the browser, the next ask draws the question, and after Allow the sheet offers the site\'s own node, which then answers for that site alone', async () => {
  const code = ownCodeOf(FLY)
  const principal = integrationPrincipal(`https://${FLY}`, 'quote') ?? ''
  await install(FLY, ['quote-standard'])

  const second = await askAndAllow(FLY)
  expect(second.rows.map((row) => [row.words, row.tag]), 'the code is described now, so its row is the group the standard defines').toEqual([['See the price of a name', code]])
  expect(second.rows[0]?.detail, 'with no provider yet').toContain('No provider yet')
  expect(second.state?.handle, 'nothing answers it yet, so the page is answered null').toBeNull()

  const sheet = await waitMissingProviderSheet(app)
  const said = await readQuestion(sheet)
  expect(said.options, 'the site\'s own node comes first and is selected').toEqual(['Use the site\'s own Quote node', 'Look for one in Explore', 'Not now'])
  expect(said.picked).toBe('Use the site\'s own Quote node')
  await answerQuestion(app, 'Continue')

  await postUse(FLY)
  const held = await settled(FLY)
  expect(held?.handle, 'the next ask is given the handle with no new question').toEqual({ code, functions: ['price'] })
  expect(await questionGone(app)).toBe(true)
  const price = await priceOf(FLY, 'first-item')
  expect(price?.value?.usd, `and the site's own node answers (the page was left with ${JSON.stringify(price)})`).toBe('12.50')
  expect((await seam<string[]>(app, 'live')).filter((live) => live.includes(`https://${FLY}`)), 'from a host that runs for the site alone').toEqual([principal])
  expect(await noNativeDialogs(app)).toEqual([])
}, TEST_TIMEOUT_MS)

const principalOf = (host: string): string => integrationPrincipal(`https://${host}`, 'quote') ?? ''
const isLive = async (host: string): Promise<boolean> => (await seam<string[]>(app, 'live')).includes(principalOf(host))
const pause = async (ms: number): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, ms) }) }

/** Takes a site whose standard is added to the answer of its own node: the question allowed, the sheet continued (which starts the node), and the page holding the handle. */
async function holdHandleOfOwnNode (host: string): Promise<void> {
  await openSite(host)
  await install(host, ['quote-standard'])
  const allowed = await askAndAllow(host)
  expect(allowed.state?.handle, 'nothing answers yet, so the page is answered null and the sheet follows').toBeNull()
  await waitMissingProviderSheet(app)
  await answerQuestion(app, 'Continue')
  await postUse(host)
  expect((await settled(host))?.handle, 'the next ask is given the handle').toEqual({ code: ownCodeOf(host), functions: ['price'] })
}

/** The node's host is put to sleep once its page has provided, as an idle host is, so that the next call starts it: the first call is then the one that pays for the start. */
async function sleepOwnNode (host: string, pauseMs: number): Promise<void> {
  expect(await waitFor(async () => await isLive(host), 30_000), 'Continue started the node\'s host before any call').toBe(true)
  await pause(pauseMs + 2_000)
  await seam(app, 'sleep', principalOf(host))
  expect(await isLive(host), 'no host runs before the call that starts it').toBe(false)
}

/** The lines the log has, so far, of the failed calls of the code of `host`'s own node. */
const failedCallsOf = (host: string): string[] => mainOutput(app).split('\n').filter((line) => line.includes(`[integration-host] ${principalOf(host)} ${ownCodeOf(host)}.price failed`))

it('[app:use-call-waits-for-the-page-of-the-node-it-starts] the first call to the site\'s own node, which the call starts, waits for the node\'s page to call provide and is answered by it, with nothing in the log', async () => {
  await holdHandleOfOwnNode(LATE)
  await sleepOwnNode(LATE, LATE_PAUSE_MS)
  const price = await priceOf(LATE, 'first-item')
  expect(price?.value?.usd, `the first call is answered after the node's page provided (the page was left with ${JSON.stringify(price)})`).toBe('12.50')
  expect(failedCallsOf(LATE), 'and no failed call is in the log').toEqual([])
  expect(await noNativeDialogs(app)).toEqual([])
}, TEST_TIMEOUT_MS)

it('[app:use-call-past-its-deadline-while-a-node-starts-is-a-timeout] a call whose deadline comes before the node\'s page called provide is told timeout, the log says the same and why, and a call made after the page provided is answered', async () => {
  const principal = principalOf(SLOW)
  await holdHandleOfOwnNode(SLOW)
  await sleepOwnNode(SLOW, SLOW_PAUSE_MS)
  const first = await priceOf(SLOW, 'first-item')
  expect(first?.error, `the first call is told timeout (the page was left with ${JSON.stringify(first)})`).toBe('timeout')
  expect(await waitFor(async () => failedCallsOf(SLOW).length > 0, 10_000), 'and the log says it failed').toBe(true)
  const lines = failedCallsOf(SLOW)
  expect(lines, 'once, as a timeout, naming the deadline and not a document that never provided').toHaveLength(1)
  expect(lines[0]).toMatch(/ failed \(timeout\): the call's deadline came (while the integration's host was still starting|before the integration's document called provide for this code)$/)

  expect(await waitFor(async () => (await seam<string[]>(app, 'live')).includes(principal), 30_000), 'the node\'s host went on starting after the call ended').toBe(true)
  await pause(SLOW_PAUSE_MS + 2_500)
  const later = await priceOf(SLOW, 'first-item')
  expect(later?.value?.usd, `a call made once the page provided is answered (the page was left with ${JSON.stringify(later)})`).toBe('12.50')
  expect(failedCallsOf(SLOW), 'and adds no line').toEqual(lines)
  expect(await noNativeDialogs(app)).toEqual([])
}, TEST_TIMEOUT_MS)

it('[app:use-on-the-fly-node-starts-when-chosen] Continue on the sheet starts the site\'s own node at once, so the page\'s first call is answered inside a deadline that is shorter than its page needs to provide', async () => {
  const principal = principalOf(WARM)
  await holdHandleOfOwnNode(WARM)
  const continued = Date.now()
  expect(await waitFor(async () => await isLive(WARM), 30_000), 'the host runs though the page has not called yet').toBe(true)
  const live = Date.now()
  // The page provides WARM_PAUSE_MS after its document loads; a first call made once it has is answered, though its deadline is shorter than that pause.
  await pause(WARM_PAUSE_MS - WARM_DEADLINE_MS + 2_500)
  const price = await priceOf(WARM, 'first-item')
  const answered = Date.now()
  expect(price?.value?.usd, `the first call is answered (the page was left with ${JSON.stringify(price)})`).toBe('12.50')
  console.log(`[use-site-defined-code] warm start: the host was live ${String(live - continued)} ms after the handle was held; the first call was made ${String(answered - live)} ms after that, with a deadline of ${String(WARM_DEADLINE_MS)} ms and a page that provides ${String(WARM_PAUSE_MS)} ms after it loads`)
  expect(failedCallsOf(WARM), 'with no failed call in the log').toEqual([])
  expect(mainOutput(app).split('\n').filter((line) => line.includes('did not start when it was chosen')), 'and no failed start').toEqual([])
  expect((await seam<string[]>(app, 'live')).filter((host) => host.includes(`https://${WARM}`)), 'from a host that runs for the site alone').toEqual([principal])
  expect(await noNativeDialogs(app)).toEqual([])
}, TEST_TIMEOUT_MS)
