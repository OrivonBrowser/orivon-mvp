// What the specs of an installed site's history read from a tab: a page's own document, what the browser told it each time it was
// shown, and the shell's Back command pressed as a person presses it.
import type { ElectronApplication } from 'playwright'
import { findChrome, tabIds } from '../support/smoke-helpers.mjs'
import { evalAt } from './app-update-worker-support.js'

/** What a page of `history-site.mjs` says of its document and of the last time the browser showed it. */
export interface Shown {
  /** The document's own id: the same value after a Back means the browser kept the document. */
  readonly doc: string
  /** How many `pageshow` events the tab has received since it was opened, every page of the site counted: a document shown again adds one. */
  readonly count: number
  /** The last `pageshow` the document received: its page, and whether the browser said it was restored from the back-forward cache. */
  readonly last: { readonly page: string, readonly doc: string, readonly persisted: boolean, readonly type: string } | null
  /** The type and delivery of the navigation entry the document keeps, and whether a service worker controls it. */
  readonly entry: { readonly type: string, readonly delivery: string }
  readonly controlled: boolean
}

const READ_SHOWN = `(() => {
  const shows = JSON.parse(sessionStorage.getItem('shows') || '[]')
  const entry = performance.getEntriesByType('navigation')[0] || {}
  return JSON.stringify({ doc: window.__doc, count: shows.length, last: shows.length === 0 ? null : shows[shows.length - 1], entry: { type: entry.type || 'none', delivery: entry.deliveryType === undefined ? 'unknown' : entry.deliveryType }, controlled: navigator.serviceWorker.controller !== null })
})()`

/** The newest tab at `url`'s document and what it was told when it was shown, or null while the document that answers is not the one of `page` (a navigation in flight already reads the address it is going to) or has not been shown yet. */
export async function shownAt (app: ElectronApplication, url: string, page: string): Promise<Shown | null> {
  const raw = await evalAt(app, url, READ_SHOWN)
  try {
    const shown = JSON.parse(raw) as Partial<Shown>
    return typeof shown.doc === 'string' && shown.last?.page === page ? shown as Shown : null
  } catch {
    return null
  }
}

/** The response headers a fetch of the tab's own address gets, as `name: value` lines; the policy header is only named. */
export async function documentHeaders (app: ElectronApplication, url: string): Promise<string> {
  return await evalAt(app, url, `fetch(location.href).then((response) => response.status + ' ' + [...response.headers].map(([name, value]) => name === 'content-security-policy' ? name + ': (' + value.length + ' characters)' : name + ': ' + value).join(' | '))`)
}

/** Has the newest page at `url` leave for `target` the way a link a person clicks does: the script runs with the user's gesture, so the browser's history rule for a page that was never interacted with does not skip the entry it adds. */
export async function assignAt (app: ElectronApplication, url: string, target: string): Promise<void> {
  await app.evaluate(async ({ webContents }, [address, destination]) => {
    const tab = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL() === address).sort((a, b) => b.id - a.id)[0]
    if (tab === undefined) return
    await Promise.race([tab.executeJavaScript(`location.assign(${JSON.stringify(destination)}); true`, true).catch(() => undefined), new Promise((resolve) => { setTimeout(resolve, 3_000) })])
  }, [url, target] as const)
}

/** Every page the browser holds with its address, the place of the shown entry in its history and the history itself, for a line that says where a tab went. */
export async function historiesNow (app: ElectronApplication): Promise<string> {
  return await app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && !contents.getURL().startsWith('orivon-shell:')).map((contents) => {
    const history = contents.navigationHistory
    return `${String(contents.id)} ${contents.getURL()} at ${String(history.getActiveIndex())} of [${history.getAllEntries().map((entry) => entry.url).join(' , ')}]`
  }).join(' | '))
}

/** Presses Back on the first tab, as the shell's own button does. */
export async function pressBack (app: ElectronApplication): Promise<void> {
  const chrome = findChrome(app)
  const [tab] = await tabIds(chrome) as string[]
  await chrome.evaluate((id: string) => { (window as unknown as { orivonShell: { back: (tab: string) => void } }).orivonShell.back(id) }, tab as string)
}
