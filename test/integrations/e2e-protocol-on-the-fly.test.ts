// A protocol a site brings for the pages it opens, in the real shell, with nothing added to the browser. The site of
// test/apps/integrations/fixture-protocol/ declares its protocol for `fixproto://` with `onTheFly`; a link in its page to `fixproto://hello/`
// asks once ("Open fixproto:// addresses with ... from <site>?"), and the answer opens the address in a tab beside the site's own:
//   - the page the site's integration serves loads, and a second link of the site's page opens beside it without asking again;
//   - the same address typed in a tab the site did not open is a page that says the scheme opens only from the site, with an Add to browser button;
//   - closing the site ends it: the pages of the scheme say that no integration serves it, and the choice stays, so the next visit asks nothing;
//   - Add to browser asks the ordinary install question only for a click or a key of the person's, never for a script that sets the fragment,
//     and what it adds keeps the scheme served once the site is closed.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-protocol-on-the-fly.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { runCommand, shoot } from '../support/auth-support.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { ABSENCE_SETTLE_MS, findChrome, tabIds, tabViews, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab } from '../support/web3site-data-support.js'
import { launchPhase, profileOf, runsAsApp, startRig, ownedByPublisher } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { NAME_A, ORIGIN_OTF, protocolRows, SITE_OTF, siteWordsInBar } from './protocol-support.js'
import { readPage, shownPage } from './protocol-serving-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 8 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 4 + 900_000
const LINKS = `${ORIGIN_OTF}/links.html`
const HELLO = 'https://hello.fixproto.orivon'
const UNCLAIMED_WORDS = 'No integration serves fixproto:// addresses.'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const choicesFile = (dir: string): string => join(dir, 'integrations', 'on-the-fly.json')
const chosenIn = (dir: string): string[] => existsSync(choicesFile(dir)) ? Object.keys((JSON.parse(readFileSync(choicesFile(dir), 'utf8')) as { sites?: Record<string, unknown> }).sites ?? {}) : []

/** The view of a tab whose document has this title, once one does. */
async function viewTitled (app: ElectronApplication, chrome: Page, title: string, timeoutMs = 30_000): Promise<Page | undefined> {
  let found: Page | undefined
  await waitFor(async () => {
    for (const view of tabViews(app, chrome) as Page[]) {
      if (view.isClosed()) continue
      const shown = await view.title().catch(() => undefined)
      if (shown === title) { found = view; return true }
    }
    return false
  }, timeoutMs)
  return found
}

/** Closes a tab and waits for the strip to lose it. The integration the person added keeps its host (and so a page at the site's origin) after its site is gone, which `closeSiteTab` takes for a tab left open. */
async function closeTab (chrome: Page, tabId: string): Promise<boolean> {
  const before = (await tabIds(chrome)).length
  await chrome.evaluate((id) => { (window as unknown as { orivonShell: { closeTab: (id: string) => void } }).orivonShell.closeTab(id) }, tabId)
  return await waitFor(async () => (await tabIds(chrome)).length === before - 1, 15_000)
}

/** Reloads `view` until its page says `words`, which it does once the integration that served it is no longer there to. */
async function saysOnReload (view: Page, words: string): Promise<boolean> {
  return await waitFor(async () => {
    await view.reload({ waitUntil: 'load' })
    return (await readPage(view)).text.includes(words)
  }, 30_000)
}

it('[app:protocol-on-the-fly-scoped-to-the-pages-a-site-opens] a protocol a site brings serves its scheme for the pages the site opens while it is open, after one question, and is the browser\'s once added', async () => {
  await runPhase('protocol-on-the-fly', async (record) => {
    // Each result is said as it is known, so a step that ends the run early still shows what the steps before it found.
    const check = (name: string, pass: boolean): void => { console.log(`[check] ${pass ? 'ok' : 'FAILED'}: ${name}`); record(name, pass) }
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({ otf: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.otf.example', protocolId: 'fix', protocolName: NAME_A, onTheFly: true })) }, {})
      app = await launchPhase(rig, { names: { [SITE_OTF]: 'otf' }, owners: ownedByPublisher(SITE_OTF) })
      const running = app
      const chrome = findChrome(app) as Page
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      // ---- 1. a link in the site's page: one question, and the address opens in a tab beside the site's ----
      await clickAddressBarRetrying(chrome, LINKS)
      // The tab reloads as the app once the site is let in, and the page that was there is replaced: the view to click in is the one that runs as the app.
      const open = async (): Promise<Page | undefined> => {
        let view: Page | undefined
        await waitFor(async () => {
          if (!(await runsAsApp(running, LINKS))) return false
          view = (tabViews(running, chrome) as Page[]).find((candidate) => !candidate.isClosed() && candidate.url() === LINKS)
          return view !== undefined
        }, 90_000)
        return view
      }
      const links = await open()
      check('the site\'s page is open', links !== undefined)
      if (links === undefined) return
      await links.waitForLoadState('load')
      const siteTab = await activeTabId(chrome)
      // The sheets and the pages of the scheme write the site the way the address bar writes it for its own tab.
      const siteWords = await siteWordsInBar(chrome, SITE_OTF)
      check(`the address bar writes the site by its name (${siteWords})`, siteWords.endsWith(SITE_OTF))
      if (!siteWords.endsWith(SITE_OTF)) return
      const onlyFrom = `fixproto:// opens only from ${siteWords}`
      const tabsBefore = (await tabIds(chrome)).length
      await links.click('#hello', { noWaitAfter: true })
      const sheet = await waitQuestion(app, 60_000)
      const said = await readQuestion(sheet)
      check(`the sheet asks to open the scheme's addresses with the site's integration, only for its pages (${JSON.stringify(said)})`, said.message === `Open fixproto:// addresses with ${NAME_A} from ${siteWords}?` && said.detail === `Only for pages opened from ${siteWords}, while it is open.` && said.origin === siteWords && said.buttons.join('|') === 'Cancel|Open')
      await shoot(app, chrome, sheet, 'protocol-on-the-fly-sheet')
      await answerQuestion(app, 'Open')

      const typed = await waitForTab(chrome, { address: 'fixproto://hello/' }, 60_000)
      const hello = await shownPage(app, chrome, `${HELLO}/`, 60_000)
      check(`the address opens in a tab beside the site's, shown as written (${JSON.stringify([typed.info, hello?.title])})`, typed.ok && hello?.title === 'hello' && hello.text.includes('Hello from fixproto.') && (await tabIds(chrome)).length === tabsBefore + 1)
      // The choice is written a moment after it is made, so it is waited for, not read once.
      const keptNow = await waitFor(() => chosenIn(userData).includes(ORIGIN_OTF), 15_000)
      check(`the choice is kept for the site (${JSON.stringify(chosenIn(userData))})`, keptNow)
      check('the site\'s own tab is where it was', (tabViews(app, chrome) as Page[]).some((view) => view.url() === LINKS) && (await tabIds(chrome)).includes(siteTab))
      check('nothing was added to the browser', protocolRows(userData).length === 0)

      // ---- 2. a second link of the site's page, with the scheme served: beside again, with no question ----
      await chrome.evaluate((id) => { (window as unknown as { orivonShell: { activateTab: (id: string) => void } }).orivonShell.activateTab(id) }, siteTab)
      await links.click('#page', { noWaitAfter: true })
      const second = await shownPage(app, chrome, `${HELLO}/page`, 60_000)
      check(`it opens beside, with no question and no other program asked (${JSON.stringify(second?.title)})`, second !== undefined && second.title !== '' && await questionGone(app))
      check('and the site\'s own tab still holds its page', links.url() === LINKS)

      // ---- 3. the same address typed in a tab the site did not open: the scheme opens only from the site ----
      await runCommand(chrome, 'tab.new')
      await clickAddressBarRetrying(chrome, 'fixproto://hello/')
      const only = await viewTitled(app, chrome, onlyFrom)
      const onlyPage = only === undefined ? undefined : await readPage(only)
      check(`it says the scheme opens only from the site, and offers Add to browser (${JSON.stringify(onlyPage)})`, onlyPage !== undefined && onlyPage.text.includes(onlyFrom) && (await only?.locator('#add-to-browser').count()) === 1)
      if (only !== undefined) await shoot(app, chrome, only, 'protocol-on-the-fly-only-from')

      // ---- 4. the site closed: the scheme is nobody's again, and the choice stays ----
      await closeSiteTab(app, chrome, siteTab, ORIGIN_OTF)
      const helloView = (tabViews(app, chrome) as Page[]).find((view) => view.url() === `${HELLO}/`)
      check('the pages of the scheme say that no integration serves it', helloView !== undefined && await saysOnReload(helloView, UNCLAIMED_WORDS))
      check(`the choice stays (${JSON.stringify(chosenIn(userData))})`, chosenIn(userData).includes(ORIGIN_OTF))

      // ---- 5. the site again: its link asks nothing, since the choice was kept ----
      await clickAddressBarRetrying(chrome, LINKS)
      const again = await open()
      await again?.waitForLoadState('load')
      const siteAgainTab = await activeTabId(chrome)
      await again?.click('#hello', { noWaitAfter: true })
      const servedAgain = await waitFor(async () => (await viewTitled(running, chrome, 'hello', 3_000)) !== undefined, 60_000)
      check('the link opens the page of the scheme again, with no question', servedAgain && await questionGone(app))

      // ---- 6. a tab the site did not open presses Add to browser: the ordinary question, then the page ----
      await runCommand(chrome, 'tab.new')
      await clickAddressBarRetrying(chrome, 'fixproto://hello/')
      const onlyAgain = await viewTitled(app, chrome, onlyFrom)
      // A script that sets the fragment is no press: the question needs a click or a key of the person's in that tab.
      await onlyAgain?.evaluate(() => { location.hash = 'orivon-add-to-browser'; history.replaceState(null, '', location.pathname + location.search) })
      await new Promise((resolve) => { setTimeout(resolve, ABSENCE_SETTLE_MS) })
      check('a script that sets the Add to browser fragment raises no question and adds nothing', await questionGone(app) && protocolRows(userData).length === 0)
      await onlyAgain?.click('#add-to-browser', { noWaitAfter: true })
      await waitQuestion(app, 90_000)
      await answerQuestion(app, 'Add to browser')
      const added = await waitFor(() => JSON.stringify(protocolRows(userData)) === JSON.stringify([[NAME_A, 'fixproto', 'on']]), 90_000)
      check(`the protocol is added (${JSON.stringify(protocolRows(userData))})`, added)
      const loaded = await waitFor(async () => { const view = await viewTitled(running, chrome, 'hello', 3_000); return view !== undefined && (await readPage(view)).text.includes('Hello from fixproto.') }, 60_000)
      check('and the tab that pressed it loads the page', loaded)
      const forgotten = await waitFor(() => !chosenIn(userData).includes(ORIGIN_OTF), 15_000)
      check(`the site's own copy of the choice is forgotten (${JSON.stringify(chosenIn(userData))})`, forgotten)

      // ---- 7. the site closed again: the row the person added keeps the scheme served ----
      check('the site closes', await closeTab(chrome, siteAgainTab))
      const still = (tabViews(app, chrome) as Page[]).find((view) => view.url().startsWith(`${HELLO}/`))
      const stillServed = still !== undefined && await waitFor(async () => { await still.reload({ waitUntil: 'load' }); return (await readPage(still)).text.includes('Hello from fixproto.') }, 30_000)
      check('a page of the scheme still loads', stillServed)
      check('no native message box was opened', (await noNativeDialogs(running)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)
