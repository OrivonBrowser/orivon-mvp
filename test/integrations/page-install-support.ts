// What the specs of `orivon.integrations.install` share: a package published to the fixture gateway in versions (an address and the hash of its
// files for each), the shell started to read it, a page whose real click asks to install it, and the sheet and the bubble read and pressed the way
// a person does. Every `orivon.*` call here is made from a script the page loaded itself.
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { pageCall } from '../app-behaviours/app-behaviour-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import type { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { launchShell, visit } from '../support/qa-helpers.js'
import { overlayShown, waitOverlay } from '../support/auth-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { startAppServer, registerBareSite } from './use-support.js'

export const PACKAGE_ID = 'com.example.fixture.shelf'
const FINDER = { type: 'search', id: 'finder', name: 'Shelf finder', url: 'https://finder.example/?q=%s' }
const SECOND = { type: 'search', id: 'second', name: 'Second finder', url: 'https://second.example/?q=%s' }

/** A version of the package: where it is, and the hash of its files as a page would name it. */
export interface Published {
  readonly address: string
  readonly sha256: string
  readonly root: string
}

export interface Shelf {
  readonly gateway: Awaited<ReturnType<typeof startFixtureGateway>>
  readonly v1: Published
  /** The same package with one more integration. */
  readonly v2: Published
  /** The version after it, which asks for nothing the one before did not. */
  readonly v3: Published
  /** Another package, named the same: a different site's attempt at the name. */
  readonly squat: Published
  close: () => Promise<void>
}

const files = (version: string, integrations: readonly unknown[], id = PACKAGE_ID): Record<string, string> => ({
  'index.html': '<!doctype html><meta charset="utf-8"><title>shelf</title><body>shelf</body>',
  '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id, name: 'Shelf', version, entry: 'index.html', capabilities: {}, package: { summary: 'Two finders on one shelf' }, integrations })
})

/** Publishes the versions to a fixture gateway, with the tree each declares. */
export async function publishShelf (): Promise<Shelf> {
  const trees = {
    v1: await withDeclaredTree(files('1.0.0', [FINDER])),
    v2: await withDeclaredTree(files('1.1.0', [FINDER, SECOND])),
    v3: await withDeclaredTree(files('1.2.0', [FINDER, SECOND])),
    squat: await withDeclaredTree(files('0.1.0', [{ ...FINDER, id: 'other', name: 'Other finder' }]))
  }
  const gateway = await startNamedGateway(trees)
  const of = (name: keyof typeof trees): Published => {
    const root = gateway.roots[name] as string
    const ddoc = JSON.parse(trees[name]['.well-known/orivon-ddoc.json'] as string) as { bundleHash: string }
    return { address: `ipfs://${root}`, sha256: ddoc.bundleHash, root }
  }
  return { gateway, v1: of('v1'), v2: of('v2'), v3: of('v3'), squat: of('squat'), close: async () => { await gateway.close() } }
}

/** The shell, started to read `shelf` from its gateway and to answer `orivon.*` calls from a loopback page. `args` are added to the command line, `env` to its environment. */
export async function launchWithShelf (shelf: Pick<Shelf, 'gateway'>, args: readonly string[] = [], scheme?: 'light' | 'dark', env: Readonly<Record<string, string>> = {}): Promise<{ app: ElectronApplication, chrome: Page }> {
  const launched = await launchShell({ args: [...args], ...(scheme === undefined ? {} : { scheme }), env: { ORIVON_TEST_ETH_FIXTURES: '{}', ...ipfsGatewayEnv(shelf.gateway), ...env } })
  const { app } = launched
  const listening = await waitFor(async () => await app.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
  expect(listening, 'the verifier host is listening').toBe(true)
  return launched
}

/** A page of its own origin (one the caller started, when it must know the origin before the shell does), registered as a site so `window.orivon` answers on it, and open in the tab. */
export async function askingPage (app: ElectronApplication, chrome: Page, id: string, started?: AppServer): Promise<{ site: AppServer, view: Page }> {
  const site = started ?? await startAppServer()
  await registerBareSite(app, site.origin, id)
  return { site, view: await visit(app, chrome, `${site.origin}/`) }
}

export interface InstallRequest { readonly address: string, readonly sha256: string, readonly package?: string }
export interface Asked { readonly outcome?: string, readonly error?: string }

/** Puts a button on the page whose click asks to install `request` and records how each call came out in `window.__installs`. */
export async function armInstall (site: AppServer, view: Page, request: InstallRequest): Promise<void> {
  await pageCall(site, view, (asked: unknown) => {
    const w = window as unknown as { orivon: { integrations: { install: (request: unknown) => Promise<string> } }, __installs?: unknown[] }
    w.__installs ??= []
    document.getElementById('install')?.remove()
    const button = document.createElement('button')
    button.id = 'install'
    button.textContent = 'Install'
    button.style.cssText = 'position:fixed;right:20px;bottom:20px;width:200px;height:60px'
    document.body.appendChild(button)
    button.addEventListener('click', () => {
      w.orivon.integrations.install(asked).then((outcome) => { w.__installs?.push({ outcome }) }, (error: { code?: string, message?: string }) => { w.__installs?.push({ error: error.code ?? error.message }) })
    })
  }, request)
}

export async function pressInstall (view: Page): Promise<void> {
  await view.click('#install')
}

/** What the page recorded of every call so far. */
export async function installs (site: AppServer, view: Page): Promise<Asked[]> {
  return await pageCall(site, view, () => [...((window as unknown as { __installs?: unknown[] }).__installs ?? [])] as unknown[]) as Asked[]
}

/** The call that ended `count`th, once it has. */
export async function outcomeOf (site: AppServer, view: Page, count: number, timeoutMs = 90_000): Promise<Asked> {
  let last: Asked | undefined
  expect(await waitFor(async () => { last = (await installs(site, view))[count - 1]; return last !== undefined }, timeoutMs), `call ${String(count)} came to an end`).toBe(true)
  return last as Asked
}

/** A call made with no click, from the page's own script: what it came to. */
export async function callWithoutPress (site: AppServer, view: Page, request: InstallRequest): Promise<string> {
  return await pageCall(site, view, async (asked: unknown) => {
    try {
      return await (window as unknown as { orivon: { integrations: { install: (request: unknown) => Promise<string> } } }).orivon.integrations.install(asked)
    } catch (error) {
      return `error:${(error as { code?: string }).code ?? String(error)}`
    }
  }, request)
}

export interface SheetText {
  readonly title: string
  readonly by: string
  readonly verified: boolean
  readonly packageLine: string
  readonly change: string
  readonly heading: string
  readonly rows: readonly string[]
  readonly nothingNew: boolean
  readonly askedBy: string
  readonly hash: string
  readonly buttons: readonly string[]
}

/** The install sheet once it is on screen and has drawn. */
export async function waitSheet (app: ElectronApplication): Promise<Page> {
  const page = await waitOverlay(app, 'install-sheet')
  await page.waitForSelector('.install-sheet .btn-row .btn', { timeout: 20_000 })
  return page
}

/** The pages of an install sheet Playwright knows of now, open or lingering after the sheet closed. */
export const sheetPages = (app: ElectronApplication): Page[] => app.windows().filter((page) => page.url().includes('overlay=install-sheet'))

/** The page of a sheet that `known` did not hold, as soon as it exists: before it has drawn. A sheet's page is a new one each time, and a closed one can linger in the list. */
export async function waitNewSheetPage (app: ElectronApplication, known: readonly Page[]): Promise<Page> {
  let page: Page | undefined
  expect(await waitFor(() => { page = sheetPages(app).find((candidate) => !candidate.isClosed() && !known.includes(candidate)); return page !== undefined }), 'a new install sheet page exists').toBe(true)
  return page as Page
}

export async function readSheet (sheet: Page): Promise<SheetText> {
  return await sheet.evaluate(() => {
    const text = (selector: string): string => (document.querySelector(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim()
    return {
      title: text('.sheet-title'),
      by: text('.is-by bdi'),
      verified: document.querySelector('.is-verified') !== null,
      packageLine: text('.is-package'),
      change: text('.is-change'),
      heading: text('.is-heading'),
      rows: [...document.querySelectorAll('.is-rows > li')].map((row) => (row.textContent ?? '').replace(/\s+/g, ' ').trim()),
      nothingNew: document.querySelector('.is-nothing') !== null,
      askedBy: text('.is-asked'),
      hash: text('.is-hash'),
      buttons: [...document.querySelectorAll('.btn-row .btn')].map((button) => (button.textContent ?? '').trim())
    }
  })
}

/** Whether Add (or Update) takes a press yet: the sheet has left its guard. */
export async function sheetReady (sheet: Page): Promise<boolean> {
  return await sheet.evaluate(() => document.querySelector('.install-sheet')?.classList.contains('arming') === false)
}

/** The gap main wants between the two presses of a button that needs two: a press nearer than this counts as another first one. */
const SECOND_PRESS_GAP_MS = 600

/**
 * Presses the main button of the sheet as a person does: once the guard has gone, the pointer comes onto the button (which is what arms it) and presses,
 * and when the button says it wants a second press it is pressed again, after the gap main puts between the two.
 */
export async function pressMain (sheet: Page): Promise<void> {
  await sheet.waitForSelector('.install-sheet:not(.arming)', { timeout: 10_000 })
  await sheet.hover('.btn.primary').catch(() => undefined)
  await sheet.click('.btn.primary').catch(() => undefined)
  const wantsAnother = await sheet.waitForSelector('.btn.primary.pressed', { timeout: 1_500, state: 'attached' }).then(() => true, () => false)
  if (!wantsAnother) return
  await delay(SECOND_PRESS_GAP_MS)
  await sheet.click('.btn.primary').catch(() => undefined)
}

/**
 * Clicks where Add is, `count` times and `everyMs` apart, from the moment the sheet's page exists: a person who clicks as fast as they can, before the
 * sheet has drawn and after. A click that finds nothing under it is a click at an empty sheet, and is not counted; the result is how many landed on
 * the button, so a stream that reached nothing cannot pass for one that was refused.
 */
export async function clickStream (sheet: Page, count: number, everyMs: number): Promise<number> {
  let landed = 0
  for (let i = 0; i < count; i++) {
    await sheet.locator('.btn.primary').click({ timeout: 2_000, force: true, noWaitAfter: true }).then(() => { landed += 1 }, () => undefined)
    await delay(everyMs)
  }
  return landed
}

export async function pressCancel (sheet: Page): Promise<void> {
  await sheet.click('.btn-row .btn:not(.primary)').catch(() => undefined)
}

/** Whether the sheet is on screen. */
export async function sheetShown (app: ElectronApplication): Promise<boolean> {
  return await overlayShown(app, 'install-sheet')
}

/** Whether no sheet appears for as long as a refusal is given to show one. */
export async function noSheet (app: ElectronApplication, settleMs = 1_500): Promise<boolean> {
  await delay(settleMs)
  return !(await sheetShown(app))
}

export async function waitBubble (app: ElectronApplication): Promise<Page> {
  const page = await waitOverlay(app, 'install-bubble')
  await page.waitForSelector('.install-bubble .ib-name', { timeout: 20_000 })
  return page
}

export async function readBubble (bubble: Page): Promise<{ text: string, buttons: string[] }> {
  return await bubble.evaluate(() => ({
    text: (document.querySelector('.install-bubble .ib-text')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    buttons: [...document.querySelectorAll('.install-bubble .btn')].map((button) => (button.textContent ?? '').trim())
  }))
}

/** Puts `view` to the person as the install sheet, through the e2e build's test hook (`src/main/page-install/sheet-test-hook.ts`), over the tab in front. */
export async function askDevSheet (app: ElectronApplication, view: unknown): Promise<void> {
  const asked = await app.evaluate((_electron, wanted) => {
    const hook = (globalThis as unknown as { __orivonDevAskInstallSheet?: { ask: (view: unknown) => void } }).__orivonDevAskInstallSheet
    hook?.ask(wanted)
    return hook !== undefined
  }, view)
  expect(asked, 'the e2e build has the install sheet test hook').toBe(true)
}

/** The answers the sheets put to the person through the test hook have been given so far, oldest first. */
export async function devSheetAnswers (app: ElectronApplication): Promise<unknown[]> {
  return await app.evaluate(() => [...((globalThis as unknown as { __orivonDevAskInstallSheet?: { answers: unknown[] } }).__orivonDevAskInstallSheet?.answers ?? [])])
}
