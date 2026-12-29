// "Open GUI" on a package of Settings > Integrations: pressing it on the shelf, in "See all packages" and on a package's Info page opens that package's GUI page
// (`orivon://integrations/GUI/<name>`) in a page of its own, and Settings stays where it was. The link is drawn inside the Settings page, so what a press on it does
// is the guard of an internal page's own navigation, not the page's script. And the wheel over the shelf of packages: a vertical turn moves the shelf sideways and
// the page not at all, while the same turn elsewhere on the page scrolls it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-integrations-open-gui.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { addSite, packageSiteFiles, packagePage } from '../support/package-gui-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const guiOf = (name: string): string => `orivon://integrations/GUI/${name}`

/** Two sites that each offer a package with a page of its own (a fixture protocol, a manifest naming the page), so each package has its GUI and the page that opened is told from the one before. */
const FIRST = { site: 'pkgopena.eth', name: 'com.example.opena', title: 'Opena', scheme: 'fixopena' }
const SECOND = { site: 'pkgopenb.eth', name: 'com.example.openb', title: 'Openb', scheme: 'fixopenb' }

/** The shell with both packages added through the one question an install asks, on the rig that serves their sites. */
async function launchedWithPackages (): Promise<{ app: ElectronApplication, chrome: Page, close: () => Promise<void> }> {
  const rig = await startRig({
    first: await withDeclaredTree(packageSiteFiles({ appId: FIRST.name, scheme: FIRST.scheme, title: FIRST.title, gui: true })),
    second: await withDeclaredTree(packageSiteFiles({ appId: SECOND.name, scheme: SECOND.scheme, title: SECOND.title, gui: true }))
  }, {})
  try {
    const app = await launchPhase(rig, { names: { [FIRST.site]: 'first', [SECOND.site]: 'second' }, owners: ownedByPublisher(FIRST.site, SECOND.site) })
    expect(await addSite(app, `https://${FIRST.site}`, 1), 'the first package is added').toBe(true)
    expect(await addSite(app, `https://${SECOND.site}`, 2), 'the second package is added').toBe(true)
    return { app, chrome: findChrome(app), close: async () => { await rig.close() } }
  } catch (error) {
    await rig.close()
    throw error
  }
}

const card = (page: Page, name: string) => page.locator(`.pwo-cap[data-package="${name}"]`)

/** Waits for the package page of `name` and returns it, with its header drawn. */
async function guiPageOf (app: ElectronApplication, name: string): Promise<Page> {
  expect(await waitFor(() => packagePage(app)?.url() === guiOf(name), 30_000), `the package page of ${name} opened (${packagePage(app)?.url() ?? 'no page'})`).toBe(true)
  const page = packagePage(app) as Page
  await page.locator('.gui-name').waitFor()
  expect(await page.locator('.gui-name').textContent()).toBe(name)
  return page
}

it('opens the GUI page of a package from the shelf, from "See all packages" and from its Info page', async () => {
  const { app, chrome, close } = await launchedWithPackages()
  try {
    // The shelf of the index.
    let page = await openIntegrations(app, chrome)
    await card(page, FIRST.name).waitFor()
    expect(packagePage(app)).toBeUndefined()
    await card(page, FIRST.name).getByRole('link', { name: `Open GUI of ${FIRST.title}` }).click()
    await guiPageOf(app, FIRST.name)

    // The list of every package: another package, so the page that opened is told from the one before.
    page = await openIntegrations(app, chrome, '/packages')
    await card(page, SECOND.name).waitFor()
    await card(page, SECOND.name).getByRole('link', { name: `Open GUI of ${SECOND.title}` }).click()
    await guiPageOf(app, SECOND.name)

    // The Info page.
    page = await openIntegrations(app, chrome, `/package/${FIRST.name}`)
    await page.locator('.pwo-hero').waitFor()
    await page.locator('.pwo-hero').getByRole('link', { name: 'Open GUI' }).click()
    await guiPageOf(app, FIRST.name)

    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
    await close()
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('moves the shelf of packages sideways for a vertical turn of the wheel over it, and the page not at all; the same turn off the shelf scrolls the page', async () => {
  const { app, chrome } = await launchShell()
  try {
    const page = await openIntegrations(app, chrome)
    await page.locator('.pwo-cap').first().waitFor()
    const shelf = page.locator('.pwo-shelf')
    const content = page.locator('.content')
    const metrics = async (): Promise<{ left: number, top: number, room: number, scrollable: number }> => await page.evaluate(() => {
      const row = document.querySelector('.pwo-shelf') as HTMLElement
      const scroller = document.querySelector('.content') as HTMLElement
      return { left: row.scrollLeft, top: scroller.scrollTop, room: row.scrollWidth - row.clientWidth, scrollable: scroller.scrollHeight - scroller.clientHeight }
    })
    const before = await metrics()
    expect(before.room, 'the shelf holds more cards than it shows').toBeGreaterThan(300)
    expect(before.scrollable, 'the page is taller than the window, so a turn of the wheel can move it').toBeGreaterThan(100)

    // Over the shelf.
    // A change told while the page loads draws it a second time right after the first, which replaces the shelf.
    expect(await waitFor(async () => await shelf.scrollIntoViewIfNeeded().then(() => true, () => false)), 'the shelf is in view').toBe(true)
    const scrolledTo = (await metrics()).top
    const box = await shelf.boundingBox()
    expect(box).not.toBeNull()
    await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + (box?.height ?? 0) / 2)
    await page.mouse.wheel(0, 300)
    expect(await waitFor(async () => (await metrics()).left > 100), 'the shelf moved sideways').toBe(true)
    await page.waitForTimeout(400)
    expect((await metrics()).top, 'the page stayed where it was').toBe(scrolledTo)
    await page.mouse.wheel(0, -300)
    expect(await waitFor(async () => (await metrics()).left < before.room), 'a turn the other way brings it back').toBe(true)

    // Off the shelf, the same turn scrolls the page.
    await content.evaluate((element) => { element.scrollTop = 0 })
    const heading = page.locator('.pwo-packages .pwo-sech')
    const title = await heading.boundingBox()
    expect(title).not.toBeNull()
    await page.mouse.move((title?.x ?? 0) + 40, (title?.y ?? 0) + 4)
    await page.mouse.wheel(0, 200)
    expect(await waitFor(async () => (await metrics()).top > 50), 'the page scrolled').toBe(true)

    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)
