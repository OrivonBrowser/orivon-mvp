// A tab reloaded, or sent to the same address again, while an `ipfs://` page's loading screen is up (the reload that follows a
// grant a site asked for) keeps drawing the load's steps: the ruler and the current step stay until the page is ready, and the
// plain screen of a title, an address and a sliding bar never comes back in between. Driven through the test seam's gateway with
// one file held back until the test lets it go, so the load lasts as long as the test needs.
import { afterAll, expect, it } from 'vitest'
import type { Page } from 'playwright'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, findChrome, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import { overlayShown, waitOverlay } from '../support/auth-support.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 8 + APP_CLOSE_RACE_MS + 120_000

const TITLE = 'reload fixture'
/** The page waits for `app.js` before its document is ready; with `?again` it waits for `late.js` as well. Its name is put together by the script, so a first visit neither asks for it nor reads it ahead. */
const PAGE = `<!doctype html><meta charset="utf-8"><title>${TITLE}</title><body>the page<script>if (location.search === '?again') document.write('<scr' + 'ipt src="' + ['late', 'js'].join('.') + '"><\\/scr' + 'ipt>')</script><script src="app.js"></script></body>`
const SITE = { 'index.html': PAGE, 'app.js': 'document.body.dataset.ran = "yes"', 'late.js': 'document.body.dataset.late = "yes"' }

interface Mode { readonly at: number, readonly mode: string, readonly stages: number, readonly by: string }

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Notes each time the screen's page changes between the plain view (`plain`) and the steps view (`steps`), with the time and what the ruler and the current step held. */
async function watchModes (screen: Page): Promise<void> {
  await screen.evaluate(() => {
    const column = document.querySelector('.loading-screen') as HTMLElement
    const modes: Mode[] = []
    ;(window as unknown as { __modes: Mode[] }).__modes = modes
    let last = ''
    const note = (): void => {
      const mode = column.dataset['mode'] ?? ''
      if (mode === last) return
      last = mode
      modes.push({ at: Date.now(), mode, stages: column.querySelectorAll('.loading-screen-stage').length, by: column.querySelector('.loading-screen-by')?.textContent ?? '' })
    }
    new MutationObserver(note).observe(column, { attributes: true, attributeFilter: ['data-mode'] })
    note()
  })
}

async function modesOf (screen: Page): Promise<Mode[]> {
  return await screen.evaluate(() => (window as unknown as { __modes: Mode[] }).__modes)
}

/** What the screen reads now, for a failure to say. */
async function reading (screen: Page): Promise<{ mode: string, stages: number, by: string }> {
  return await screen.evaluate(() => {
    const column = document.querySelector('.loading-screen') as HTMLElement
    return { mode: column.dataset['mode'] ?? '', stages: column.querySelectorAll('.loading-screen-stage').length, by: column.querySelector('.loading-screen-by')?.textContent ?? '' }
  })
}

/** Does `what` to the web contents of the tab that holds the page of `site`; the address it was found at, or null when none holds it. */
async function actOnTab (app: Awaited<ReturnType<typeof launchElectron>>, site: string, what: 'reload' | 'navigate'): Promise<string | null> {
  return await app.evaluate(({ webContents }, [id, action]) => {
    // The page being loaded is not the tab's address yet: until it commits, the tab reads the page it came from.
    const tab = webContents.getAllWebContents().find((contents) => !contents.isDestroyed() && (contents.getURL().includes(id!) || contents.getURL().includes('/newtab/')) && !contents.getURL().includes('overlay='))
    if (tab === undefined) return null
    const address = tab.getURL()
    if (action === 'reload') tab.reload()
    else void tab.loadURL(`https://ipfs.orivon/${id!}/`)
    return address
  }, [site, what] as const)
}

async function launchWith (gatewayUrl: string): Promise<Awaited<ReturnType<typeof launchElectron>>> {
  const app = await launchElectron({
    appPath: '.',
    args: [HERMETIC_RESOLVER],
    env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ...ipfsGatewayEnv(gatewayUrl), ORIVON_TEST_DOH: `${gatewayUrl}/dns-query` }
  })
  const listening = await waitFor(async () => await app.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
  if (!listening) throw new Error('the verifier host never reported listening')
  await waitFor(async () => await shellWindowCount(app) === 2)
  return app
}

const rulerReads = async (screen: Page): Promise<string> => (await screen.locator('.loading-screen-stage').evaluateAll((items) => items.map((item) => `${item.querySelector('.loading-screen-stage-name')?.textContent ?? ''} ${(item as HTMLElement).dataset['state'] ?? ''}`))).join()

type Gateway = Awaited<ReturnType<typeof startFixtureGateway>>

/** Starts the app over a fresh gateway of `SITE`, hands them to `run`, and stops both. */
async function withSite (run: (running: Awaited<ReturnType<typeof launchElectron>>, chrome: Page, site: string, gateway: Gateway) => Promise<void>): Promise<void> {
  const gateway = await startNamedGateway({ site: SITE })
  let app: Awaited<ReturnType<typeof launchElectron>> | undefined
  try {
    app = await launchWith(gateway.url)
    const chrome = findChrome(app)
    await waitForAddressBarStable(chrome)
    await run(app, chrome, gateway.roots['site']!, gateway)
  } finally {
    if (app !== undefined) await closeElectronApp(app)
    await gateway.close()
  }
}

/** What has to hold from the moment the tab is reloaded until the page is ready and the screen is gone. */
async function expectStepsKept (running: Awaited<ReturnType<typeof launchElectron>>, chrome: Page, screen: Page, site: string, reloadedAt: number, before: { mode: string }, check: (name: string, pass: boolean) => void, path = ''): Promise<void> {
  const loaded = await waitForTab(chrome, { address: `ipfs://${site}/${path}`, title: TITLE }, 60_000)
  check(`the page loaded (${JSON.stringify(loaded.info)})`, loaded.ok)
  const gone = await waitFor(async () => !await overlayShown(running, 'loading-screen'), 20_000)
  await delay(ABSENCE_SETTLE_MS)
  const modes = (await modesOf(screen)).filter((mode) => mode.at >= reloadedAt)
  check(`the screen read steps before the reload and never plain between it and the page being ready (${JSON.stringify({ before, modes })})`, before.mode === 'steps' && modes.every((mode) => mode.mode === 'steps'))
  check('the screen is gone once the page is ready, and stays gone', gone && !await overlayShown(running, 'loading-screen'))
}

it('keeps the load\'s steps on the screen when the tab is reloaded after the document was sent and before the page is ready', async () => {
  await runPhase('ipfs-loading-screen-reload-after-document', async (check) => {
    await withSite(async (running, chrome, site, gateway) => {
      const release = gateway.hold('site', 'app.js')
      await clickAddressBarRetrying(chrome, `ipfs://${site}`)
      const screen = await waitOverlay(running, 'loading-screen')
      await watchModes(screen)
      // The document is sent: the page waits for its script, and the screen says it is showing the page and which file it waits for.
      const showing = await waitFor(async () => (await screen.locator('.loading-screen-detail').textContent()) === 'Waiting for 1 of 1 file: /app.js', 30_000)
      check(`the screen reads that it is showing the page and waits for the held script (${JSON.stringify(await reading(screen))})`, showing)
      check('the row that serves the script is the one named', /^IPFS /.test(await screen.locator('.loading-screen-by').textContent() ?? ''))
      const before = await reading(screen)
      const reloadedAt = Date.now()
      check('the tab was found and reloaded', await actOnTab(running, site, 'reload') !== null)
      // The reloaded page waits for the script as well: the cover stays up until the script arrives.
      await delay(1_500)
      check(`the screen still draws the steps while the script is held (${JSON.stringify(await reading(screen))})`, (await reading(screen)).mode === 'steps')
      release()
      await expectStepsKept(running, chrome, screen, site, reloadedAt, before, check)
    })
  })
}, TEST_TIMEOUT_MS)

it('keeps the load\'s steps on the screen when the tab is sent to the same address while the page\'s document is being fetched', async () => {
  await runPhase('ipfs-loading-screen-reload-while-fetching', async (check) => {
    await withSite(async (running, chrome, site, gateway) => {
      const release = gateway.hold('site', 'index.html')
      await clickAddressBarRetrying(chrome, `ipfs://${site}`)
      const screen = await waitOverlay(running, 'loading-screen')
      await watchModes(screen)
      const ruled = await waitFor(async () => (await rulerReads(screen)).includes('Page current'), 30_000)
      check(`the ruler reads the page stage as current (${await rulerReads(screen)})`, ruled)
      const before = await reading(screen)
      const reloadedAt = Date.now()
      check('the tab was found and sent to the address again', await actOnTab(running, site, 'navigate') !== null)
      // The tab leaves for the address again while its document is held: the steps stay until the new navigation's own load reports.
      await delay(1_500)
      check(`the screen still draws the steps while the document is held (${JSON.stringify(await reading(screen))})`, (await reading(screen)).mode === 'steps')
      release()
      await expectStepsKept(running, chrome, screen, site, reloadedAt, before, check)
    })
  })
}, TEST_TIMEOUT_MS)

it('keeps the load\'s steps on the screen when a site loaded before is reloaded while it is covered', async () => {
  await runPhase('ipfs-loading-screen-reload-kept-site', async (check) => {
    await withSite(async (running, chrome, site, gateway) => {
      // The first visit, to the end; then the person goes elsewhere.
      await clickAddressBarRetrying(chrome, `ipfs://${site}`)
      const first = await waitForTab(chrome, { address: `ipfs://${site}/`, title: TITLE }, 60_000)
      check(`the first visit loaded (${JSON.stringify(first.info)})`, first.ok)
      const late = gateway.blockOf('site', 'late.js')
      // Asserted at once: with the file already read, no screen ever shows and the wait for it says nothing of why.
      expect(gateway.requests.filter((request) => request.includes(late)), 'the first visit asked for late.js neither as the page nor ahead of it').toEqual([])
      await clickAddressBarRetrying(chrome, 'orivon://settings')
      // The second visit asks for a file the first never did, so the page is covered again although the site is kept.
      const release = gateway.hold('site', 'late.js')
      await clickAddressBarRetrying(chrome, `ipfs://${site}/?again`)
      const screen = await waitOverlay(running, 'loading-screen')
      await watchModes(screen)
      const showing = await waitFor(async () => (await rulerReads(screen)).length > 0, 30_000)
      check(`the screen draws the steps of the second visit (${JSON.stringify(await reading(screen))})`, showing)
      const before = await reading(screen)
      const reloadedAt = Date.now()
      check('the tab was found and reloaded', await actOnTab(running, site, 'reload') !== null)
      await delay(1_500)
      check(`the screen still draws the steps while the script is held (${JSON.stringify(await reading(screen))})`, (await reading(screen)).mode === 'steps')
      release()
      await expectStepsKept(running, chrome, screen, site, reloadedAt, before, check, '?again')
    })
  })
}, TEST_TIMEOUT_MS)
