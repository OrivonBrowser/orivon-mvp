// What an end-to-end spec uses to drive the Integrations section of Settings (orivon://settings/integrations): the built-ins a spec describes through the dev hook, the
// installed integrations a profile starts with, the page opened and drawn, and the rows read back.
import type { ElectronApplication, Locator, Page } from 'playwright'
import { expect } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { Integration } from '../../src/contracts/index.js'
import type { IntegrationGrant } from '../../src/integrations/grant-record.js'
import type { NewBuiltIn, NewInstalled } from '../../src/integrations/registry-edit.js'
import { declarationHashOf } from '../../src/loader/manifest/integrations.js'
import { createIntegrationsService } from '../../src/main/integrations/integrations-service.js'
import { dragRowBefore } from './list-drag-support.js'
import { waitFor } from './smoke-helpers.mjs'

export const SITE = 'https://site.example'

/** A built-in's id is `builtin:` and its name in lower case with dashes between the words. */
export const builtIn = (name: string, type: NewBuiltIn['type'], key: string): NewBuiltIn =>
  ({ builtIn: true, id: `builtin:${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, type, key, name, installedAt: 1 })

/** The code the specs list rows under: a price feed whose group is stored with no row of the browser's own (Chainlink prices is stored with the Ether price and listed here as a row that serves this code), so a spec's rows are alone among the stored rows of their group. */
export const CODE = 'BTC_PRICE_0_1'
/** What the page heads that group with: the title of the code's module, then the code. */
export const FEEDS = `Bitcoin price \u00b7 ${CODE}`
/** The Nodes page with that code chosen: the page draws one code's providers at a time, and the address names it. */
export const FEEDS_PATH = `/type/network-node?code=${CODE}`

/** Three ordered built-ins answering one code, then a resolver and two dashboards: what the page lists in the specs. */
export const NODES: readonly NewBuiltIn[] = [
  builtIn('Alpha feed', 'network-node', CODE),
  builtIn('Beta feed', 'network-node', CODE),
  builtIn('Gamma feed', 'network-node', CODE)
]
export const RESOLVER: NewBuiltIn = builtIn('Second resolver', 'name-resolution', '.eth')
export const DASHBOARDS: readonly NewBuiltIn[] = [builtIn('Quiet tab', 'dashboard', 'dashboard'), builtIn('Calm tab', 'dashboard', 'dashboard')]
export const ALL_BUILT_INS: readonly NewBuiltIn[] = [...NODES, RESOLVER, ...DASHBOARDS]

/** An installed network node for CODE offered by SITE. */
export const MINE: Integration = { type: 'network-node', id: 'mine', name: 'My feed', codes: [CODE] }

export const installedRow = (declaration: Integration, key: string, origin = SITE): NewInstalled =>
  ({ builtIn: false, origin, declaration, declarationHash: declarationHashOf(declaration), key, installedAt: 2 })

/** Writes installed integrations into a profile folder, as the browser would have after the person added them. */
export function seedInstalled (dir: string, rows: readonly NewInstalled[], privateWindows: readonly string[] = [], builtIns: readonly NewBuiltIn[] = ALL_BUILT_INS): void {
  const service = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
  // The browser describes its built-ins before a person installs anything, so they stand above what is installed.
  service.seedBuiltIns(builtIns)
  expect(service.entries().length).toBe(builtIns.length)
  for (const row of rows) expect(service.install(row).ok).toBe(true)
  for (const id of privateWindows) expect(service.setPrivateWindows(id, true).ok).toBe(true)
}

/** The record of what the person accepted for an installed integration, as the install would have left it. */
export function seedGrant (dir: string, declaration: Integration, extra: Partial<IntegrationGrant> = {}, origin = SITE): void {
  const principal = integrationPrincipal(origin, declaration.id)
  if (principal === null) throw new Error('no principal')
  const service = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
  service.grants.put({
    principal, origin, declarationId: declaration.id, type: declaration.type, scope: 'browser',
    grants: [{ id: declaration.type, risk: 5, optional: false, on: true }], uses: [], providerOverrides: {},
    declarationHash: declarationHashOf(declaration), grantedAt: Date.UTC(2026, 9, 3), ...extra
  })
}

/** The address of an integration's page. */
export const entryPath = (id: string): string => `/entry/${encodeURIComponent(id)}`

/** Describes built-ins to the running browser, as it does at start, and waits until the registry holds them. */
export async function describeBuiltIns (app: ElectronApplication, builtIns: readonly NewBuiltIn[]): Promise<void> {
  await app.evaluate((_, list) => {
    const hook = (globalThis as unknown as { __orivonDevIntegrations?: { seedBuiltIns: (rows: unknown) => void } }).__orivonDevIntegrations
    if (hook === undefined) throw new Error('the integrations hook is not in this build -- run node scripts/build/build-e2e.mjs')
    hook.seedBuiltIns(list)
  }, builtIns)
}

/** Installs a row into the running browser as the last step of an install does, which is what puts it in the registry's order. */
export async function installRow (app: ElectronApplication, row: NewInstalled): Promise<void> {
  const took = await app.evaluate((_, input) => {
    const hook = (globalThis as unknown as { __orivonDevIntegrations?: { install: (row: unknown) => boolean } }).__orivonDevIntegrations
    if (hook === undefined) throw new Error('the integrations hook is not in this build -- run node scripts/build/build-e2e.mjs')
    return hook.install(input)
  }, row)
  expect(took, 'the registry took the row').toBe(true)
}

/** Marks rows as turned off by Orivon, by id with the reason, as a revocation list would; the page shows it when it draws again. */
export async function turnOff (app: ElectronApplication, reasons: Readonly<Record<string, string>>): Promise<void> {
  await app.evaluate((_, marked) => {
    const hook = (globalThis as unknown as { __orivonDevIntegrations?: { turnOff: (reasons: unknown) => void } }).__orivonDevIntegrations
    if (hook === undefined) throw new Error('the integrations hook is not in this build -- run node scripts/build/build-e2e.mjs')
    hook.turnOff(marked)
  }, reasons)
}

/**
 * Presses the menu button of `row`. A click that has to scroll the page to the button opens the menu before the page's scroll event
 * arrives, and the menu closes on that event; so the row goes to the upper part of the window first and the scroll is let through.
 * Settings scrolls its `.content`, not the window. A list that stands at a fractional offset after that is moved by a pixel when the menu
 * is added to the page, and that scroll event closes the menu once; the offset is whole after it, so the menu is pressed for again (at most
 * three presses, without scrolling again) and the call ends only on a menu that has stayed open.
 */
export async function pressRowMenu (row: Locator): Promise<void> {
  await row.evaluate(async (element) => {
    element.scrollIntoView({ block: 'start' })
    document.querySelector('.content')?.scrollBy(0, -96)
    await new Promise<void>((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(() => { resolve() }) }) })
  })
  for (let press = 1; ; press++) {
    await row.locator('.btn.icon').click()
    await row.page().waitForTimeout(400)
    if (press >= 3 || await row.page().locator('.row-menu').count() > 0) return
  }
}

/**
 * Presses the checkbox of a switch a row draws. The page draws again whenever main announces a change (a host starting, a row added), and a checkbox the draw has already replaced fires no
 * `change` when it is pressed, so the press is made again on the checkbox the page holds now until one lands on a checkbox that is still part of the page.
 */
export async function pressSwitch (input: Locator): Promise<void> {
  const landed = await waitFor(async () => await input.evaluate((checkbox) => { const attached = checkbox.isConnected; (checkbox as HTMLInputElement).click(); return attached }))
  expect(landed, 'the press landed on a switch the page still draws').toBe(true)
}

/** How long a control a first press armed is given to go back by itself: it stays armed for four seconds. */
const DISARM_WAIT_MS = 15_000

/**
 * Waits until `armed`, a control a first press armed, has gone back to its first look. A capture of the armed look can outlast the four seconds
 * the control stays armed on a loaded machine, so a second press that follows it would meet the control as the clock left it. A spec that
 * captures the armed look presses the control twice, one after the other with nothing between them, after this.
 */
export async function waitDisarmed (armed: Locator): Promise<void> {
  expect(await waitFor(async () => (await armed.count()) === 0, DISARM_WAIT_MS)).toBe(true)
}

/** What stands on the page once the section has drawn its first view: the index's lists, or the link back that every other place has. */
const DRAWN = '.integrations-body .index-list, .integrations-body .back-link'

/** Draws the page again, as a new document, once it is open. */
export async function redraw (page: Page): Promise<void> {
  await page.reload()
  await page.waitForSelector(DRAWN)
}

/**
 * The second press of a control a first press armed. An armed control waits four seconds, and a click that first waits for the page's
 * frames to hold still can outlast them on a loaded machine, so the press is sent as soon as the control is there.
 */
export async function pressArmed (armed: Locator): Promise<void> {
  await armed.waitFor({ state: 'attached' })
  await armed.dispatchEvent('click')
}

/** The row of the index that opens `label`. */
export const indexRow = (page: Page, label: string): Locator => page.locator('a.index-row', { has: page.locator('.index-label', { hasText: new RegExp(`^${label}$`) }) })

/** The link above a place's title that goes back to the index. */
export const backLink = (page: Page): Locator => page.locator('.integrations-body .back-link')

/** A press: `quietly` sends the click to the element without moving the pointer there, so no row stands lit under it in a picture taken after. */
const press = async (target: Locator, quietly: boolean): Promise<void> => {
  if (quietly) await target.dispatchEvent('click')
  else await target.click()
}

/** From the index, opens the place `label` by its row and waits until the place has drawn. */
export async function openFromIndex (page: Page, label: string, quietly = false): Promise<void> {
  await press(indexRow(page, label), quietly)
  await backLink(page).waitFor()
}

/** Opens the place `label` from wherever the page is, as a person does: back to the index by the link over a place's title, then its row. */
export async function openPlace (page: Page, label: string, quietly = false): Promise<void> {
  if (await backLink(page).count() > 0) {
    await press(backLink(page), quietly)
    await page.waitForSelector('.integrations-body .index-list')
  }
  await openFromIndex(page, label, quietly)
}

/** The count the index shows beside `label`, read from the index: the page goes back to it by the link when it is on a place. */
export async function indexCount (page: Page, label: string): Promise<string | null> {
  if (await backLink(page).count() > 0) {
    await backLink(page).click()
    await page.waitForSelector('.integrations-body .index-list')
  }
  return await indexRow(page, label).locator('.index-count').textContent()
}

/** How many amber dots Settings' line for Integrations carries: one while something in the section needs the person. */
export const sidebarDots = async (page: Page): Promise<number> => await page.locator('.nav-item.current .dot.warn').count()

/** How many integrations of `type` the browser holds, one for each id: what the index counts. */
export async function countHeld (app: ElectronApplication, type: string): Promise<number> {
  return await app.evaluate((_, wanted) => new Set((globalThis as unknown as { __orivonDevIntegrations: { entries: () => Array<{ id: string, type: string }> } }).__orivonDevIntegrations
    .entries().filter((entry) => entry.type === wanted).map((entry) => entry.id)).size, type)
}

/**
 * Scrolls Settings' sidebar list, and nothing else, by the distance of the current line (the Integrations section's own) from the
 * top of the list. Only a few lines follow it, so the list stops at its end with the line near the top, not at it. `scrollIntoView`
 * would also move the sidebar's clipped frame and leave a blank band at the foot of the page.
 */
export async function scrollSidebarTo (page: Page): Promise<void> {
  await page.locator('.nav-scroll').evaluate((list) => {
    const line = list.querySelector('.nav-item.current')
    if (line !== null) list.scrollTop += line.getBoundingClientRect().top - list.getBoundingClientRect().top
  })
}

/** The window that shows Settings, if one is open. */
export const settingsPage = (app: ElectronApplication): Page | undefined => app.windows().find((window) => !window.isClosed() && window.url().startsWith('orivon://settings'))

/** Opens the Integrations section of Settings at `path` (`/` is the index, then `/type/network-node`, `/entry/<id>`, ...) from the chrome and returns the page, drawn. */
export async function openIntegrations (app: ElectronApplication, chrome: Page, path = '/'): Promise<Page> {
  const at = `/integrations${path === '/' ? '' : path}`
  await chrome.evaluate((where) => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', where) }, at)
  expect(await waitFor(() => settingsPage(app)?.url().startsWith('orivon://settings/integrations') === true)).toBe(true)
  const page = settingsPage(app) as Page
  await page.waitForLoadState('load')
  await page.waitForSelector(DRAWN)
  return page
}

/** The code a heading names: what follows the dot of "Bitcoin network \u00b7 BTC_NET_0_1", or the heading itself. */
export const codeOf = (heading: string): string => heading.split(' \u00b7 ').at(-1) ?? heading

const exactly = (text: string): RegExp => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`)

/** The line of `code` in the list of codes the Nodes page draws, whole: "ETH_NET_0_1" is a part of "ETH_NET_0_1_READONLY", which `hasText` alone would also match. */
export const codeLine = (page: Page, code: string): Locator => page.locator('.code-line', { has: page.locator('.code-key', { hasText: exactly(code) }) })

/**
 * Chooses `code` on the Nodes page, which draws the providers of one code at a time, and waits until they are drawn. It does nothing on a page
 * with no list of codes, or when the list has no line for `code`: a heading of another type's group is read where it stands.
 */
export async function chooseCode (page: Page, code: string): Promise<void> {
  const line = codeLine(page, code)
  if (await line.count() === 0) return
  if (await line.getAttribute('aria-current') !== 'true') await line.click()
  await line.and(page.locator('[aria-current="true"]')).waitFor()
  await page.locator('.code-detail .code-chip, .code-detail .detail-title.mono', { hasText: exactly(code) }).first().waitFor()
}

/** The names of the rows stored under the heading that holds `key`, in the order drawn: the rows the person can place there. On the Nodes page the heading's code is chosen first. */
export async function namesUnder (page: Page, heading: string): Promise<string[]> {
  await chooseCode(page, codeOf(heading))
  return await page.locator('section.group', { has: page.locator('h3.group-head', { hasText: heading }) }).locator('.irow:not(.served-row) .row-name').allTextContents()
}

/** The row of the heading's group whose name is `name`, whole: "Orivon" is the name of the engine row and a part of "Orivon's ENS resolver", which `hasText` alone would also match. */
export const rowWhoseNameIs = (page: Page, heading: string, name: string): Locator =>
  page.locator('section.group', { has: page.locator('h3.group-head', { hasText: heading }) })
    .locator('.irow', { has: page.locator('.row-name', { hasText: new RegExp(`^\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`) }) })

/**
 * Opens Name resolution and switches the row `name` of the group `heading` on or off as a person does, then waits until the page draws it so: main has taken the change by then.
 * A row already in that state is left alone. The settings page stays open and in front, so a spec that goes on in a tab brings that tab back first.
 */
export async function switchNameRow (app: ElectronApplication, chrome: Page, heading: string, name: string, on: boolean): Promise<void> {
  const page = await openIntegrations(app, chrome, '/type/name-resolution')
  const row = rowWhoseNameIs(page, heading, name)
  await row.waitFor({ state: 'attached' })
  const input = row.locator('.switch input')
  if (await input.isChecked() !== on) await pressSwitch(input)
  expect(await waitFor(async () => await row.evaluate((element) => !element.classList.contains('off')) === on), `the row ${name} of ${heading} is drawn ${on ? 'on' : 'off'}`).toBe(true)
}

/** The row of the list whose text holds `name`. */
export const rowNamed = (page: Page, name: string): Locator => page.locator('.irow', { hasText: name })

/** What each row under the heading that holds `heading` says, in the order drawn, read from the page: a row below the window's foot is read as well as one inside it. */
export async function rowFacts (page: Page, heading: string): Promise<Array<{ name: string, origin: string, health: string, badge: number, makeDefault: boolean, orivonMark: number }>> {
  await chooseCode(page, codeOf(heading))
  return await page.locator('section.group', { has: page.locator('h3.group-head', { hasText: heading }) }).locator('.irow').evaluateAll((items) => items.map((item) => ({
    name: item.querySelector('.row-name')?.textContent ?? '',
    origin: item.querySelector('.row-origin')?.textContent ?? '',
    health: item.querySelector('.row-health')?.textContent ?? '',
    badge: item.querySelectorAll('.default-badge').length,
    makeDefault: [...item.querySelectorAll('button')].some((button) => button.textContent === 'Make default'),
    orivonMark: item.querySelectorAll('img.row-tile.service-mark').length
  })))
}

/** The names of the rows listed under the heading because they serve its code, though they are stored under another key, in the order drawn. */
export async function servedNamesUnder (page: Page, heading: string): Promise<string[]> {
  await chooseCode(page, codeOf(heading))
  return await page.locator('section.group', { has: page.locator('h3.group-head', { hasText: heading }) }).locator('.irow.served-row .row-name').allTextContents()
}

/** Presses on the grip of the row named `name` and carries it to the gap above the row named `onto` (`dragRowBefore`); returns once the drop line stands there and the list is at rest, before the release. */
export async function dragBefore (page: Page, name: string, onto: string): Promise<void> {
  // The page draws its lists again when its first reads land; a drag started before that is dropped with the old rows.
  await page.evaluate(() => new Promise<void>((resolve) => {
    let timer = setTimeout(done, 300)
    const watch = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(done, 300) })
    function done (): void { watch.disconnect(); resolve() }
    watch.observe(document.body, { childList: true, subtree: true })
  }))
  // A list above the rows may push them below the window's fold, where a pointer cannot reach them.
  // One evaluation each: a row the page draws again between two steps is found again, never waited on while detached.
  const dragged = page.locator('.irow', { hasText: name })
  const target = page.locator('.irow', { hasText: onto })
  await dragged.evaluate((each) => { each.scrollIntoView({ block: 'nearest' }) })
  await target.evaluate((each) => { each.scrollIntoView({ block: 'nearest' }) })
  await dragRowBefore(page, { grip: dragged.locator('.drag-grip'), onto: target, pane: 'ul.rows' })
}
