// What e2e-dev-site.test.ts needs beyond built-site-support.ts: the expectation of a site under development, a read of the page's visible text and of what a hot
// update keeps, a shell command run for the change made to the project's source, and a wait for the text a change brings.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { ElectronApplication } from 'playwright'
import { MARKER_ATTRIBUTE, evaluateAt, siteAt, unlessNotStarted } from './built-site-support.js'
import type { ConsoleEntry, SiteServer } from './built-site-support.js'

/** Whether the document a change reached is the one the page had (a hot update) or a new one (the dev server reloaded the page), as the expectation asks for it. */
export type DocumentAfter = 'kept' | 'reloaded' | 'either'

/**
 * What a site under development should show. `pages` are read as the built-site spec reads them: the title and the marker (`data-marker` of `<html>`) the page's own
 * scripts write once they ran. `hot`, when the change to the source is made by `ORIVON_DEV_SITE_EDIT`, says what the page shows before it (`before`, a text that is in
 * the page while `after` is not) and after it (`after`, which may contain `before`), and what becomes of the document.
 */
export interface DevExpectation {
  readonly pages: ReadonlyArray<{ readonly path: string, readonly title: string, readonly marker: string }>
  readonly hot?: { readonly before: string, readonly after: string, readonly document?: DocumentAfter }
}

/** The expectation in `path`, or why it is none. */
export function devExpectationAt (path: string): DevExpectation {
  const read = JSON.parse(readFileSync(path, 'utf8')) as Partial<DevExpectation>
  const pages = read.pages
  const hot = read.hot
  const sound = Array.isArray(pages) && pages.length > 0
    && pages.every((page) => typeof page.path === 'string' && page.path.startsWith('/') && typeof page.title === 'string' && typeof page.marker === 'string' && page.marker !== '')
    && (hot === undefined || (typeof hot.before === 'string' && typeof hot.after === 'string' && hot.before !== '' && hot.after !== '' && hot.after !== hot.before
      && (hot.document === undefined || hot.document === 'kept' || hot.document === 'reloaded' || hot.document === 'either')))
  if (!sound) throw new Error(`${path} is no expectation: it must hold pages, each with a path, a title and a marker, and may hold hot ({ before, after, document? }) with two different texts, and holds ${JSON.stringify(read)}`)
  return read as DevExpectation
}

/** The address of the site under development, as the spec was given it. */
export function developmentSiteAt (address: string): SiteServer {
  try {
    return siteAt(address)
  } catch {
    throw new Error(`ORIVON_DEV_SITE_URL must be an http address on this computer with a port (http://127.0.0.1:<port>), and is ${JSON.stringify(address)}`)
  }
}

/**
 * What a page of a site under development reads like. `policy` says whether the tab runs under the policy of a registered site, and is read by trying an inline script,
 * which that policy refuses: a dev server may replace `window.fetch` itself, so the routed fetch of the built-site spec does not tell one tab from the other here.
 */
export interface DevPage {
  readonly title: string
  readonly marker: string | null
  readonly policy: boolean
  readonly ready: string
}

const POLICY_PROBE_TEXT = 'window.__devSitePolicyProbe = 1'
/** The hash the console names for the probe's own refusal, so that the spec leaves that one message out when it reads the page's. */
const POLICY_PROBE_HASH = createHash('sha256').update(POLICY_PROBE_TEXT).digest('base64')

/** The console messages of the page itself: the refusal of the spec's own probe script is not one. */
export const withoutProbe = (entries: readonly ConsoleEntry[]): ConsoleEntry[] => entries.filter((entry) => !entry.message.includes(POLICY_PROBE_HASH))

const PAGE_PROBE = `(() => {
  const script = document.createElement('script')
  script.textContent = ${JSON.stringify(POLICY_PROBE_TEXT)}
  document.head.appendChild(script)
  const ran = window.__devSitePolicyProbe === 1
  delete window.__devSitePolicyProbe
  script.remove()
  return { title: document.title, marker: document.documentElement.getAttribute('${MARKER_ATTRIBUTE}'), policy: !ran, ready: document.readyState }
})()`

const pause = async (ms: number): Promise<void> => { await new Promise((done) => setTimeout(done, ms)) }

export const readDevPage = async (app: ElectronApplication, url: string): Promise<DevPage | undefined> => await evaluateAt<DevPage>(app, url, PAGE_PROBE)

/** Polls the page whose document was loaded from `url` until `done` accepts its state, or `timeoutMs` pass; the last state read either way. */
export async function waitForDevPage (app: ElectronApplication, url: string, done: (state: DevPage) => boolean, timeoutMs: number): Promise<DevPage | undefined> {
  const deadline = Date.now() + timeoutMs
  let last: DevPage | undefined
  for (;;) {
    last = await readDevPage(app, url).catch(unlessNotStarted) ?? last
    if (last !== undefined && done(last)) return last
    if (Date.now() > deadline) return last
    await pause(300)
  }
}

export interface Shown {
  readonly text: string
  /** The value the spec put on `window` before the change: it survives a hot update and is lost when the document is replaced. */
  readonly kept: string | null
  /** Where the document began, in the page's own clock: the same for one document, different for the next one. */
  readonly origin: number
}

const SHOWN = `(() => ({ text: document.body ? document.body.innerText : '', kept: window.__devSiteKept ?? null, origin: performance.timeOrigin }))()`

export const readShown = async (app: ElectronApplication, url: string): Promise<Shown | undefined> => await evaluateAt<Shown>(app, url, SHOWN)

/** Puts a value on the page's `window`, for `readShown` to find after a change. */
export const keepOnWindow = async (app: ElectronApplication, url: string): Promise<boolean> => await evaluateAt<boolean>(app, url, `(() => { window.__devSiteKept = 'kept'; return true })()`) === true

/** Polls the page whose document was loaded from `url` until its visible text satisfies `done`, or `timeoutMs` pass; the last read either way, and how long it took. */
export async function waitForText (app: ElectronApplication, url: string, done: (text: string) => boolean, timeoutMs: number): Promise<{ readonly shown: Shown | undefined, readonly ok: boolean, readonly ms: number }> {
  const started = Date.now()
  let last: Shown | undefined
  for (;;) {
    last = await readShown(app, url).catch(unlessNotStarted) ?? last
    if (last !== undefined && done(last.text)) return { shown: last, ok: true, ms: Date.now() - started }
    if (Date.now() - started > timeoutMs) return { shown: last, ok: false, ms: Date.now() - started }
    await pause(250)
  }
}

/** Runs `command` through the shell, as the person who made the change would, and says how it ended. */
export async function runShell (command: string, timeoutMs: number): Promise<{ readonly code: number, readonly said: string }> {
  return await new Promise((done) => {
    execFile('sh', ['-c', command], { timeout: timeoutMs, maxBuffer: 1 << 20 }, (error, stdout, stderr) => {
      const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 1
      done({ code, said: `${stdout}${stderr}`.trim().split('\n').slice(-3).join(' | ') })
    })
  })
}
