// What the specs of link schemes share: the programs on PATH that stand in for the system's openers, the recorder a page's own
// `window.open` of a link ends in, a read of the links an app's page was sent, and the routes that serve the fixture app which opens a scheme's links.
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from 'playwright'
import type { Route } from '../app-behaviours/app-behaviour-support.js'
import { fixtureLinkSchemeSiteFiles } from '../apps/integrations/fixture-link-scheme/site.mjs'
import { isPacketRow } from '../support/preinstalled-packets.js'
import { evaluateRetrying, findViewShowing, waitFor } from '../support/smoke-helpers.mjs'

/** The name and the declaration id of the fixture app that opens the links of a scheme in the specs that serve it from a loopback server. */
export const LINK_APP_NAME = 'Link app'
export const LINK_APP_ID = 'fixlink-app'

/** The routes of the fixture app (`test/apps/integrations/fixture-link-scheme/`) declared for `scheme`: its page keeps every link the browser sends it in `window.__links`. */
export function linkAppRoutes (scheme: string): Record<string, Route> {
  const files = fixtureLinkSchemeSiteFiles({ scheme, name: LINK_APP_NAME, integrationId: LINK_APP_ID })
  return { '/': { type: 'text/html; charset=utf-8', body: files['index.html'] ?? '' }, '/app.js': { type: 'text/javascript', body: files['app.js'] ?? '' } }
}

/** Whether a link launched through Chromium's opener can be observed: only Linux runs a program found on PATH. */
export const OPENERS_ON_PATH = process.platform !== 'win32' && process.platform !== 'darwin'

/** `xdg-open` and its siblings on PATH, recording what they are given and launching nothing. `scratch` takes the folder, for the spec to remove. */
export function stubOpeners (scratch: string[]): { dir: string, launched: () => string } {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-e2e-openers-'))
  scratch.push(dir)
  const log = join(dir, 'launched.log')
  for (const name of ['xdg-open', 'gio', 'gnome-open', 'kde-open', 'kde-open5', 'exo-open', 'gvfs-open']) {
    writeFileSync(join(dir, name), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexit 0\n`)
    chmodSync(join(dir, name), 0o755)
  }
  return { dir, launched: () => { try { return readFileSync(log, 'utf8') } catch { return '' } } }
}

/** Replaces `shell.openExternal`, the call a page's own `window.open` of a link ends in, with a recorder that launches nothing. */
export async function stubOpenExternal (app: ElectronApplication): Promise<void> {
  await app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { __opened: string[] }
    g.__opened = []
    shell.openExternal = (async (url: string) => { g.__opened.push(url) }) as typeof shell.openExternal
  })
}

/** What the recorder from `stubOpenExternal` was given. */
export const openedBySystem = async (app: ElectronApplication): Promise<string[]> => await app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened)

/** The links an app's page was sent, as its script kept them in `window.__links`. */
export const linksOf = async (view: Page): Promise<string[]> => await evaluateRetrying(view, () => (window as unknown as { __links?: string[] }).__links ?? [])

/** What the page's own buttons were answered, as its script kept it in `window.__answers`: `ask:true`, `is:false`, `is:error:denied`. */
const answersOf = async (view: Page): Promise<string[]> => await evaluateRetrying(view, () => (window as unknown as { __answers?: string[] }).__answers ?? [])

/**
 * The page of a site that takes links, found again at every read: a site nobody has allowed is let in as an app at its first
 * visit, and its tab then loads it again. A read of a page that is gone or not yet back answers as if it had nothing, and a press
 * of a button there does nothing. A button is pressed only while the page's tab is in front.
 */
export function sitePage (app: ElectronApplication, chrome: Page, url: string): { links: () => Promise<string[]>, answers: () => Promise<string[]>, click: (button: 'ask' | 'is') => Promise<void> } {
  // The tab is not showing while another is in front, and no page shows then: the last page seen stands for it until it is closed.
  let last: Page | undefined
  const viewNow = (): Page | undefined => {
    last = findViewShowing(app, chrome, url) as Page | undefined ?? last
    return last === undefined || last.isClosed() ? undefined : last
  }
  const read = async <T>(from: (view: Page) => Promise<T>, none: T): Promise<T> => {
    const view = viewNow()
    if (view === undefined) return none
    try {
      return await from(view)
    } catch {
      return none
    }
  }
  return {
    links: async () => await read(linksOf, []),
    answers: async () => await read(answersOf, []),
    click: async (button) => { await read(async (view) => { await view.click(`#${button}`, { timeout: 5000 }) }, undefined) }
  }
}

/** Presses the button until the page answers something new, and says what: a page being replaced answers nothing, so the press is made again. */
export async function pressAndRead (site: ReturnType<typeof sitePage>, button: 'ask' | 'is'): Promise<string> {
  const before = (await site.answers()).length
  await site.click(button)
  return await waitFor(async () => (await site.answers()).length > before, 20_000) ? (await site.answers())[before] ?? 'none' : 'none'
}

/** Brings the tab `siteTab` holding the page `siteView` back in front, after a link opened another. */
export async function backToSite (chrome: Page, siteView: Page, siteTab: string | undefined): Promise<void> {
  await chrome.click(`.tab[data-id="${String(siteTab)}"]`)
  await waitFor(async () => (await evaluateRetrying(siteView, () => document.visibilityState)) === 'visible')
}

/** The three choices of a link scheme, as the Link schemes page words them. */
export type SchemeChoice = 'Ask each time' | 'Open through Orivon' | 'Don\'t open through Orivon'

/** The detail of `scheme` on the Link schemes page, once the line of the scheme has been pressed and the detail is drawn for it. */
export async function showScheme (page: Page, scheme: string): Promise<Locator> {
  const detail = page.locator('#scheme-detail')
  const shown = async (): Promise<boolean> => (await detail.locator('.ls-scheme').textContent({ timeout: 1000 }).catch(() => null)) === `${scheme}:`
  // The page draws again whenever the registry announces a change: the line is pressed until the scheme it names is the one shown.
  const ok = await waitFor(async () => {
    if (await shown()) return true
    await page.locator('.ls-line', { has: page.locator('.ls-name', { hasText: new RegExp(`^${scheme}:$`) }) }).click({ timeout: 3000 }).catch(() => undefined)
    return await shown()
  }, 20_000)
  if (!ok) throw new Error(`the Link schemes page did not show ${scheme}:`)
  return detail
}

/** The radio of `choice` for `scheme` in the detail `showScheme` returned: its name begins with the choice's words, which "Don't open through Orivon" also holds in the middle. */
export const choiceRadio = (detail: Locator, scheme: string, choice: SchemeChoice): Locator => detail.getByRole('radio', { name: new RegExp(`^${choice.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} for ${scheme}:`) })

/** Which choice of the detail is the one in use, by its radio; empty when none is checked. */
export async function choiceInUse (detail: Locator): Promise<string> {
  return await detail.locator('[role="radio"][aria-checked="true"] .ls-ox b').first().textContent({ timeout: 3000 }).catch(() => '') ?? ''
}

/** What main holds as the choice of `scheme`, asked from Settings the way the page asks: the choice in use and the rows that can open the scheme. */
export async function linkChoiceOf (page: Page, scheme: string): Promise<{ current: string, openers: Array<{ id: string, name: string }> } | undefined> {
  type Snapshot = { rows: Array<{ id: string, name: string }>, groups: Array<{ type: string, key: string, linkChoice?: { current: string, openers: Array<{ id: string }> } }> }
  const list = await page.evaluate(async () => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', { type: 'list' })) as Snapshot
  const choice = list.groups.find((group) => group.type === 'link-scheme' && group.key === scheme)?.linkChoice
  return choice === undefined ? undefined : { current: choice.current, openers: choice.openers.map((opener) => ({ id: opener.id, name: list.rows.find((row) => row.id === opener.id)?.name ?? '' })) }
}

/** The Link schemes page after a load of its own, drawn again from what main holds. */
export async function reloaded (page: Page): Promise<void> {
  await page.reload()
  await page.waitForLoadState('load')
  await page.waitForSelector('#scheme-detail')
}

/** Every line of the page's list of schemes as the person reads it, the scheme and its choice in words (`magnet: Ask each time`), sorted. */
export async function schemeLines (page: Page): Promise<string[]> {
  const lines = await page.locator('.ls-line').evaluateAll((each) => each.map((line) => `${line.querySelector('.ls-name')?.textContent ?? ''} ${line.querySelector('.ls-text small')?.textContent ?? ''}`))
  return lines.sort()
}

/** The schemes a link-scheme row the build adds at a profile's first start declares, each once and but `except`, read from the list main sends the page, so a row added to the build is expected with no change in a spec. */
export async function packetSchemes (page: Page, except: readonly string[]): Promise<string[]> {
  const list = await page.evaluate(async () => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', { type: 'list' })) as { rows: Array<{ id: string, key: string, type: string, builtIn: boolean }> }
  const declared = list.rows.filter((row) => row.type === 'link-scheme' && !row.builtIn && isPacketRow(row)).map((row) => row.key)
  return [...new Set(declared)].filter((scheme) => !except.includes(scheme)).sort()
}

/** The words of the PATH strip over the Link schemes page: what is clicked, the choice, and what happens. */
export async function pathWords (page: Page): Promise<string[]> {
  return (await page.locator('.path-strip .path-word').allTextContents()).map((words) => words.trim())
}
