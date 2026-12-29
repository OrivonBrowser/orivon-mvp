// An integration a site runs for itself alone, with no install, from real pages in the real shell. The site of
// test/apps/integrations/onthefly-site/ brings a bitcoin price feed marked to run on the fly: after the person allows the site the
// price code and nothing in the browser provides it, the sheet offers the site's own feed first and selected; choosing it makes the
// site's next call answer, from a host that lives while one of the site's pages is open and ends with the last one. Another site is
// told nothing of it, the choice survives a visit and not a Delete or Clear data, and a private window offers it too and writes nothing.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-on-the-fly.test.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { REVOCATION_FORMAT } from '../../src/integrations/revocations.js'
import { installedRows, isPacketRow } from '../support/preinstalled-packets.js'
import { readCachedRevocations } from '../../src/main/integrations/revocation-store.js'
import { onTheFlySiteFiles } from '../apps/integrations/onthefly-site/site.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { runCommand } from '../support/auth-support.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { startServer } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { findChrome, tabIds, waitFor } from '../support/smoke-helpers.mjs'
import { openIntegrations } from '../support/integrations-page-support.js'
import { activeTabId, userDataOf } from '../support/web3site-data-support.js'
import { openSettings } from '../support/web3sites-kept-support.js'
import { launchPhase, profileOf, runsAsApp, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { pageValue, withDeclaredTree } from '../web3/first-visit-support.js'
import { closeSiteInfo, leavePricesUnprovided, openSiteInfo, waitMissingProviderSheet } from './use-support.js'
import { seam } from './channel-support.js'

const SITE = 'pricesite.eth'
const ORIGIN = `https://${SITE}`
const URL_OF_SITE = `${ORIGIN}/`
const OTHER = 'https://othersite.eth'
const THIRD = 'https://thirdsite.eth'
const PRINCIPAL = integrationPrincipal(ORIGIN, 'price') ?? ''
const PRICE = 'BTC_PRICE_0_1'
const OWN_ENTRY = 'Use the site\'s own Site price feed'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 900_000
/** Past the supervisor's first restart backoff, so a host that came back would show. */
const PAST_RESTART_MS = 2_500
/** The host of a site's own integration exits within this of the site's last page going away. */
const HOST_ENDS_MS = 8_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Facts { readonly url: string, readonly pid: number, readonly type: string, readonly storagePath: string | null }
interface PageState { handles: Array<{ code: string, functions: string[] } | null> | null, price: { value?: { price: string, at: number, sources: number }, error?: string } | null, error: string | null }

const hostsOf = async (app: ElectronApplication): Promise<Facts[]> => await seam<Facts[]>(app, 'hosts')
const liveOf = async (app: ElectronApplication): Promise<string[]> => await seam<string[]>(app, 'live')
const choicesFile = (dir: string): string => join(dir, 'integrations', 'on-the-fly.json')
const bundlesOf = (dir: string): string => join(dir, 'integrations', 'on-the-fly-bundles', originHash(ORIGIN))
const choiceHash = (dir: string): string => ((JSON.parse(readFileSync(choicesFile(dir), 'utf8')) as { sites?: Record<string, Array<{ declarationId: string, declarationHash: string }>> }).sites?.[ORIGIN] ?? []).find((choice) => choice.declarationId === 'price')?.declarationHash ?? ''
const REVOKED_WHY = 'It sent the prices a site asked for to a third party.'
const listAt = (issuedMs: number, entries: unknown[] = []): string =>
  JSON.stringify({ format: REVOCATION_FORMAT, issued: new Date(Math.floor(issuedMs / 1000) * 1000).toISOString(), entries })

/** A revocation list served on this computer, which the test build asks for each second; its body is what the next ask is answered. */
async function serveList (initial: string): Promise<FixtureServer & { body: string }> {
  const state = { body: initial }
  const server = await startServer((req, res) => {
    if (req.url !== '/revocations.json') {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(state.body)
  })
  return { ...server, get body () { return state.body }, set body (value: string) { state.body = value } }
}

const installedFileOf = (dir: string): string => join(dir, 'integrations', 'installed.json')
type StoredRow = { id: string, declaration?: { type?: string }, privateWindows?: boolean }
const storedRows = (dir: string): StoredRow[] => existsSync(installedFileOf(dir)) ? (JSON.parse(readFileSync(installedFileOf(dir), 'utf8')) as { entries: StoredRow[] }).entries : []
/** The kinds of integration that read a site's name and its files: a private window uses the ones the build adds only when they are allowed there. */
const READER_TYPES: readonly string[] = ['name-resolution', 'protocol']
/** Whether the row is one the build added that reads names or addresses (every row of a declaration it brings under an id of its own, the rows of "Load sites from", included). */
const isReader = (row: StoredRow, type?: string): boolean => isPacketRow(row) && (type === undefined ? READER_TYPES : [type]).includes(row.declaration?.type ?? '')
/** Whether the profile holds a row the build added for each kind of integration that reads a site: one that resolves its name and one that reads its files. */
const holdsReaders = (dir: string): boolean => READER_TYPES.every((type) => storedRows(dir).some((row) => isReader(row, type)))

/**
 * Turns 'Allow in private windows' on for every row the build adds that resolves the names of sites or reads their files, in a profile that is not running, as the person does it
 * in a normal window: a private window reads no name and no file without them.
 */
function allowInPrivate (dir: string): void {
  const record = JSON.parse(readFileSync(installedFileOf(dir), 'utf8')) as { entries: StoredRow[] }
  for (const entry of record.entries) if (isReader(entry)) entry.privateWindows = true
  writeFileSync(installedFileOf(dir), JSON.stringify(record))
}

const chosenSites = (dir: string): string[] => existsSync(choicesFile(dir)) ? Object.keys((JSON.parse(readFileSync(choicesFile(dir), 'utf8')) as { sites?: Record<string, unknown> }).sites ?? {}) : []

/**
 * Types the address of a site into the address bar, in a new tab when asked, and returns once the tab runs the site as an app. The
 * tab's own address shows where the files came from, so it is the page the main process holds at `url` that is waited for. A site's
 * first visit asks once for what its manifest declares, and the page is reloaded as the app after the answer.
 */
async function openSite (app: ElectronApplication, chrome: Page, url: string, options: { inNewTab?: boolean, firstVisit?: boolean } = {}): Promise<{ tabId: string }> {
  if (options.inNewTab === true) await runCommand(chrome, 'tab.new')
  await clickAddressBarRetrying(chrome, url)
  if (options.firstVisit === true) {
    await waitQuestion(app, 60_000)
    await answerQuestion(app, 'Grant all')
  }
  const ready = await waitFor(async () => (options.firstVisit !== true || await runsAsApp(app, url)) && await pageValue(app, url, 'typeof window.__state === "object"') === true, 90_000)
  expect(ready, `${url} opens and runs as an app`).toBe(true)
  return { tabId: await activeTabId(chrome) }
}

/** The script the site loaded itself is what reaches `window.orivon`: it answers a message, and leaves what came of it on the page. */
async function post (app: ElectronApplication, url: string, message: Record<string, unknown>): Promise<void> {
  const ready = await waitFor(async () => await pageValue(app, url, 'typeof window.orivon === "object" && typeof window.__state === "object"') === true, 30_000)
  expect(ready, `the page at ${url} runs as an app`).toBe(true)
  await pageValue(app, url, `window.__state.handles = null; window.__state.price = null; window.__state.error = null; window.postMessage(${JSON.stringify(message)}, '*'); 1`)
}

async function stateAt (app: ElectronApplication, url: string): Promise<PageState | undefined> {
  const text = await pageValue(app, url, 'JSON.stringify(window.__state)')
  return typeof text === 'string' ? JSON.parse(text) as PageState : undefined
}

const hasSettled = (state: PageState | undefined, field: 'handles' | 'price'): boolean => state !== undefined && (state[field] !== null || state.error !== null)

async function settled (app: ElectronApplication, url: string, field: 'handles' | 'price', ms = 45_000): Promise<PageState | undefined> {
  let found: PageState | undefined
  await waitFor(async () => { found = await stateAt(app, url); return hasSettled(found, field) }, ms)
  return found
}

/** Whether a question panel is on screen and has drawn; a panel withdrawn before it draws answers false. */
async function questionDrawn (app: ElectronApplication): Promise<boolean> {
  try {
    await waitQuestion(app, 2_000)
    return true
  } catch {
    return false
  }
}

/**
 * The page's `orivon.use` for the price code, with the person's Allow: given to the question when `allow` is true, and when it is
 * `maybe` only if one comes. A page that was replaced after the message was posted never asks and never answers, and a question it had
 * opened is withdrawn with it, so a message the page does not settle, or whose question is gone before it draws, is posted again.
 */
async function usePrice (app: ElectronApplication, url: string, allow: boolean | 'maybe'): Promise<PageState | undefined> {
  let answered = false
  for (let attempt = 0; attempt < 3 && !answered; attempt += 1) {
    await post(app, url, { op: 'use', codes: [PRICE] })
    if (allow === false) {
      const state = await settled(app, url, 'handles', 12_000)
      if (hasSettled(state, 'handles')) return state
      console.log(`[on-the-fly] no answer from ${url} after attempt ${String(attempt + 1)}: ${JSON.stringify(state)}`)
      continue
    }
    const asked = await waitFor(async () => !(await questionGone(app)), allow === true ? 12_000 : 6_000)
    if (!asked && allow === true) console.log(`[on-the-fly] no question for ${url} after attempt ${String(attempt + 1)}: ${JSON.stringify(await stateAt(app, url))}`)
    if (!asked && allow === 'maybe') break
    if (!asked) continue
    if (!await waitFor(async () => await questionDrawn(app), 30_000)) {
      console.log(`[on-the-fly] the question for ${url} was withdrawn before it drew, after attempt ${String(attempt + 1)}: ${JSON.stringify(await stateAt(app, url))}`)
      continue
    }
    await answerQuestion(app, 'Allow on this site')
    answered = true
  }
  expect(answered || allow !== true, `the page at ${url} asks to use the price`).toBe(true)
  return await settled(app, url, 'handles')
}

/** Whether the missing-provider sheet comes up within `ms`. */
async function sheetShown (app: ElectronApplication, ms: number): Promise<boolean> {
  return await waitFor(async () => {
    try {
      return (await readQuestion(await waitQuestion(app, 2_000))).title.endsWith('Your browser has none yet.')
    } catch {
      return false
    }
  }, ms)
}

async function askPrice (app: ElectronApplication, url: string): Promise<PageState | undefined> {
  await post(app, url, { op: 'price', fiat: 'USD' })
  return await settled(app, url, 'price')
}

/** Closes one tab, whichever is in front, and waits until the strip has lost it. */
async function closeTabOnly (chrome: Page, id: string): Promise<void> {
  await chrome.evaluate((tab) => { (window as unknown as { orivonShell: { closeTab: (id: string) => void } }).orivonShell.closeTab(tab) }, id)
  expect(await waitFor(async () => !(await tabIds(chrome)).includes(id), 15_000)).toBe(true)
}

/**
 * Switches one built-in row of another integration off and on again through the Integrations page's own requests: two changes of the
 * registry, each of which settles the kill switch. Resolves with the row it changed, or undefined when no built-in row could be switched.
 */
async function changeRegistry (page: Page): Promise<string | undefined> {
  return await page.evaluate(async () => {
    type Row = { id: string, key: string, type: string, builtIn: boolean, state: string, turnedOff?: string }
    const ask = async (command: object): Promise<{ ok?: boolean, rows?: Row[] }> =>
      await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<{ ok?: boolean, rows?: Row[] }> } }).orivonInternal.request('integrations', command)
    for (const row of (await ask({ type: 'list' })).rows ?? []) {
      if (!row.builtIn || row.state !== 'on' || row.turnedOff !== undefined || row.type === 'data-gathering') continue
      if ((await ask({ type: 'setState', id: row.id, key: row.key, state: 'off' })).ok !== true) continue
      const back = (await ask({ type: 'setState', id: row.id, key: row.key, state: 'on' })).ok === true
      return `${row.id}/${row.key}${back ? '' : ' (not back on)'}`
    }
    return undefined
  })
}

const optionDetails = async (panel: Page): Promise<string[]> => await panel.locator('.q .q-option-detail').allTextContents()

/**
 * Clears what the options name from Settings > Privacy and returns once the page says it is done: the grants and the choices a clear forgets go one after another,
 * and the page keeps the words of the last clear it made, so a page that has cleared before is not asked again (a page of its own for each clear).
 */
async function clearData (settings: Page, options: { siteData: boolean, siteSettings: boolean }): Promise<void> {
  await settings.click('a.nav-item:has-text("Privacy")')
  const data = settings.locator('.clear-option', { hasText: 'Cookies and site data' }).locator('input')
  const own = settings.locator('.clear-option', { hasText: 'Site settings and permissions' }).locator('input')
  await data.waitFor()
  await settings.locator('.clear-history input').uncheck()
  if (options.siteData) await data.check(); else await data.uncheck()
  if (options.siteSettings) await own.check(); else await own.uncheck()
  await settings.click('.clear-actions .btn.danger')
  await settings.click('.clear-actions .btn.danger.armed')
  await settings.waitForFunction(() => Array.from(document.querySelectorAll('.clear-actions p')).some((p) => p.textContent === 'Cleared.'))
}

it('[app:integration-on-the-fly] runs a site\'s own integration for that site alone while one of its pages is open, remembers the choice, tells no other site, and forgets it with Delete and Clear data', async () => {
  await runPhase('on-the-fly', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[on-the-fly] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    let revocations: Awaited<ReturnType<typeof serveList>> | undefined
    try {
      revocations = await serveList(listAt(Date.now()))
      rig = await startRig({
        site: await withDeclaredTree(onTheFlySiteFiles({ net: true })),
        other: await withDeclaredTree(onTheFlySiteFiles({ id: 'other.site.example', declare: [] })),
        third: await withDeclaredTree(onTheFlySiteFiles({ id: 'third.site.example', declare: [] }))
      }, {})
      app = await launchPhase(rig, { names: { [SITE]: 'site', 'othersite.eth': 'other', 'thirdsite.eth': 'third' }, env: { ORIVON_TEST_REVOCATIONS_URL: `${revocations.origin}/revocations.json` } })
      const running = app
      await stubNativeDialogs(app)
      await leavePricesUnprovided(app)
      const chrome = findChrome(app)
      const userData = profileOf(app)
      const home = await activeTabId(chrome)

      // 1. A site with nothing of its own is offered Explore and Not now, and so is any other site later, while the first site's feed runs.
      await openSite(running, chrome, `${OTHER}/`)
      const otherFirst = await usePrice(running, `${OTHER}/`, true)
      check(`a site with nothing of its own is answered null (${JSON.stringify(otherFirst)})`, otherFirst?.handles?.[0] === null)
      const bare = await readQuestion(await waitMissingProviderSheet(running))
      check(`and its sheet offers Explore and Not now only (${JSON.stringify(bare.options)})`, bare.options.join('|') === 'Look for one in Explore|Not now' && bare.picked === 'Not now')
      await answerQuestion(running, 'Cancel')
      await waitFor(async () => await questionGone(running))

      // 2. The site that brings the feed: the sheet puts the site's own first and selected.
      await openSite(running, chrome, URL_OF_SITE, { firstVisit: true })
      const first = await usePrice(running, URL_OF_SITE, true)
      check(`the site is answered null at first (${JSON.stringify(first)})`, first?.handles?.[0] === null)
      const sheet = await waitMissingProviderSheet(running)
      const said = await readQuestion(sheet)
      const details = await optionDetails(sheet)
      check(`its own feed comes first and is selected, then Explore and Not now (${JSON.stringify(said.options)})`, said.options.join('|') === `${OWN_ENTRY}|Look for one in Explore|Not now` && said.picked === OWN_ENTRY)
      check(`and says where it runs (${JSON.stringify(details)})`, details[0]?.startsWith('runs only inside ') === true && details[0].includes(SITE))
      check('nothing runs yet and nothing is written', (await liveOf(running)).length === 0 && !existsSync(choicesFile(userData)))
      await answerQuestion(running, 'Continue')
      check('the choice is written to a file of its own in the profile', await waitFor(() => chosenSites(userData).join() === ORIGIN, 20_000), JSON.stringify(chosenSites(userData)))
      check('and the registry of installed integrations holds nothing of it', installedRows(userData).length === 0)

      // 3. The site's next call is answered by its own feed, in a host with a session of its own in memory.
      const held = await usePrice(running, URL_OF_SITE, false)
      check(`the site is given a handle with no new question (${JSON.stringify(held)})`, held?.handles?.[0]?.code === PRICE && held.handles[0].functions.join() === 'price' && await questionGone(running))
      const answered = await askPrice(running, URL_OF_SITE)
      check(`the price is the feed's (${JSON.stringify(answered)})`, answered?.price?.value?.price === '65000.00' && answered.price.value.sources === 2)
      const hosts = await hostsOf(running)
      check(`one host runs for it, a view that is no window, at the feed's page, in a session kept in memory (${JSON.stringify(hosts)})`,
        (await liveOf(running)).join() === PRINCIPAL && hosts.length === 1 && hosts[0]?.type === 'offscreen' && hosts[0].url === `${ORIGIN}/price.html` && hosts[0].storagePath === null)

      // 3b. The kill switch puts a host to sleep when every row of its integration is off, and settles on each change of the registry. The feed has no row at
      // all, so a change to another integration's rows leaves its host where it is (the same process, never restarted) and its calls answered.
      const pidBefore = (await hostsOf(running))[0]?.pid
      const integrationsPage = await openIntegrations(running, chrome, '/health')
      const integrationsTab = await activeTabId(chrome)
      const changed = await changeRegistry(integrationsPage)
      check(`two changes of the registry are made through another integration's row (${String(changed)})`, changed !== undefined && !changed.includes('not back on'))
      await closeTabOnly(chrome, integrationsTab)
      await new Promise<void>((resolve) => { setTimeout(resolve, PAST_RESTART_MS) })
      const afterChange = await hostsOf(running)
      check(`the feed's host is still the same process after them (${String(pidBefore)} -> ${JSON.stringify(afterChange.map((each) => each.pid))})`,
        (await liveOf(running)).join() === PRINCIPAL && afterChange.length === 1 && pidBefore !== undefined && afterChange[0]?.pid === pidBefore)
      const afterPrice = await askPrice(running, URL_OF_SITE)
      check(`and it still answers the site (${JSON.stringify(afterPrice?.price)})`, afterPrice?.price?.value?.price === '65000.00' && (await liveOf(running)).join() === PRINCIPAL)

      // 3c. Orivon's list names the feed's declaration while its site is open: the host ends at once, the site's next call is not answered by it and
      // nothing starts it again, until a list that no longer names it comes.
      const hash = choiceHash(userData)
      check(`the choice holds the hash of the declaration (${hash})`, /^[0-9a-f]{64}$/.test(hash))
      const naming = listAt(Date.now() + 60_000, [{ kind: 'hash', value: hash, reason: REVOKED_WHY }])
      revocations.body = naming
      check('the list that names it is taken', await waitFor(() => readCachedRevocations(userData)?.issued === Date.parse(JSON.parse(naming).issued as string), 30_000))
      check(`the feed's host ends with its site still open (${JSON.stringify(await liveOf(running))})`, await waitFor(async () => (await liveOf(running)).length === 0 && (await hostsOf(running)).length === 0, HOST_ENDS_MS))
      const revoked = await askPrice(running, URL_OF_SITE)
      check(`and the site's next call is not answered by the feed (${JSON.stringify(revoked?.price)})`, revoked?.price?.value === undefined)
      await new Promise<void>((resolve) => { setTimeout(resolve, PAST_RESTART_MS) })
      check('no host starts again for it', (await liveOf(running)).length === 0 && (await hostsOf(running)).length === 0)
      const lifted = listAt(Date.now() + 120_000)
      revocations.body = lifted
      check('a list that no longer names it is taken', await waitFor(() => readCachedRevocations(userData)?.issued === Date.parse(JSON.parse(lifted).issued as string), 30_000))
      const restored = await askPrice(running, URL_OF_SITE)
      check(`and the feed answers again (${JSON.stringify(restored?.price)})`, restored?.price?.value?.price === '65000.00' && (await liveOf(running)).join() === PRINCIPAL)

      // 4. Another site is told nothing of it while the feed runs: the same null, the same sheet, and no handle to call.
      const third = await openSite(running, chrome, `${THIRD}/`, { inNewTab: true })
      const thirdFirst = await usePrice(running, `${THIRD}/`, true)
      check(`while the feed runs, another site is answered null as before (${JSON.stringify(thirdFirst)})`, thirdFirst?.handles?.[0] === null)
      const thirdSheet = await readQuestion(await waitMissingProviderSheet(running))
      check(`and its sheet is the one it had without the feed (${JSON.stringify(thirdSheet.options)})`, thirdSheet.options.join('|') === bare.options.join('|') && thirdSheet.picked === bare.picked)
      await answerQuestion(running, 'Cancel')
      await waitFor(async () => await questionGone(running))
      const refused = await askPrice(running, `${THIRD}/`)
      check(`its call of the price has no handle to go through (${JSON.stringify(refused?.price)})`, refused?.price?.error === 'no-handle')
      check('and the feed is still the only host', (await liveOf(running)).join() === PRINCIPAL)
      await closeTabOnly(chrome, third.tabId)

      // 5. Two tabs of the site: the feed answers while either is open, and its host exits after the last one is gone.
      const second = await openSite(running, chrome, URL_OF_SITE, { inNewTab: true })
      const both = await usePrice(running, URL_OF_SITE, false)
      check(`two pages of the site hold the feed's handle (${JSON.stringify(both?.handles)})`, both?.handles?.[0]?.code === PRICE)
      await closeTabOnly(chrome, second.tabId)
      const one = await askPrice(running, URL_OF_SITE)
      check(`with one tab closed the feed still answers (${JSON.stringify(one?.price)})`, one?.price?.value?.price === '65000.00' && (await liveOf(running)).join() === PRINCIPAL)
      const leftAt = Date.now()
      await openSite(running, chrome, `${OTHER}/`)
      const ended = await waitFor(async () => (await liveOf(running)).length === 0 && (await hostsOf(running)).length === 0, HOST_ENDS_MS)
      check(`and the host exits once the last page has gone (${String(Date.now() - leftAt)} ms)`, ended)
      await new Promise<void>((resolve) => { setTimeout(resolve, PAST_RESTART_MS) })
      check('and it stays gone past the supervisor\'s restart', (await liveOf(running)).length === 0 && (await hostsOf(running)).length === 0)
      check('with the site\'s files it ran from', !existsSync(bundlesOf(userData)))
      check('the choice is kept for the next visit', chosenSites(userData).join() === ORIGIN)

      // 6. The next visit answers from the remembered choice with no sheet.
      await openSite(running, chrome, URL_OF_SITE)
      const again = await usePrice(running, URL_OF_SITE, false)
      check(`the next visit is given the handle at once (${JSON.stringify(again?.handles)})`, again?.handles?.[0]?.code === PRICE && await questionGone(running))
      const next = await askPrice(running, URL_OF_SITE)
      check(`and the feed answers again (${JSON.stringify(next?.price)})`, next?.price?.value?.price === '65000.00' && (await liveOf(running)).join() === PRINCIPAL)

      // 7. Site info names it among what the site brings, with the code and where it runs.
      const popup = await openSiteInfo(running, chrome)
      await popup.click('#uses-summary')
      await popup.waitForSelector('#brings-list')
      const rows = await popup.locator('#brings-list .brings-row').evaluateAll((list) => list.map((each) => [each.querySelector('.brings-name')?.textContent ?? '', each.querySelector('.brings-type')?.textContent ?? '', each.querySelector('.brings-scope')?.textContent ?? '', each.querySelector('.brings-add')?.textContent ?? ''].join('|')))
      check(`the row names the feed, its code and where it runs, beside a node that is not marked (${JSON.stringify(rows)})`, rows.join('/') === 'Site price feed| · BTC_PRICE_0_1| · runs only on this site|Add to browser/Site Bitcoin node| · network node||Add to browser')
      const answering = await popup.locator(`.use-row[data-code="${PRICE}"] .use-provider`).allTextContents()
      check(`and its Uses row names the feed as what answers, never no provider (${JSON.stringify(answering)})`, answering.length === 1 && answering[0]?.startsWith('Site price feed (a hidden page of ') === true)
      await closeSiteInfo(running, popup)

      // 8. Clearing site data ends the host and clears what it stored: the feed starts again with nothing.
      const stored = await seam<{ remembered: string | null }>(running, 'call', PRINCIPAL, 'feedState')
      check(`the feed holds a value of its own while it runs (${JSON.stringify(stored)})`, typeof stored.remembered === 'string')
      const settings = await openSettings(running, chrome, '/sites')
      const settingsTab = await activeTabId(chrome)
      await clearData(settings, { siteData: true, siteSettings: false })
      check('clearing site data ends the host', await waitFor(async () => (await liveOf(running)).length === 0, HOST_ENDS_MS))
      check('and leaves the choice', chosenSites(userData).join() === ORIGIN)
      const restarted = await askPrice(running, URL_OF_SITE)
      const fresh = await seam<{ remembered: string | null }>(running, 'call', PRINCIPAL, 'feedState')
      check(`the next call starts a new host that holds nothing from the first (${JSON.stringify([restarted?.price?.value?.price, fresh])})`, restarted?.price?.value?.price === '65000.00' && fresh.remembered !== stored.remembered)

      // 9. Clearing site settings forgets the choice and ends the host; the site is asked again and offered its feed again.
      await closeTabOnly(chrome, settingsTab)
      const settingsAgain = await openSettings(running, chrome, '/sites')
      const settingsAgainTab = await activeTabId(chrome)
      await clearData(settingsAgain, { siteData: false, siteSettings: true })
      check('clearing site settings forgets the choice', await waitFor(() => chosenSites(userData).length === 0, 20_000))
      check('and ends the host', await waitFor(async () => (await liveOf(running)).length === 0, HOST_ENDS_MS))
      await closeTabOnly(chrome, settingsAgainTab)
      const forgotten = await usePrice(running, URL_OF_SITE, 'maybe')
      check(`the site is answered null again (${JSON.stringify(forgotten?.handles)})`, forgotten?.handles?.[0] === null)
      check('and nothing runs for it', (await liveOf(running)).length === 0)
      if (!await sheetShown(running, 8_000)) {
        // The site's grant for the code outlived the choice: switching the use off and asking again is how the person is asked once more.
        const uses = await openSiteInfo(running, chrome)
        await uses.click('#uses-summary')
        await uses.click(`.use-row[data-code="${PRICE}"] .switch`)
        await closeSiteInfo(running, uses)
        const asked = await usePrice(running, URL_OF_SITE, true)
        check(`once the use is switched off the site is asked again (${JSON.stringify(asked?.handles)})`, asked?.handles?.[0] === null)
      }
      const offered = await readQuestion(await waitMissingProviderSheet(running))
      check(`and is offered its own feed again (${JSON.stringify(offered.options)})`, offered.options[0] === OWN_ENTRY)
      await answerQuestion(running, 'Continue')
      check('chosen again', await waitFor(() => chosenSites(userData).join() === ORIGIN, 20_000))
      await usePrice(running, URL_OF_SITE, 'maybe')
      check('and it answers', (await askPrice(running, URL_OF_SITE))?.price?.value?.price === '65000.00' && (await liveOf(running)).join() === PRINCIPAL)

      // 10. Delete: with the site's tabs closed, the choice and the host go with the site's data.
      await openSite(running, chrome, `${OTHER}/`)
      check('the host exits with the last page', await waitFor(async () => (await liveOf(running)).length === 0, HOST_ENDS_MS))
      check('with the choice still there', chosenSites(userData).join() === ORIGIN)
      const apps = await openSettings(running, chrome, '/apps')
      const reply = await apps.evaluate(async (origin) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('web3siteData', { type: 'delete', origin }), ORIGIN)
      check(`Delete goes through, with nothing left undone (${JSON.stringify(reply)})`, (reply as { ok?: boolean, failed?: string[] }).ok === true)
      check('and the choice is forgotten', await waitFor(() => chosenSites(userData).length === 0, 20_000), JSON.stringify(chosenSites(userData)))
      check('no host runs, and nothing is in the registry', (await liveOf(running)).length === 0 && (await hostsOf(running)).length === 0 && installedRows(userData).length === 0)
      check('the shell opened no native message box', (await noNativeDialogs(running)).length === 0)
      void home
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
      await revocations?.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('[app:integration-on-the-fly-private] offers a site\'s own integration in a private window, runs it while the site is open, and writes nothing to the profile', async () => {
  await runPhase('on-the-fly-private', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[on-the-fly-private] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({
        site: await withDeclaredTree(onTheFlySiteFiles({ net: true })),
        other: await withDeclaredTree(onTheFlySiteFiles({ id: 'other.site.example', declare: [] }))
      }, {})
      // A private session adds no packet, and the name of a site is read by a packet's resolver and its files by a packet's reader, which a private window uses only when they are allowed there: the profile it
      // runs on is one a normal session started first, with every resolver and reader the build adds allowed and the prices node switched off so that nothing answers the price code until the site's own feed does.
      const normal = await launchPhase(rig, { names: { [SITE]: 'site', 'othersite.eth': 'other' } })
      await leavePricesUnprovided(normal)
      const kept = profileOf(normal)
      expect(await waitFor(async () => holdsReaders(kept), 90_000), 'the first start added a resolver of the names and a reader of the files they point at').toBe(true)
      await closeElectron(normal, { keepProfile: true })
      allowInPrivate(kept)
      app = await launchPhase(rig, { names: { [SITE]: 'site', 'othersite.eth': 'other' }, reuse: kept, args: ['--orivon-private'] })
      const running = app
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      const profile = profileOf(app)
      const privateData = await userDataOf(app)
      await openSite(running, chrome, URL_OF_SITE, { firstVisit: true })

      const first = await usePrice(running, URL_OF_SITE, true)
      check(`the site is answered null at first (${JSON.stringify(first)})`, first?.handles?.[0] === null)
      const said = await readQuestion(await waitMissingProviderSheet(running))
      check(`its own feed is offered and selected, and there is no Explore (${JSON.stringify(said.options)})`, said.options.join('|') === `${OWN_ENTRY}|Not now` && said.picked === OWN_ENTRY)
      check(`the sheet says integrations cannot be added here (${said.message})`, said.message === 'Integrations cannot be added in a private window.')
      await answerQuestion(running, 'Continue')

      const held = await usePrice(running, URL_OF_SITE, false)
      check(`the next call is given the handle (${JSON.stringify(held?.handles)})`, held?.handles?.[0]?.code === PRICE)
      const answered = await askPrice(running, URL_OF_SITE)
      check(`and the feed answers (${JSON.stringify(answered?.price)})`, answered?.price?.value?.price === '65000.00' && (await liveOf(running)).join() === PRINCIPAL)
      const hosts = await hostsOf(running)
      check(`the host's session is in memory (${JSON.stringify(hosts)})`, hosts.length === 1 && hosts[0]?.storagePath === null)

      check('the private window keeps no file of the choice', !existsSync(choicesFile(privateData)))
      check('and the profile holds no trace of it', !existsSync(choicesFile(profile)) && !existsSync(join(profile, 'integrations', 'on-the-fly-bundles')))

      const popup = await openSiteInfo(running, chrome)
      await popup.click('#uses-summary')
      await popup.waitForSelector('#brings-list')
      const row = popup.locator('#brings-list .brings-row').first()
      check('site info says the feed runs only on this site and cannot be added here',
        (await row.locator('.brings-scope').textContent()) === ' · runs only on this site' && await row.locator('.brings-add').count() === 0 && (await row.locator('.brings-private').textContent()) === 'Not available in a private window')
      await closeSiteInfo(running, popup)

      await openSite(running, chrome, `${OTHER}/`)
      check('the host exits with the last page', await waitFor(async () => (await liveOf(running)).length === 0, HOST_ENDS_MS))
      check('the profile still holds no trace of it', !existsSync(choicesFile(profile)) && !existsSync(join(profile, 'integrations', 'on-the-fly-bundles')))
      check('the shell opened no native message box', (await noNativeDialogs(running)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)
