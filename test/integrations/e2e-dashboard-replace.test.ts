// Replacing the new tab with a dashboard an integration offers, in the real shell. A site at a `.eth` name offers a dashboard; the
// person adds it, then chooses it on orivon://settings/integrations/type/dashboard, which asks once at the highest risk (the dashboard sees
// every integration that is installed) and takes a second press. A new tab then opens that site's page, with the ordinary
// preload and never the new tab's own, and the page reads the list of integrations through INTEGRATION_LIST_0_1. When its page
// does not load, the tab shows Orivon's new tab and says why, and Try again goes back to the page. A private window and a removed
// dashboard open Orivon's new tab. The site is the fixture of test/apps/integrations/dashboard-fixture/.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-dashboard-replace.test.ts
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { codeGrantStorageFor } from '../../src/broker/grants/node-code-grant-storage.js'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { delay, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, evaluateInShowing, runPhase } from '../support/e2e-helpers.js'
import { runCommand } from '../support/auth-support.js'
import { builtIn, CODE, describeBuiltIns, openIntegrations } from '../support/integrations-page-support.js'
import { launchShell } from '../support/qa-helpers.js'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { AWAY_ADDRESS, awaySiteFiles, dashboardSiteFiles } from '../apps/integrations/dashboard-fixture/site.mjs'

const SITE = 'dashsite.eth'
const ORIGIN = `https://${SITE}`
const PAGE = `${ORIGIN}/home.html`
const PLAIN_PAGE = `${PAGE}?ordinary-tab`
const AWAY_SITE = 'awaysite.eth'
const LIST = 'INTEGRATION_LIST_0_1'
const NEWTAB = '/newtab/'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 4 + 300_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Hook {
  readonly outcomes: Array<{ outcome: string, ids?: readonly string[] }>
  readonly removals: Array<{ ok: boolean, reason?: string }>
}

async function hookState (app: ElectronApplication): Promise<Hook> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return { outcomes: [...hook.outcomes], removals: [...hook.removals] } as Hook
  })
}

async function call (app: ElectronApplication, method: 'install' | 'remove', argument: string): Promise<void> {
  await app.evaluate((_, [name, value]) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: Record<string, (value: string) => void> }).__orivonDevIntegrationInstall[name as string]!(value as string)
  }, [method, argument] as const)
}

const bundleFolder = (userData: string): string => join(userData, 'integrations', 'bundles', originHash(ORIGIN))

function findFile (dir: string, name: string): string | undefined {
  if (!existsSync(dir)) return undefined
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      const inside = findFile(path, name)
      if (inside !== undefined) return inside
    } else if (entry.name === name) return path
  }
  return undefined
}

interface Listed { id: string, type: string, name: string, origin: string | null, builtIn: boolean, state: string }
interface Facts { orivon?: string, newTab?: string, list?: Listed[] | string, error?: string }

/** What the dashboard's page wrote about itself, once it has an answer. */
async function dashboardFacts (app: ElectronApplication, chrome: Page, address = PAGE): Promise<Facts | undefined> {
  const deadline = Date.now() + 60_000
  while (Date.now() < deadline) {
    try {
      const text = await evaluateInShowing(app, chrome, address, () => document.body.dataset['done'] === '1' ? document.getElementById('out')?.textContent ?? '' : null, 4_000)
      if (typeof text === 'string' && text !== '') return JSON.parse(text) as Facts
    } catch { /* the page is not up yet */ }
    await delay(200)
  }
  return undefined
}

/** The pages of Orivon's own new tab that are open, and the words of the banner on the one that shows it. */
const newTabPages = (app: ElectronApplication): Page[] => app.windows().filter((window) => window.url().includes(NEWTAB))

async function bannerWords (app: ElectronApplication): Promise<string | null> {
  for (const page of newTabPages(app)) {
    try {
      if (await page.locator('#dashboard-notice').isVisible()) return (await page.locator('#dashboard-notice-text').innerText()).trim()
    } catch { /* the page closed while it was read */ }
  }
  return null
}

const showsPage = (app: ElectronApplication): Promise<boolean> => app.evaluate(({ webContents }, page) =>
  webContents.getAllWebContents().some((contents) => !contents.isDestroyed() && contents.getURL() === page), PAGE)

const showsNewTab = (app: ElectronApplication): Promise<boolean> => app.evaluate(({ webContents }, part) =>
  webContents.getAllWebContents().some((contents) => !contents.isDestroyed() && contents.getURL().includes(part) && !contents.isLoading()), NEWTAB)

it('[app:dashboard-integration-gets-no-newtab-bridge] [app:integration-list-0-1-is-a-severe-grant] an integration dashboard replaces the new tab after a severe question, reads the list with the ordinary preload, falls back to Orivon\'s new tab with a reason, and is not opened in a private window', async () => {
  await runPhase('dashboard-replace', async (check) => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({ v1: await withDeclaredTree(dashboardSiteFiles({ version: '1.0.0' })), away: awaySiteFiles() }, {})
      app = await launchPhase(rig, { names: { [SITE]: 'v1', [AWAY_SITE]: 'away' }, owners: ownedByPublisher(SITE) })
      let chrome = findChrome(app) as Page
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      // ---- 1. add the dashboard; a new tab is still Orivon's own ----
      await call(app, 'install', `${ORIGIN}/`)
      await answerQuestion(app, 'Add to browser')
      expect(await waitFor(async () => (await hookState(app!)).outcomes.length === 1, 90_000)).toBe(true)
      const added = (await hookState(app)).outcomes[0]
      check(`the dashboard is added (${JSON.stringify(added)})`, added?.outcome === 'installed' && added.ids?.length === 1)
      check('a new tab is Orivon\'s own while it is not chosen', await waitFor(() => showsNewTab(app!), 20_000) && !(await showsPage(app)))

      // ---- 2. choose it: the question is at the highest risk, Not now changes nothing ----
      const page = await openIntegrations(app, chrome, '/type/dashboard')
      const radios = page.locator('input[name="dashboard-choice"]')
      check('both dashboards are offered', await waitFor(async () => await radios.count() === 2, 20_000))
      check('Orivon\'s own is the one in use', await radios.first().isChecked())
      const row = page.locator('.dashboard-choice-row', { hasText: 'Fixture dashboard' })
      await row.locator('input').check()
      // The registry can change while the person chooses (a health read ends, a row is added): main announces it and the page draws again, so the pick and Use come through that draw. A verdict that only changes a mark draws no row again, so a row added is the change here.
      const drawnBefore = await row.locator('input').elementHandle()
      await describeBuiltIns(app, [builtIn('Announced feed', 'network-node', CODE)])
      expect(await waitFor(() => drawnBefore!.evaluate((node) => !node.isConnected), 20_000)).toBe(true)
      const useButton = page.locator('[data-focus="dashboard:use"]')
      const afterDraw = { picked: await row.locator('input').isChecked(), useEnabled: await useButton.isEnabled() }
      check(`a draw main announced keeps the row picked and Use on (${JSON.stringify(afterDraw)})`, afterDraw.picked && afterDraw.useEnabled)
      await useButton.click()
      const asked = await waitQuestion(app)
      await asked.waitForSelector('.q:not(.arming)')
      const question = await readQuestion(asked)
      check(`the question names the site and what it would see (${question.title})`, question.title.includes(SITE) && /every integration/.test(question.title))
      await answerQuestion(app, 'Not now')
      check('the page says the dashboard stays as it was', await waitFor(async () => await page.getByText('stays as it was').isVisible().catch(() => false), 20_000))
      check('Not now grants nothing', (codeGrantStorageFor(userData, false).read(ORIGIN) ?? []).length === 0)
      check('and a new tab is still Orivon\'s own', !(await showsPage(app)))

      // The page drew itself again after the refusal: pick the row once more.
      await row.locator('input').check()
      await page.locator('[data-focus="dashboard:use"]').click()
      await answerQuestion(app, 'Use this dashboard')
      check('the code is granted to the site\'s origin', await waitFor(() => (codeGrantStorageFor(userData, false).read(ORIGIN) ?? []).some((grant) => grant.code === LIST && grant.group === 'read'), 20_000))
      // The page says so once main has changed the registry and made the dashboard's session ready; a new tab opened before opens Orivon's own.
      check('the page says the dashboard is chosen', await waitFor(async () => (await page.locator('p.visually-hidden[role="status"]').textContent().catch(() => '') ?? '').includes('is your dashboard'), 30_000))

      // ---- 3. a new tab opens the site's page, with the ordinary preload, and the page reads the list ----
      await runCommand(chrome, 'tab.new')
      const facts = await dashboardFacts(app, chrome)
      check(`the page ran and wrote what it found (${JSON.stringify(facts)})`, facts !== undefined)
      check('it has window.orivon and no orivonNewTab', facts?.orivon === 'object' && facts.newTab === 'undefined')
      const list = Array.isArray(facts?.list) ? facts.list : []
      check(`it read both dashboards: Orivon's own and the site's (${JSON.stringify(list.map((each) => each.name))})`, list.some((each) => each.builtIn && each.type === 'dashboard') && list.some((each) => each.origin === ORIGIN && each.type === 'dashboard' && each.state === 'on'))

      // The same page opened as an ordinary tab of the site: the site holds the grant, but this is not the dashboard, so the list is denied.
      await runCommand(chrome, 'tab.new')
      await clickAddressBarRetrying(chrome, PLAIN_PAGE)
      const plain = await dashboardFacts(app, chrome, PLAIN_PAGE)
      check(`an ordinary tab of the dashboard's site holds the grant and is still refused the list (${JSON.stringify(plain)})`, plain !== undefined && plain.list === undefined && plain.error === 'denied')
      await runCommand(chrome, 'tab.close')

      // A link of the page to another site leaves the sealed session: the tab moves to the session of that site and loads it.
      const clicked = await evaluateInShowing(app, chrome, PAGE, () => { document.getElementById('away')?.click(); return true }, 4_000)
      check('the link was clicked', clicked === true)
      check(`the other site loads in the same tab (${AWAY_ADDRESS})`, await waitFor(() => app!.evaluate(({ webContents }, address) =>
        webContents.getAllWebContents().some((contents) => !contents.isDestroyed() && contents.getURL() === address && !contents.isLoading() && contents.getTitle() === 'Away site'), AWAY_ADDRESS), 30_000))
      await runCommand(chrome, 'tab.new')
      check('a new tab opens the dashboard again', Boolean(await dashboardFacts(app, chrome)))

      // ---- 4. its page does not load: Orivon's new tab, with the reason; Try again goes back ----
      const home = findFile(bundleFolder(userData), 'home.html')
      check(`the page is kept in the pinned files (${String(home)})`, home !== undefined)
      if (home !== undefined) {
        renameSync(home, `${home}.away`)
        await runCommand(chrome, 'tab.new')
        check('Orivon\'s new tab is shown with the reason', await waitFor(async () => (await bannerWords(app!))?.includes(`could not load`) === true, 30_000))
        const words = await bannerWords(app)
        check(`it names the site and says what is shown (${String(words)})`, words !== null && words.includes(SITE) && words.includes('Showing Orivon\'s new tab'))
        renameSync(`${home}.away`, home)
        for (const each of newTabPages(app)) {
          if (await each.locator('#dashboard-notice').isVisible().catch(() => false)) {
            // The press replaces this very page with the dashboard's, so the click may end with the page gone: only a click that failed on a page still there is a failure.
            await each.locator('#dashboard-notice-again').click().catch((error: unknown) => { if (!each.isClosed()) throw error })
            break
          }
        }
        check('Try again opens the page', await waitFor(() => showsPage(app!), 30_000))
        const again = await dashboardFacts(app, chrome)
        check('and the page reads the list again', Array.isArray(again?.list))
      }

      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // ---- 5. a private window opens Orivon's new tab ----
      const privateWindow = await launchShell({ args: ['--orivon-private'], reuseProfile: userData })
      try {
        await runCommand(privateWindow.chrome, 'tab.new')
        check('a private window shows Orivon\'s new tab', await waitFor(() => showsNewTab(privateWindow.app), 30_000))
        await delay(1_000)
        check('and never the dashboard\'s page', !(await showsPage(privateWindow.app)))
      } finally {
        await closeElectron(privateWindow.app, { keepProfile: true })
      }

      // ---- 5b. allowed in private windows, the copy runs there and reads the list with no question ----
      const installedFile = join(userData, 'integrations', 'installed.json')
      const installed = JSON.parse(readFileSync(installedFile, 'utf8')) as { entries: Array<{ id: string, privateWindows?: boolean }> }
      for (const entry of installed.entries) if (entry.id === `${ORIGIN}#home`) entry.privateWindows = true
      writeFileSync(installedFile, JSON.stringify(installed))
      const allowedWindow = await launchShell({ args: ['--orivon-private'], reuseProfile: userData })
      try {
        await runCommand(allowedWindow.chrome, 'tab.new')
        const inPrivate = await dashboardFacts(allowedWindow.app, allowedWindow.chrome)
        check(`an allowed dashboard reads the list in a private window without a question (${JSON.stringify(inPrivate)})`, Array.isArray(inPrivate?.list))
      } finally {
        await closeElectron(allowedWindow.app, { keepProfile: true })
      }
      // The person took the list grant back from the site's info: an allowed dashboard comes back as Orivon's new tab, not with the grant given again.
      const kept = codeGrantStorageFor(userData, false).read(ORIGIN) ?? []
      codeGrantStorageFor(userData, false).write(ORIGIN, kept.filter((grant) => grant.code !== LIST))
      const takenBack = await launchShell({ args: ['--orivon-private'], reuseProfile: userData })
      try {
        await runCommand(takenBack.chrome, 'tab.new')
        check('an allowed dashboard whose list grant was taken back opens Orivon\'s new tab in a private window', await waitFor(() => showsNewTab(takenBack.app), 30_000))
        await delay(1_000)
        check('and never the dashboard\'s page', !(await showsPage(takenBack.app)))
      } finally {
        await closeElectron(takenBack.app, { keepProfile: true })
      }
      codeGrantStorageFor(userData, false).write(ORIGIN, kept)
      installed.entries = installed.entries.map((entry) => entry.id === `${ORIGIN}#home` ? { ...entry, privateWindows: false } : entry)
      writeFileSync(installedFile, JSON.stringify(installed))

      // ---- 6. the next normal launch keeps the choice; removing the dashboard returns Orivon's new tab, with no reason ----
      app = await launchPhase(rig, { names: { [SITE]: 'v1', [AWAY_SITE]: 'away' }, owners: ownedByPublisher(SITE), reuse: userData })
      chrome = findChrome(app) as Page
      await stubNativeDialogs(app)
      await runCommand(chrome, 'tab.new')
      const restored = await dashboardFacts(app, chrome)
      check('the dashboard is the one a new tab opens after a restart', Array.isArray(restored?.list))
      await call(app, 'remove', `${ORIGIN}#home`)
      expect(await waitFor(async () => (await hookState(app!)).removals.length === 1, 30_000)).toBe(true)
      check('removing it succeeds', (await hookState(app)).removals[0]?.ok === true)
      check('and the site loses the list grant it was chosen with', await waitFor(() => (codeGrantStorageFor(userData, false).read(ORIGIN) ?? []).every((grant) => grant.code !== LIST), 20_000))
      await runCommand(chrome, 'tab.new')
      check('a new tab is Orivon\'s own again', await waitFor(() => showsNewTab(app!), 20_000))
      check('and says nothing of a failure', (await bannerWords(app)) === null)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)
