// The id of a site that reaches the page of an integration that answers for it, from real pages in the real shell. Two sites call the two integrations of test/apps/integrations/node-pages/site-id/ (the recorder
// notes what each call was handed, the echo does too and can put the id into what it gives back or ask the recorder inside the call). Each page is handed one id for each site, the same on every call made for it, the
// same after a Clear of what the browser kept, and a new one after the site is deleted, which each page that held the old one is told. A call an integration made inside a site's call carries the pair's id and its own
// call the integration's own id, which no site's Delete ends. The site is never handed the id: not in an answer, not in the words of a failure, not in a stream.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-site-id-reaches-the-answering-page.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { ECHO_CODE, RECORDER_CODE, SITE_ID_SITE, siteIdBundle } from '../apps/integrations/node-pages/site-id-site.mjs'
import { runCommand } from '../support/auth-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab, deleteButton } from '../support/web3site-data-support.js'
import { devGrant, grantRequest, manifestOf, openSettings } from '../support/web3sites-kept-support.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { grantCode, openSite, runCode } from './code-support.js'
import type { AppServer, CodeStep } from './code-support.js'
import { seam } from './install-seam-support.js'
import { ended, runWhen, startRun } from './stream-support.js'
import { registerBareSite } from './use-support.js'

const ORIGIN = `https://${SITE_ID_SITE}`
const RECORDER = integrationPrincipal(ORIGIN, 'recorder') ?? ''
const ECHO = integrationPrincipal(ORIGIN, 'echo') ?? ''
const GRANTS = [{ code: RECORDER_CODE, groups: ['watch'] }, { code: ECHO_CODE, groups: ['watch'] }]
const SITE_A = 'site-a'
const SITE_B = 'site-b'
const NAME_A = 'Id site A'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** What a page recorded: each call it was handed with the label the asker gave and the id its context carried (null for none), and each message the browser sent to its `onForget`. */
interface PageState {
  readonly heard: ReadonlyArray<{ readonly fn: string, readonly label: string, readonly siteId: string | null }>
  readonly told: ReadonlyArray<{ readonly partitions: number, readonly cleared: boolean, readonly siteIds: readonly string[] }>
}
/** What each page was handed for one phase of a site's calls: the recorder's and the echo's own id of the site, and the pair's id of the site and the echo that the recorder was handed inside the echo's call. */
interface Ids { readonly recorder: string, readonly echo: string, readonly pair: string }

let rig: Rig
let app: ElectronApplication
let chrome: Page
let siteA: AppServer
let siteB: AppServer
const servers: AppServer[] = []
let first: { readonly a: Ids, readonly b: Ids }
/** The id the recorder was handed for what the echo asked for itself. */
let echoOwn: string

beforeAll(async () => {
  rig = await startRig({ v1: await withDeclaredTree(siteIdBundle()) }, {})
  app = await launchPhase(rig, { names: { [SITE_ID_SITE]: 'v1' }, owners: ownedByPublisher(SITE_ID_SITE) })
  chrome = findChrome(app)
  await stubNativeDialogs(app)
  // A network node may use only a code whose definition the browser holds, so the standards go in before the pages that answer them.
  const standards = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['recorder-standard', 'echo-standard'])
  const pages = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['recorder', 'echo'])
  if (standards.outcome !== 'installed' || pages.outcome !== 'installed') throw new Error(`the site was not installed: ${JSON.stringify([standards, pages])}`)
  for (const principal of [RECORDER, ECHO]) {
    const started = await seam<{ ok: boolean }>(app, 'start', principal)
    if (!started.ok) throw new Error(`the host of ${principal} did not start: ${JSON.stringify(started)}`)
  }
  siteA = (await openSite(app, chrome, 'site-id-a', GRANTS)).site
  servers.push(siteA)
  const opened = await openSite(app, chrome, 'site-id-b', GRANTS)
  siteB = opened.site
  servers.push(siteB)
  shown = { origin: siteB.origin, view: opened.view }
}, 240_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await rig?.close()
})

const stateOf = async (principal: string): Promise<PageState> => await seam<PageState>(app, 'call', principal, 'nodeState')
const step = (fn: string, label: string): CodeStep => ({ fn, args: [label] })

/** The site the tab shows and its page. */
let shown: { readonly origin: string, readonly view: Page } | undefined

/** The page of the tab showing `site`, as the tab holds one site at a time. The address is typed only when the tab shows another site: the same address typed again reloads the page under whoever holds it. */
async function show (site: AppServer): Promise<Page> {
  if (shown?.origin === site.origin && !shown.view.isClosed()) return shown.view
  shown = { origin: site.origin, view: await visit(app, chrome, `${site.origin}/`) }
  return shown.view
}

/** Shows `site` and runs `steps` of `code` from it. */
async function callFrom (site: AppServer, code: string, steps: readonly CodeStep[], options?: { readonly words?: boolean }): ReturnType<typeof runCode> {
  return await runCode(site, await show(site), code, steps, options)
}

/** The calls one site makes in a phase, each labelled: the recorder visited, the echo visited, the echo's relay (which visits the recorder inside the call) and its own visit of the recorder. */
async function ask (site: AppServer, label: string): Promise<void> {
  const run = [
    ...(await callFrom(site, RECORDER_CODE, [step('visit', label)])).steps,
    ...(await callFrom(site, ECHO_CODE, [step('visit', label), step('relay', label), step('own', label)])).steps
  ]
  expect(run.every((each) => each.ok), JSON.stringify(run)).toBe(true)
}

/** The one id the page was handed for the calls labelled `label`: it is an error for it to have heard none, a call with no id, or two ids. */
function idOf (state: PageState, label: string): string {
  const heard = state.heard.filter((each) => each.label === label)
  const ids = [...new Set(heard.map((each) => each.siteId))]
  expect(heard.length, `no call labelled ${label}`).toBeGreaterThan(0)
  expect(ids, `the ids handed for ${label}`).toHaveLength(1)
  expect(typeof ids[0], `the id handed for ${label}`).toBe('string')
  return ids[0] as string
}

async function idsOf (label: string): Promise<Ids> {
  const [recorder, echo] = [await stateOf(RECORDER), await stateOf(ECHO)]
  return { recorder: idOf(recorder, label), echo: idOf(echo, label), pair: idOf(recorder, `via:${label}`) }
}

/** Opaque: text made of letters, digits, `-` and `_` and long enough to hold no origin, port or name. */
const isOpaque = (id: string): boolean => /^[A-Za-z0-9_-]{22,}$/.test(id)

/** The ids a page was told a Delete ended, all messages together, each once, in order. */
const endedAt = async (principal: string): Promise<string[]> => [...new Set((await stateOf(principal)).told.flatMap((each) => each.siteIds))].sort()

/** Presses Clear in Settings > Privacy with `options` ticked and history not, and closes that tab, so the site's tab is in front again. */
async function clearOnly (options: readonly string[]): Promise<void> {
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('siteSettings.open') })
  expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://settings') && !w.isClosed()))).toBe(true)
  const settings = app.windows().find((w) => w.url().startsWith('orivon://settings') && !w.isClosed()) as Page
  const settingsTab = await activeTabId(chrome)
  await settings.click('a.nav-item:has-text("Privacy")')
  await settings.locator('.clear-history input').uncheck()
  for (const option of options) {
    await settings.locator('.clear-option', { hasText: option }).waitFor()
    await settings.locator('.clear-option', { hasText: option }).locator('input').check()
  }
  await settings.click('.clear-actions .btn.danger')
  await settings.click('.clear-actions .btn.danger.armed')
  await settings.waitForFunction(() => Array.from(document.querySelectorAll('.clear-actions p')).some((p) => p.textContent === 'Cleared.'))
  await closeSiteTab(app, chrome, settingsTab, 'orivon://settings')
}

it('[app:integration-call-carries-the-id-of-the-site-it-serves] hands each page one id for each site, the same on every call made for it, and the pair\'s own id for a call made inside it: two sites are two ids, a call the integration made for itself carries its own id, and one the browser made for itself carries none', async () => {
  await ask(siteA, SITE_A)
  await ask(siteB, SITE_B)
  await ask(siteA, SITE_A)
  await ask(siteB, SITE_B)

  const [recorded, echoed] = [await stateOf(RECORDER), await stateOf(ECHO)]
  const known = { a: await idsOf(SITE_A), b: await idsOf(SITE_B) }
  // A page never hears the id of the other site for a call that site made, and hears one id of a site on every call.
  for (const state of [recorded, echoed]) {
    for (const [label, own] of [[SITE_A, known.a], [SITE_B, known.b]] as const) {
      const ids = state.heard.filter((each) => each.label === label).map((each) => each.siteId)
      expect(ids.length, `the calls the page heard for ${label}`).toBeGreaterThanOrEqual(2)
      expect(ids.every((id) => id === (state === recorded ? own.recorder : own.echo)), JSON.stringify(ids)).toBe(true)
    }
  }
  expect(known.a.recorder).not.toBe(known.b.recorder)
  expect(known.a.echo).not.toBe(known.b.echo)
  // Inside the echo's call the recorder is handed the id of the pair, which is neither site's own nor the other site's pair.
  expect(new Set([known.a.recorder, known.b.recorder, known.a.pair, known.b.pair]).size).toBe(4)
  expect(recorded.heard.filter((each) => each.label === `via:${SITE_A}`).length).toBeGreaterThanOrEqual(2)
  // What the echo asked for itself serves no site: the recorder was handed the echo's own id, the same on every one of those calls and no site's or pair's.
  const own = [...new Set(recorded.heard.filter((each) => each.label === `own:${SITE_A}` || each.label === `own:${SITE_B}`).map((each) => each.siteId))]
  expect(own, JSON.stringify(own)).toHaveLength(1)
  expect(typeof own[0]).toBe('string')
  expect([known.a.recorder, known.b.recorder, known.a.pair, known.b.pair, known.a.echo, known.b.echo]).not.toContain(own[0])
  echoOwn = own[0] as string
  // A call the browser made for itself serves no site either.
  const browser = await seam<{ ok: boolean }>(app, 'routed', { code: RECORDER_CODE, fn: 'visit', args: ['browser'], provider: RECORDER })
  expect(browser).toMatchObject({ ok: true })
  expect((await stateOf(RECORDER)).heard.filter((each) => each.label === 'browser').map((each) => each.siteId)).toEqual([null])
  // The id holds nothing an origin or a name could be read from.
  for (const id of [known.a.recorder, known.a.echo, known.a.pair, known.b.recorder, known.b.echo, known.b.pair, echoOwn]) expect(isOpaque(id), id).toBe(true)
  first = known
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:integration-call-carries-the-id-of-the-site-it-serves] never hands the site the id it was given: not in an answer, not in the words of a failure and not in a stream', async () => {
  const id = first.a.echo
  // Each refusal costs the echo a strike and a call answered as it should clears them, so a plain visit follows each one.
  const calls = await callFrom(siteA, ECHO_CODE, [step('answerWithId', SITE_A), step('visit', SITE_A), step('failWithId', SITE_A), step('visit', SITE_A)], { words: true })
  expect(calls.steps.map((each) => each.ok), JSON.stringify(calls)).toEqual([false, true, false, true])
  expect(calls.steps[0]).toMatchObject({ ok: false, code: 'unavailable' })
  expect(calls.steps[2]).toMatchObject({ ok: false, code: 'unavailable' })
  expect(JSON.stringify(calls)).not.toContain(id)

  const view = await show(siteA)
  await startRun(siteA, view, 'leak', ECHO_CODE, 'streamWithId', [SITE_A])
  const streamed = await runWhen(siteA, view, 'leak', ended)
  expect(streamed.loop, JSON.stringify(streamed)).toMatch(/^error:/)
  expect(JSON.stringify(streamed)).not.toContain(id)
  expect((await callFrom(siteA, ECHO_CODE, [step('visit', SITE_A)])).steps[0]?.ok).toBe(true)

  // The page was handed the id on each of those calls, so what the browser refused was the id itself.
  const echoed = (await stateOf(ECHO)).heard
  for (const fn of ['answerWithId', 'failWithId', 'streamWithId']) expect(echoed.filter((each) => each.fn === fn).map((each) => each.siteId), fn).toEqual([id])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:integration-call-carries-the-id-of-the-site-it-serves] [app:integration-hears-the-site-ids-a-delete-ended] keeps the id of each site through a Clear of what the browser kept about the sites, and tells the pages of the Clear and of no id', async () => {
  const heard = { recorder: (await stateOf(RECORDER)).heard.length, echo: (await stateOf(ECHO)).heard.length }
  await clearOnly(['Cached files', 'Cookies and site data'])
  for (const principal of [RECORDER, ECHO]) expect(await waitFor(async () => (await stateOf(principal)).told.some((each) => each.cleared), 30_000), principal).toBe(true)

  await ask(siteA, `${SITE_A}-cleared`)
  await ask(siteB, `${SITE_B}-cleared`)
  expect({ a: await idsOf(`${SITE_A}-cleared`), b: await idsOf(`${SITE_B}-cleared`) }).toEqual(first)
  // The pages are the ones that heard the first calls, not restarted ones, and the Clear named no id to either.
  expect((await stateOf(RECORDER)).heard.length).toBeGreaterThan(heard.recorder)
  expect((await stateOf(ECHO)).heard.length).toBeGreaterThan(heard.echo)
  for (const principal of [RECORDER, ECHO]) {
    const told = (await stateOf(principal)).told
    expect(told.filter((each) => each.cleared).every((each) => each.siteIds.length === 0), JSON.stringify(told)).toBe(true)
    expect(await endedAt(principal)).toEqual([])
  }
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:integration-hears-the-site-ids-a-delete-ended] [app:integration-call-carries-the-id-of-the-site-it-serves] ends the id of a site that is deleted and tells each page the id it was handed, and no other, and the next call made for that site carries a new one', async () => {
  // The tab shows the site, then a new tab replaces it, so no page holds the site while it is deleted.
  await show(siteA)
  const tab = await activeTabId(chrome)
  await runCommand(chrome, 'tab.new')
  await closeSiteTab(app, chrome, tab, siteA.origin)
  shown = undefined
  await devGrant(app, grantRequest(siteA.origin, manifestOf('app.orivon.siteids.a', NAME_A)))
  const settings = await openSettings(app, chrome, '/apps')
  const settingsTab = await activeTabId(chrome)
  const remove = deleteButton(await openWeb3site(settings, NAME_A))
  await remove.click()
  await remove.click()
  expect(await waitFor(async () => await settings.locator('li.w3s-site', { hasText: NAME_A }).count() === 0, 60_000)).toBe(true)
  await closeSiteTab(app, chrome, settingsTab, 'orivon://settings')

  // The recorder was handed the site's own id and the pair's, the echo the site's own: each is told those and none of the other site's.
  const owed = { [RECORDER]: [first.a.recorder, first.a.pair].sort(), [ECHO]: [first.a.echo] }
  for (const [principal, ids] of Object.entries(owed)) {
    expect(await waitFor(async () => (await endedAt(principal)).length >= ids.length, 30_000), principal).toBe(true)
    expect(await endedAt(principal), principal).toEqual(ids)
  }

  // The same site opened again is handed new ids, and the other site keeps the ones it had.
  await registerBareSite(app, siteA.origin, 'site-id-a')
  for (const { code, groups } of GRANTS) await grantCode(app, siteA.origin, code, groups)
  await ask(siteA, `${SITE_A}-again`)
  await ask(siteB, `${SITE_B}-again`)
  const again = await idsOf(`${SITE_A}-again`)
  const old = [first.a.recorder, first.a.echo, first.a.pair]
  expect(old.some((id) => [again.recorder, again.echo, again.pair].includes(id)), JSON.stringify([old, again])).toBe(false)
  expect(new Set([again.recorder, again.pair, first.b.recorder, first.b.pair]).size).toBe(4)
  expect(await idsOf(`${SITE_B}-again`)).toEqual(first.b)
  // The echo's own id is no site's: the Delete did not end it, nor was any page told it ended.
  const ownAgain = (await stateOf(RECORDER)).heard.filter((each) => each.label === `own:${SITE_A}-again`).map((each) => each.siteId)
  expect(ownAgain.length).toBeGreaterThan(0)
  expect(ownAgain.every((id) => id === echoOwn), JSON.stringify(ownAgain)).toBe(true)
  // What a Delete ended arrived beside the stamps it retired, as one message.
  for (const principal of [RECORDER, ECHO]) expect((await stateOf(principal)).told.filter((each) => each.siteIds.length > 0).every((each) => each.partitions > 0), principal).toBe(true)
  // The calls made since ended nothing: each page was told the first site's ids and no others.
  for (const [principal, ids] of Object.entries(owed)) expect(await endedAt(principal), principal).toEqual(ids)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 3)
