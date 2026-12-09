// What a spec of `orivon.use` from a real page needs beyond the app-behaviour plumbing it reuses: a loopback origin the browser
// treats as a Web3site that holds no grant of any kind yet, and a page call that reports what `orivon.use` came to as plain data.
import { expect } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import type { Integration } from '../../src/contracts/index.js'
import { BITCOIN_CODE, BITCOIN_DECLARATION_ID, BTC_PRICE_CODE, ETH_PRICE_CODE, NODES_ORIGIN, PRICES_DECLARATION_ID } from '../../src/packages/nodes/integration/declaration.js'
import { appManifest, pageCall } from '../app-behaviours/app-behaviour-support.js'
import { answerQuestion, questionGone, readQuestion, waitQuestion } from '../support/question-support.js'
import type { AppServer } from '../app-behaviours/app-behaviour-support.js'
import { PRESS_SKEW_MS } from '../../src/main/shell/press-stamps.js'
import { delay, popoverShown, waitFor } from '../support/smoke-helpers.mjs'

export { startAppServer } from '../app-behaviours/app-behaviour-support.js'
export type { AppServer } from '../app-behaviours/app-behaviour-support.js'

/** What a page saw of one code: the names of the functions of its handle, or `null` for no handle. */
export type SeenHandle = { readonly code: string, readonly functions: readonly string[] } | null

/** What `orivon.use` came to for the page: one entry per code asked, or the code of the error it rejected with. */
export type UseOutcome = { readonly handles: readonly SeenHandle[] } | { readonly error: string }

/**
 * Registers `origin` as a Web3site through the developer-only hook and leaves it holding nothing: the hook grants one
 * capability with every registration, and that grant is taken off again. Registered before the tab navigates, because
 * whether a tab carries `window.orivon` is fixed when its view is built. `integrations` are the declarations its manifest
 * carries, which the site info popover offers under 'Brings its own'.
 */
export async function registerBareSite (app: ElectronApplication, origin: string, id: string, integrations?: readonly Integration[]): Promise<void> {
  const registered = await app.evaluate(async (_electron, request) => {
    const hooks = globalThis as unknown as {
      __orivonDevGrant?: (r: unknown) => Promise<{ id: string }>
      __orivonDevRevoke?: (origin: string, grantId: string) => Promise<void>
    }
    if (typeof hooks.__orivonDevGrant !== 'function' || typeof hooks.__orivonDevRevoke !== 'function') return false
    const grant = await hooks.__orivonDevGrant({ origin: request.origin, manifest: request.manifest, capability: 'id', patterns: [] })
    await hooks.__orivonDevRevoke(request.origin, grant.id)
    return true
  }, { origin, manifest: { ...appManifest(id, {}), ...(integrations === undefined ? {} : { integrations }) } })
  if (!registered) throw new Error('globalThis.__orivonDevGrant is missing: run this against the e2e build (node scripts/build/build-e2e.mjs)')
}

/**
 * Switches the Bitcoin node the browser ships off, as the person's own switch does, so a spec about a code nothing provides keeps `BTC_NET_0_1`
 * as that code: the row stays, and nothing answers from it.
 */
export async function leaveBitcoinUnprovided (app: ElectronApplication): Promise<void> {
  await switchOff(app, `${NODES_ORIGIN}#${BITCOIN_DECLARATION_ID}`, [BITCOIN_CODE], 'the Bitcoin node')
}

/**
 * Switches the prices node the browser ships off, as the person's own switch does, so a spec about a code nothing provides keeps
 * `BTC_PRICE_0_1` as that code: the node holds one row for each price, and nothing answers from either once both are off.
 */
export async function leavePricesUnprovided (app: ElectronApplication): Promise<void> {
  await switchOff(app, `${NODES_ORIGIN}#${PRICES_DECLARATION_ID}`, [ETH_PRICE_CODE, BTC_PRICE_CODE], 'the prices node')
}

/**
 * Switches off every row of the registry that answers one of `codes`, as the person's own switch does, whatever the build ships for it, so a spec about a code
 * nothing provides keeps the code with its module and its groups and finds no row to answer it. A code no row answers is left as it is.
 */
export async function leaveUnprovided (app: ElectronApplication, codes: readonly string[]): Promise<void> {
  const done = await app.evaluate((_electron, request) => {
    const hook = (globalThis as unknown as {
      __orivonDevIntegrations?: { entries: () => ReadonlyArray<{ id: string, key: string, state: string }>, switchOff: (id: string, key: string) => boolean }
    }).__orivonDevIntegrations
    if (hook === undefined) return null
    return hook.entries().filter((row) => request.codes.includes(row.key) && (row.state === 'on' || row.state === 'ask')).every((row) => hook.switchOff(row.id, row.key))
  }, { codes })
  if (done !== true) throw new Error(`the rows that answer ${codes.join(', ')} could not be switched off: run this against the e2e build (node scripts/build/build-e2e.mjs)`)
}

async function switchOff (app: ElectronApplication, id: string, keys: readonly string[], what: string): Promise<void> {
  const done = await app.evaluate((_electron, request) => {
    const hook = (globalThis as unknown as { __orivonDevIntegrations?: { switchOff: (id: string, key: string) => boolean } }).__orivonDevIntegrations
    return hook === undefined ? null : request.keys.every((key) => hook.switchOff(request.id, key))
  }, { id, keys })
  if (done !== true) throw new Error(`${what} could not be switched off: run this against the e2e build (node scripts/build/build-e2e.mjs)`)
}

/** The page's own `orivon.use(codes)`, started now and settled when the person has answered. */
export async function askUse (server: AppServer, view: Page, codes: readonly string[]): Promise<UseOutcome> {
  return await pageCall(server, view, async (asked: string[]) => {
    const orivon = (window as unknown as { orivon: { use: (codes: string[]) => Promise<Array<Record<string, unknown> | null>> } }).orivon
    try {
      const handles = await orivon.use(asked)
      return { handles: handles.map((handle) => handle === null ? null : { code: String(handle['code']), functions: Object.keys(handle).filter((name) => name !== 'code') }) }
    } catch (error) {
      return { error: (error as { code?: string }).code ?? String(error) }
    }
  }, codes)
}

/** What one call of a code's function came to for the page: the value it answered, or the code of the error it rejected with (`no-handle` when the person has not allowed the code). */
export type CodeOutcome = { readonly value: unknown } | { readonly error: string }

/** The page's own call of `fn` on the handle `orivon.use` gives for `code`, once the person has allowed it. Bytes do not cross: the answers it reads are plain data. */
export async function callCode (server: AppServer, view: Page, code: string, fn: string, args: readonly unknown[]): Promise<CodeOutcome> {
  return await pageCall(server, view, async (request: { code: string, fn: string, args: unknown[] }) => {
    const orivon = (window as unknown as { orivon: { use: (codes: string[]) => Promise<Array<Record<string, (...args: unknown[]) => Promise<unknown>> | null>> } }).orivon
    try {
      const [handle] = await orivon.use([request.code])
      if (handle === null || handle === undefined) return { error: 'no-handle' }
      const call = handle[request.fn]
      if (call === undefined) return { error: 'no-function' }
      return { value: await call(...request.args) }
    } catch (error) {
      return { error: (error as { code?: string }).code ?? String(error) }
    }
  }, { code, fn, args: [...args] })
}

/** `askUse`, with a record of whether it has settled yet, for a spec that must see the page still waiting while the question is on screen. */
export function askUseTracked (server: AppServer, view: Page, codes: readonly string[]): { readonly outcome: Promise<UseOutcome>, readonly settled: () => boolean } {
  let done = false
  const outcome = askUse(server, view, codes).finally(() => { done = true })
  return { outcome, settled: () => done }
}

/** The rows of the question on screen as the person reads them: words, the code under them, the line about who answers, the risk chip and whether the switch is on. */
export async function readRows (panel: Page): Promise<Array<{ id: string, words: string, tag: string, detail: string, risk: string, on: boolean }>> {
  return await panel.evaluate(() => Array.from(document.querySelectorAll('.q .q-choice')).map((row) => ({
    id: (row.querySelector('.q-switch') as HTMLElement | null)?.dataset['choice'] ?? '',
    words: row.querySelector('.q-choice-message')?.textContent ?? '',
    tag: row.querySelector('.q-choice-tag')?.textContent ?? '',
    detail: row.querySelector('.q-choice-detail')?.textContent ?? '',
    risk: row.querySelector('.q-chip')?.textContent ?? '',
    on: row.querySelector('.q-switch')?.getAttribute('aria-checked') === 'true'
  })))
}

/** A name the browser maps to loopback, so a site on it is a website that can go through a tunnel (a loopback address never can). */
export const NAMED_HOST = 'uses.test'

/** The launch argument that maps `NAMED_HOST` to this computer and leaves every other name unresolvable. */
export const NAMED_HOST_RULES = `--host-resolver-rules=MAP ${NAMED_HOST} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`

/** The same server as the site on `NAMED_HOST`, which serves the same port under that name. */
export function underName (server: AppServer): AppServer {
  return { ...server, origin: `http://${NAMED_HOST}:${new URL(server.origin).port}` }
}

/** Takes the handle `orivon.use` gave for `code` and keeps it on the page, so a later call goes through a handle obtained before a switch moved. */
export async function holdHandle (server: AppServer, view: Page, code: string): Promise<void> {
  await pageCall(server, view, async (asked: string) => {
    const w = window as unknown as { orivon: { use: (codes: string[]) => Promise<Array<Record<string, unknown> | null>> }, __held?: Record<string, unknown> }
    const [handle] = await w.orivon.use([asked])
    if (handle !== null && handle !== undefined) w.__held = handle
  }, code)
}

/** What a call of the held handle came to: `ok`, or the code of the error it rejected with. */
export async function callHeld (server: AppServer, view: Page, fn: string, args: readonly unknown[]): Promise<string> {
  return await pageCall(server, view, async (name: string, given: unknown[]) => {
    const held = (window as unknown as { __held?: Record<string, (...rest: unknown[]) => Promise<unknown>> }).__held
    try {
      await held?.[name]?.(...given)
      return 'ok'
    } catch (error) {
      return (error as { code?: string }).code ?? String(error)
    }
  }, fn, [...args])
}

const findSiteInfo = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().includes('/site-info/') && !w.isClosed())

/** How many rounds the popover is given to open and draw: a round is a press of the key button, or, while the shell shows the popover and Playwright lists no page for it yet, a wait. */
const SITE_INFO_ROUNDS = 3

/** How long an opened popover must be seen open, after its page is drawn, before it counts as open: it closes itself like a click away when another view takes the keyboard, and the person's next press opens it again. */
const SITE_INFO_STAYS_OPEN_MS = 400

/** Whether the shell itself has the popover on screen, whether or not Playwright lists its page yet (`popoverShown` needs both). */
const siteInfoShownByShell = async (app: ElectronApplication): Promise<boolean> => await app.evaluate(({ webContents }) => {
  const target = webContents.getAllWebContents().find((contents) => contents.getURL().includes('/site-info/'))
  const shown = (globalThis as { __orivonDevPopoverShown?: Set<number> }).__orivonDevPopoverShown
  return target !== undefined && shown !== undefined && shown.has(target.id)
})

/** The popover's page once it is drawn and has stayed open, or `undefined` when it closed or never showed. A page that stays open and never draws is a failure, not a close. */
async function drawnSiteInfo (app: ElectronApplication): Promise<Page | undefined> {
  if (!await waitFor(async () => await popoverShown(app, '/site-info/'))) return undefined
  const popup = findSiteInfo(app)
  if (popup === undefined) return undefined
  try {
    await popup.waitForSelector('#main-page .site-header')
  } catch (error) {
    if (popup.isClosed() || !await popoverShown(app, '/site-info/')) return undefined
    throw error
  }
  const until = Date.now() + SITE_INFO_STAYS_OPEN_MS
  while (Date.now() < until) {
    if (popup.isClosed() || !await popoverShown(app, '/site-info/')) return undefined
    await delay(50)
  }
  return popup
}

/**
 * Opens the site info popover with the key button and waits until its main page is drawn and has stayed open. A popover that closes first, or
 * never shows, is pressed for again once it is gone and a press is a request to open: the shell closes it when another view takes the keyboard.
 * A popover the shell shows is never pressed for again, since the press would close it.
 */
export async function openSiteInfo (app: ElectronApplication, chrome: Page): Promise<Page> {
  await chrome.waitForSelector('#site-permissions-btn:not([hidden])')
  await chrome.click('#site-permissions-btn')
  for (let round = 1; round <= SITE_INFO_ROUNDS; round++) {
    const popup = await drawnSiteInfo(app)
    if (popup !== undefined) return popup
    if (round === SITE_INFO_ROUNDS) break
    if (await siteInfoShownByShell(app)) continue
    await delay(PRESS_SKEW_MS)
    await chrome.click('#site-permissions-btn')
  }
  throw new Error(`the site info popover did not open and stay open in ${String(SITE_INFO_ROUNDS)} rounds${await siteInfoShownByShell(app) ? ': the shell shows it and Playwright lists no page for it' : ''}`)
}

/**
 * Closes the popover with Escape and waits until it is gone, then until a press of its button is a request to open again. The page closes on the
 * key going down, so the press itself may not finish. The shell reads a press stamped within `PRESS_SKEW_MS` of a close as the press that caused it,
 * and a driven click that follows the close at once is stamped inside that span and opens nothing.
 */
export async function closeSiteInfo (app: ElectronApplication, popup: Page): Promise<void> {
  await popup.keyboard.press('Escape').catch(() => {})
  if (!await waitFor(async () => !(await popoverShown(app, '/site-info/')))) throw new Error('the site info popover did not close')
  await delay(PRESS_SKEW_MS)
}

/** The rows of the Uses page as the person reads them. */
export async function readUses (popup: Page): Promise<Array<{ code: string, group: string, words: string, tag: string, provider: string, once: boolean, on: boolean }>> {
  return await popup.evaluate(() => Array.from(document.querySelectorAll('#uses-list .use-row')).map((row) => ({
    code: (row as HTMLElement).dataset['code'] ?? '',
    group: (row as HTMLElement).dataset['group'] ?? '',
    words: row.querySelector('.use-words')?.textContent ?? '',
    tag: row.querySelector('.use-tag')?.textContent ?? '',
    provider: row.querySelector('.use-provider')?.textContent ?? '',
    once: row.querySelector('.use-once')?.textContent === 'Only this time',
    on: row.querySelector('.switch')?.getAttribute('aria-checked') === 'true'
  })))
}

/** What a missing-provider sheet's title ends with. */
const SHEET_END = 'Your browser has none yet.'

/**
 * The panel once it shows a missing-provider sheet (the one that follows an Allow for a code nothing provides), past its guard;
 * never the question that came before it, which may still be on screen for a moment after it was answered.
 */
export async function waitMissingProviderSheet (app: ElectronApplication): Promise<Page> {
  let panel: Page | undefined
  const found = await waitFor(async () => {
    try {
      panel = await waitQuestion(app, 3_000)
      return (await readQuestion(panel)).title.endsWith(SHEET_END)
    } catch {
      return false
    }
  })
  expect(found, 'a missing-provider sheet is on screen').toBe(true)
  await (panel as Page).waitForSelector('.q:not(.arming)')
  return panel as Page
}

/** Ends the missing-provider sheet that follows an Allow for a code nothing provides, so a spec that went on to read other things has the panel free again. */
export async function dismissMissingProviderSheet (app: ElectronApplication): Promise<void> {
  await waitMissingProviderSheet(app)
  await answerQuestion(app, 'Cancel')
  expect(await waitFor(async () => await questionGone(app)), 'the missing-provider sheet is gone').toBe(true)
}
