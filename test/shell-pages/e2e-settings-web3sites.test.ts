// Settings > Web3sites end to end: the two lists ("Kept offline", "Using permissions"), a row with its icon, name and
// domain, the panel it opens onto, and what a row keeps while the page is drawn again. A site that holds a permission
// is made with the test seam's grant; a site kept offline is a Web3site whose bundle the profile holds, kept with its grants
// as an allowed first visit leaves it, at an address a protocol serves (so it runs in the session websites run in, as a site kept by a
// visit does) and visited once before the page is opened.
import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, launchElectron, mainOutput } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { runCommand } from '../support/auth-support.js'
import { seedFixtureProtocol } from '../integrations/seed-support.js'
import { findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { openWeb3site } from '../support/web3sites-support.js'
import { devGrant, grantRequest, keepSiteOffline, keptSiteFiles, manifestOf, openSettings } from '../support/web3sites-kept-support.js'
import type { Grant } from '../../src/contracts/index.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const TEST_TIMEOUT_MS = 240_000

async function launched (options: { env?: Record<string, string>, seedProfile?: (dir: string) => void } = {}): Promise<{ app: ElectronApplication, chrome: Page }> {
  const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], ...options })
  expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
  return { app, chrome: findChrome(app) }
}

async function devRevoke (app: ElectronApplication, origin: string, grantId: Grant['id']): Promise<void> {
  await app.evaluate(async (_electron, arg: { origin: string, grantId: Grant['id'] }) => {
    const hook = (globalThis as unknown as { __orivonDevRevoke?: (o: string, id: Grant['id']) => Promise<void> }).__orivonDevRevoke
    if (typeof hook !== 'function') throw new Error('the dev-revoke hook is not installed in this build')
    await hook(arg.origin, arg.grantId)
  }, { origin, grantId })
}

const siteOf = (page: Page, list: 'kept' | 'permissions', text: string): ReturnType<Page['locator']> =>
  page.locator(`.w3s-list[data-list="${list}"] li.w3s-site`, { hasText: text })

interface RowFit { nameInside: boolean, chevronInside: boolean, rowInsideList: boolean, nameCut: boolean, summaryWhole: boolean, widths: [number, number, number], pageScrolls: boolean, text: string | null }

/** How a row sits in its list, read in one evaluate so every figure belongs to the same layout. */
const measureRow = async (row: Locator): Promise<RowFit> => await row.locator('.w3s-toggle').evaluate((toggle) => {
  const box = toggle.getBoundingClientRect()
  const inside = (selector: string): boolean => { const r = (toggle.querySelector(selector) as HTMLElement).getBoundingClientRect(); return r.left >= box.left - 0.5 && r.right <= box.right + 0.5 }
  const name = toggle.querySelector('.w3s-name') as HTMLElement
  const pane = document.querySelector('main.content') as HTMLElement
  const list = toggle.closest('.w3s-list') as HTMLElement
  return { nameInside: inside('.w3s-name'), chevronInside: inside('.w3s-chevron'), rowInsideList: box.right <= list.getBoundingClientRect().right + 0.5, nameCut: name.scrollWidth > name.clientWidth, summaryWhole: (() => { const summary = toggle.querySelector('.w3s-summary') as HTMLElement; return summary.scrollWidth <= summary.clientWidth })(), widths: [name.scrollWidth, name.clientWidth, box.width] as [number, number, number], pageScrolls: pane.scrollWidth > pane.clientWidth, text: name.textContent }
})

it('lists a site that holds a permission with its name and domain, opens it onto its switch, keeps it open while the page is drawn again, and opens it from the keyboard', async () => {
  await runPhase('settings-web3sites-permissions', async (check) => {
    const { app, chrome } = await launched()
    try {
      const first = 'http://127.0.0.1:47611'
      const second = 'http://127.0.0.1:47612'
      const third = 'http://127.0.0.1:47613'
      const spoofed = 'http://127.0.0.1:47616'
      await devGrant(app, grantRequest(first, manifestOf('app.orivon.web3sites-e2e.first', 'Web3sites first fixture')))
      await devGrant(app, grantRequest(second, manifestOf('app.orivon.web3sites-e2e.second', 'uniswap.eth')))
      await devGrant(app, grantRequest(spoofed, manifestOf('app.orivon.web3sites-e2e.spoofed', 'uniswap.eth (official)')))
      const page = await openSettings(app, chrome, '/apps')
      await page.waitForSelector('li.w3s-site')

      // The groups, in order, with nothing under Kept offline.
      check('Kept offline comes before Using permissions', JSON.stringify((await page.locator('.group-label').allTextContents()).slice(0, 2)) === JSON.stringify(['Kept offline', 'Using permissions']))
      check('nothing is kept offline, and the list says so', (await page.locator('.w3s-list[data-list="kept"] .empty-state').textContent())?.includes('No Web3site is kept offline yet') === true && await page.locator('.w3s-list[data-list="kept"] li.w3s-site').count() === 0)

      // The site appears under Using permissions with its name over its domain and a summary of what it holds.
      const row = siteOf(page, 'permissions', 'Web3sites first fixture')
      await row.waitFor()
      check('the site is under Using permissions with its name', await row.locator('.w3s-name').textContent() === 'Web3sites first fixture')
      const domain = await row.locator('.w3s-domain').textContent()
      check(`it shows its domain under the name (${String(domain)})`, domain === 'http://127.0.0.1:47611')
      check('it says it holds 1 permission', await row.locator('.w3s-summary').textContent() === '1 permission')
      check('it is closed', await row.locator('.w3s-toggle').getAttribute('aria-expanded') === 'false' && await row.locator('.w3s-panel').count() === 0)
      const shownName = await siteOf(page, 'permissions', '127.0.0.1:47612').locator('.w3s-name').textContent()
      check(`a site that gives its address as its name shows the domain (${String(shownName)})`, shownName === 'http://127.0.0.1:47612')
      const spoofedName = await page.locator(`li.w3s-site[data-origin="${spoofed}"] .w3s-name`).textContent()
      check(`a site that puts another site's address in its name, with words around it, shows its own domain (${String(spoofedName)})`, spoofedName === 'http://127.0.0.1:47616')

      const open = await openWeb3site(page, 'Web3sites first fixture')
      const permission = open.locator('.perm[data-capability="tcp.connect"]')
      check('opened, it shows its switch on', await permission.locator('input').isChecked())
      await permission.locator('.switch').click()
      check('the switch goes off and the site stays in the list', await waitFor(async () => !(await permission.locator('input').isChecked())) && await open.locator('.w3s-summary').textContent() === 'No permissions')
      await permission.locator('.switch').click()
      check('the switch goes on again', await waitFor(async () => await permission.locator('input').isChecked()) && await open.locator('.w3s-summary').textContent() === '1 permission')

      // A grant changed elsewhere draws the page again; the open row stays open.
      const grantedThird = await devGrant(app, grantRequest(third, manifestOf('app.orivon.web3sites-e2e.third', 'Web3sites third fixture')))
      await page.locator(`li.w3s-site[data-origin="${third}"]`).waitFor()
      check('a site granted from elsewhere arrives and the open row stays open', await open.locator('.w3s-toggle').getAttribute('aria-expanded') === 'true' && await open.locator('.w3s-panel').isVisible())
      const openThird = await openWeb3site(page, 'Web3sites third fixture')
      await devRevoke(app, third, grantedThird.id)
      check('a grant taken away from elsewhere turns its switch off, and both open rows stay open', await waitFor(async () => !(await openThird.locator('.perm[data-capability="tcp.connect"] input').isChecked())) && await openThird.locator('.w3s-toggle').getAttribute('aria-expanded') === 'true' && await open.locator('.w3s-toggle').getAttribute('aria-expanded') === 'true')
      await open.locator('.w3s-toggle').click()
      check('a row closes with its toggle', await waitFor(async () => await open.locator('.w3s-panel').count() === 0))

      // Tab reaches a toggle, Enter opens it and opens it again to close, and Tab goes on into its panel.
      await page.getByRole('searchbox', { name: 'Search settings' }).focus()
      const onToggle = async (): Promise<boolean> => await page.evaluate(() => document.activeElement?.classList.contains('w3s-toggle') === true)
      let tabs = 0
      while (!(await onToggle()) && tabs < 80) { await page.keyboard.press('Tab'); tabs += 1 }
      check(`Tab reaches a toggle (after ${String(tabs)} presses)`, await onToggle())
      const origin = await page.evaluate(() => document.activeElement?.closest('li.w3s-site')?.getAttribute('data-origin') ?? '')
      const keyed = page.locator(`li.w3s-site[data-origin="${origin}"]`)
      await page.keyboard.press('Enter')
      check('Enter opens the row', await waitFor(async () => await keyed.locator('.w3s-toggle').getAttribute('aria-expanded') === 'true' && await keyed.locator('.w3s-panel').count() === 1))
      check('the same toggle keeps the keyboard through the redraw', await page.evaluate((o) => document.activeElement?.closest('li.w3s-site')?.getAttribute('data-origin') === o && document.activeElement?.classList.contains('w3s-toggle') === true, origin))
      await page.keyboard.press('Tab')
      check('Tab goes on into the open panel', await page.evaluate(() => document.activeElement?.closest('.w3s-panel') !== null))
      await keyed.locator('.w3s-toggle').focus()
      await page.keyboard.press('Enter')
      check('Enter closes it again', await waitFor(async () => await keyed.locator('.w3s-panel').count() === 0))

      // The word "apps" reaches the section.
      await page.fill('input[type=search]', 'apps')
      const hit = page.locator('.hit', { hasText: 'Loaded from the network' })
      check('searching "apps" finds the Web3sites section', await waitFor(async () => await hit.count() === 1) && await hit.locator('.hit-section').textContent() === 'Web3sites')
      check('the shell logged no uncaught exception', !mainOutput(app).includes('uncaught exception'))
    } finally {
      await closeElectron(app)
    }
  })
}, TEST_TIMEOUT_MS)

it('cuts a long name with an ellipsis inside its row, leaves a short name whole, and does not widen the list', async () => {
  await runPhase('settings-web3sites-long-names', async (check) => {
    const { app, chrome } = await launched()
    try {
      const origin = 'http://127.0.0.1:47614'
      const name = `Web3sites long name fixture ${'with a great many words '.repeat(24)}`.trim()
      await devGrant(app, grantRequest(origin, manifestOf('app.orivon.web3sites-e2e.long', name)))
      await devGrant(app, grantRequest('http://127.0.0.1:47615', manifestOf('app.orivon.web3sites-e2e.short', 'Short fixture')))
      const page = await openSettings(app, chrome, '/apps')
      const row = page.locator(`li.w3s-site[data-origin="${origin}"]`)
      await row.waitFor()
      // A row that is in the page may not be laid out yet on a loaded machine, or may be drawn again between two reads: each read
      // is taken whole, and the one that counts is the first with a width.
      const measured: { fit?: RowFit } = {}
      const laidOut = await waitFor(async () => {
        try { measured.fit = await measureRow(row) } catch { return false }
        return measured.fit.widths[1] > 0 && measured.fit.widths[2] > 0
      })
      check('the row has been laid out', laidOut)
      const { fit } = measured
      if (fit === undefined) throw new Error('the long name row could not be measured')
      check(`the long name is cut with an ellipsis inside the row and the summary stays whole (${JSON.stringify({ ...fit, text: undefined })})`, fit.nameInside && fit.chevronInside && fit.rowInsideList && fit.nameCut && fit.summaryWhole && !fit.pageScrolls)
      check('the whole long name is still in the row, as text', fit.text === name)
      const short = await page.locator('li.w3s-site', { hasText: 'Short fixture' }).locator('.w3s-name').evaluate((el) => el.scrollWidth > el.clientWidth)
      check('a short name is not cut', !short)
    } finally {
      await closeElectron(app)
    }
  })
}, TEST_TIMEOUT_MS)

it('lists the sites kept offline with their version, a site that never held a permission as No permissions, a site whose only permission is switched off, and a long version cut with the whole text in its title', async () => {
  await runPhase('settings-web3sites-kept-offline', async (check) => {
    const longVersion = `1.4.0-beta.2.${'20261026.'.repeat(10)}abcdef`
    const longName = `Kept long ${'name with many words '.repeat(7)}`.trim()
    // Sites a protocol serves: an app kept there runs where websites run.
    const originOf = (key: string): string => `https://${key}.fixproto.orivon`
    const sites = {
      alpha: keptSiteFiles('web3sites.e2e.alpha', 'Kept alpha site', '1.0.0+build.7'),
      bare: keptSiteFiles('web3sites.e2e.bare', 'Kept bare site', '2.1.0'),
      long: keptSiteFiles('web3sites.e2e.long', longName, longVersion),
      silent: keptSiteFiles('web3sites.e2e.silent', 'Kept silent site', '3.0.0', {})
    }
    let app: ElectronApplication | undefined
    try {
      const started = await launched({ seedProfile: seedFixtureProtocol })
      app = started.app
      const running = app
      const chrome = started.chrome
      for (const [key, files] of Object.entries(sites)) await keepSiteOffline(running, originOf(key), files)
      // Alpha is visited once, so history holds the visit before the page is drawn: a site that has been opened and left no icon still wears a mark.
      await runCommand(chrome, 'tab.new')
      await clickAddressBarRetrying(chrome, `${originOf('alpha')}/`)
      check('alpha ran from its kept copy in a tab of its own', await waitFor(async () => await running.evaluate(({ webContents }, prefix: string) => webContents.getAllWebContents().some((contents) => !contents.isDestroyed() && contents.getURL().startsWith(prefix) && !contents.isLoading()), originOf('alpha')), 60_000))
      const page = await openSettings(running, chrome, '/apps')
      await page.waitForSelector('li.w3s-site')

      const kept = page.locator('.w3s-list[data-list="kept"] li.w3s-site')
      check('four sites are under Kept offline, by name', JSON.stringify(await kept.locator('.w3s-name').allTextContents()) === JSON.stringify(['Kept alpha site', 'Kept bare site', longName, 'Kept silent site']), JSON.stringify(await kept.locator('.w3s-name').allTextContents()))
      check('none is under Using permissions, and that list says so', await page.locator('.w3s-list[data-list="permissions"] li.w3s-site').count() === 0 && (await page.locator('.w3s-list[data-list="permissions"] .empty-state').textContent())?.includes('No other Web3site uses permissions') === true)

      // The version and what it holds, in the summary.
      const alpha = siteOf(page, 'kept', 'Kept alpha site')
      check('a kept site that holds a permission shows its version and its permission', await alpha.locator('.w3s-summary').textContent() === '1 permission · Version 1.0.0')
      check('it carries a mark in place of an icon, since the visit left none in history', await alpha.locator('span.mark.w3s-icon').count() === 1 && await alpha.locator('img.w3s-icon').count() === 0)
      const panel = (await openWeb3site(page, 'Kept alpha site')).locator('.w3s-panel')
      check('its panel says since when it is kept, and at which version', /^Kept offline since .+, version 1\.0\.0\.$/.test((await panel.locator('.w3s-kept').textContent()) ?? ''))
      check('its panel says what it keeps', ((await panel.locator('.w3s-stored').textContent()) ?? '').startsWith('Keeps '))

      // A site that declares no capability is kept with no grant: it is listed from the kept bundle alone, under its own name
      // rather than its address.
      const silent = siteOf(page, 'kept', 'Kept silent site')
      check('a site that declares no capability is under Kept offline with its name, not its address', await silent.locator('.w3s-name').textContent() === 'Kept silent site')
      check('it shows its version and No permissions', await silent.locator('.w3s-summary').textContent() === 'No permissions · Version 3.0.0')
      const silentPanel = (await openWeb3site(page, 'Kept silent site')).locator('.w3s-panel')
      check('its panel says since when it is kept, and at which version', /^Kept offline since .+, version 3\.0\.0\.$/.test((await silentPanel.locator('.w3s-kept').textContent()) ?? ''))

      // A kept site stays listed after its only permission is switched off.
      const bare = await openWeb3site(page, 'Kept bare site')
      await bare.locator('.perm[data-capability="fs"] .switch').click()
      check('the row stays under Kept offline, as No permissions, after its only permission is switched off', await waitFor(async () => (await siteOf(page, 'kept', 'Kept bare site').locator('.w3s-summary').textContent()) === 'No permissions · Version 2.1.0'))
      check('the other kept site keeps its permission', await alpha.locator('.w3s-summary').textContent() === '1 permission · Version 1.0.0')

      // A long version gives way: the summary is cut, the name keeps its place, and the title holds the whole summary.
      const long = siteOf(page, 'kept', 'Kept long')
      const summary = await long.locator('.w3s-summary').evaluate((el) => ({ text: el.textContent, title: el.getAttribute('title'), cut: el.scrollWidth > el.clientWidth, rowInsideList: (el.closest('li.w3s-site') as HTMLElement).getBoundingClientRect().right <= (el.closest('.w3s-list') as HTMLElement).getBoundingClientRect().right + 0.5, pageScrolls: (document.querySelector('main.content') as HTMLElement).scrollWidth > (document.querySelector('main.content') as HTMLElement).clientWidth }))
      check(`the long summary is cut, whole in its title, and the row stays inside its list without the page scrolling sideways (${JSON.stringify({ ...summary, text: undefined, title: undefined })})`, summary.cut && summary.title === summary.text && summary.text === `1 permission · Version ${longVersion}` && summary.rowInsideList && !summary.pageScrolls)
      check('the short name beside a short summary is whole', await alpha.locator('.w3s-name').evaluate((el) => el.scrollWidth <= el.clientWidth))
      check('the shell logged no uncaught exception', !mainOutput(running).includes('uncaught exception'))
    } finally {
      if (app !== undefined) await closeElectronApp(app)
    }
  })
}, TEST_TIMEOUT_MS * 2)
