// A search engine a site offers, in the real shell: it is added with one question, listed in Settings with the site it came from
// and no keyword, searched with once it is the default (the address bar, the engine named in the suggestions line), kept
// across a restart, and gone from the list when it is removed, the search then falling back to the first engine open. The
// offering site is the fixture of test/apps/integrations/score-site/ at a `.eth` name, which is also the site the engine
// searches; no real search engine is reached.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-search-provider.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { SITE_SEEDS } from '../../src/main/browsing/tests/shipped-engines.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { shippedEngines } from './shipped-engines-support.js'
import { delay, findChrome, popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { scoreSiteFiles } from '../apps/integrations/score-site/site.mjs'

const SITE = 'scoresite.eth'
const ORIGIN = `https://${SITE}`
const ENGINE_ID = `${ORIGIN}#search`
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 3 + 300_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Hook {
  readonly outcomes: Array<{ outcome: string, ids?: readonly string[] }>
  readonly removals: Array<{ ok: boolean }>
}

async function hookState (app: ElectronApplication): Promise<Hook> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return { outcomes: [...hook.outcomes], removals: [...hook.removals] } as Hook
  })
}

async function startInstall (app: ElectronApplication): Promise<void> {
  await app.evaluate((_, url) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
  }, `${ORIGIN}/`)
}

async function startRemoval (app: ElectronApplication): Promise<void> {
  await app.evaluate((_, id) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { remove: (id: string) => void } }).__orivonDevIntegrationInstall.remove(id as string)
  }, ENGINE_ID)
}

const overlayOf = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().includes('overlay=omnibox'))
const rowsOf = async (app: ElectronApplication): Promise<string[]> => await overlayOf(app)?.locator('.listbox-item').allInnerTexts() ?? []

async function typeInBar (chrome: Page, text: string): Promise<void> {
  await chrome.click('#address')
  await chrome.keyboard.press('ControlOrMeta+A')
  await chrome.keyboard.type(text, { delay: 25 })
}

/** The first row of the dropdown once it shows. */
async function firstRow (app: ElectronApplication): Promise<string> {
  expect(await waitFor(async () => (await popoverShown(app, 'overlay=omnibox')) && (await rowsOf(app)).length >= 1)).toBe(true)
  return (await rowsOf(app))[0] ?? ''
}

const tabUrls = async (app: ElectronApplication): Promise<string[]> =>
  await app.evaluate(({ webContents }) => webContents.getAllWebContents().map((contents) => contents.getURL()))

async function openSettings (app: ElectronApplication): Promise<Page> {
  await findChrome(app).evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/search') })
  expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://settings')))).toBe(true)
  const page = app.windows().find((w) => w.url().startsWith('orivon://settings')) as Page
  await page.waitForSelector('#row-search-engines .engine-item')
  return page
}

const itemNamed = (page: Page, name: string): ReturnType<Page['locator']> => page.locator('.engine-item', { has: page.locator('.engine-name', { hasText: new RegExp(`^${name}$`) }) })

it('adds a search engine from a site, lists it with its site, searches with it as the default, keeps it across a restart and drops it when removed', async () => {
  // The engines the build adds at a profile's first start, read from its packets: the last one the list ends with, and the first that searches the web, which is the default until the person picks another.
  const shipped = await shippedEngines()
  const lastShipped = shipped.at(-1)
  const webShipped = shipped.filter((engine) => engine.mode === 'web2')
  const webDefault = webShipped[0]
  if (lastShipped === undefined || webDefault === undefined) throw new Error('the build lists no search engine of the web')
  await runPhase('search-provider', async (check) => {
    const site = await withDeclaredTree(scoreSiteFiles({
      scoreAddress: 'ipfs://unused', feedUrl: 'ipfs://unused', declare: ['search'],
      searchUrl: `${ORIGIN}/?q=%s`, suggestUrl: `${ORIGIN}/suggest?q=%s`
    }))
    let rig: Awaited<ReturnType<typeof startRig>> | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({ v1: site }, {})
      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: ownedByPublisher(SITE) })
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      await startInstall(app)
      await waitQuestion(app, 90_000)
      await answerQuestion(app, 'Add to browser')
      expect(await waitFor(async () => (await hookState(app!)).outcomes.length === 1, 90_000)).toBe(true)
      check('the engine is added', (await hookState(app)).outcomes[0]?.outcome === 'installed')

      // Listed in Settings with the site it came from, and with neither a keyword nor a way to edit or remove it there.
      let settings = await openSettings(app)
      const names = await settings.locator('.engine-item .engine-name').allInnerTexts()
      const joined = names.indexOf('Site search')
      check(`it joins the engines Orivon ships, before the person's own (${JSON.stringify(names)})`, joined === names.indexOf(lastShipped.name) + 1 && webShipped.every((engine) => names.includes(engine.name)) && JSON.stringify(names.slice(joined + 1)) === JSON.stringify(SITE_SEEDS.map((seed) => seed.name)))
      const row = itemNamed(settings, 'Site search')
      check('it says which site it is from', (await row.locator('.engine-origin').innerText()) === `from ${ORIGIN}`)
      check('it has no keyword, no Edit and no Remove', (await row.locator('kbd, .engine-edit, .engine-remove').count()) === 0)
      check('the engines Orivon ships are still the default', (await itemNamed(settings, webDefault.name).locator('.badge.ok').count()) === 1)

      // Make default moves the badge, names the engine in the Web2 setting and the suggestions line, and the registry follows.
      await row.locator('.engine-default').click()
      check('the badge moves to it', await waitFor(async () => (await itemNamed(settings, 'Site search').locator('.badge.ok').count()) === 1))
      check('the Web2 engine is the one chosen', (await settings.locator('#row-search-engine select').inputValue()) === ENGINE_ID)
      check('it offers suggestions, and the line under the switch names it', !(await settings.locator('#row-search-suggestions input').isDisabled()) && (await settings.locator('#row-search-suggestions .row-help').innerText()).includes('Orivon sends what you type to Site search.'))

      // The registry marks the engine the address bar searches with, which is the Web2 default once that is the mode.
      await settings.locator('#row-search-mode select').selectOption('web2')
      check('the registry marks it as the default row', await waitFor(() => readInstalledEntries(userData).find((entry) => entry.id === ENGINE_ID)?.isDefault === true, 20_000))

      // The address bar searches with it.
      const chrome = findChrome(app)
      await typeInBar(chrome, 'hello world')
      check('the first row of the dropdown searches it', (await firstRow(app)).includes('Site search'))
      await chrome.keyboard.press('Enter')
      check('Enter loads its address with the text', await waitFor(async () => (await tabUrls(app!)).some((url) => url.startsWith(`${ORIGIN}/?q=hello+world`))))

      // Kept across a restart: the choice is read before the registry is up, and it is open once it is.
      await closeElectron(app, { keepProfile: true })
      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: ownedByPublisher(SITE), reuse: userData })
      await stubNativeDialogs(app)
      settings = await openSettings(app)
      check('after the restart it is still the default', (await itemNamed(settings, 'Site search').locator('.badge.ok').count()) === 1 && (await settings.locator('#row-search-engine select').inputValue()) === ENGINE_ID)
      await typeInBar(findChrome(app), 'again')
      check('and the address bar still searches it', (await firstRow(app)).includes('Site search'))

      // Removed, it leaves the list and the search falls back to the first engine open.
      await startRemoval(app)
      check('the removal succeeds', await waitFor(async () => (await hookState(app!)).removals[0]?.ok === true, 30_000))
      check('it leaves the list', await waitFor(async () => (await itemNamed(settings, 'Site search').count()) === 0))
      check('the first engine Orivon ships is the default again', await waitFor(async () => (await itemNamed(settings, webDefault.name).locator('.badge.ok').count()) === 1))
      check('the select shows it', (await settings.locator('#row-search-engine select').inputValue()) === webDefault.id)
      await typeInBar(findChrome(app), 'once more')
      await delay(300)
      check('the address bar searches it', (await firstRow(app)).includes(webDefault.name))
      check('the files hold nothing of the engine', !readInstalledEntries(userData).some((entry) => entry.id === ENGINE_ID))
      check('no native box was asked', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)
