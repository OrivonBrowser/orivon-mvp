// What the worker specs of an installed app read from a tab: the page's own build, the worker that controls it and
// the one waiting behind it, the caches the origin holds, what the page kept in its own storage, which session the tab
// runs in, and which build the shell's mark says it cleared the origin's workers and caches for. A reading is taken only
// after it has stayed the same for a hold, since a worker's update arrives some time after the page that asked for it.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { CLEARED_MARKS_DIRECTORY } from '../../src/main/sessions/website-workers.js'
import { delay, findChrome, tabIds } from '../support/smoke-helpers.mjs'
import { pinOf, profileOf } from './app-update-support.js'

/** What a worker answers to `state`: a build alone, or its build, the names of its caches and the build each cache's `app.js` is of. */
export interface WorkerAnswer { readonly build?: string, readonly caches?: readonly string[], readonly held?: readonly string[], readonly silent?: true, readonly error?: string }

export interface Reading {
  /** `data-build` of the document (what the HTML said), and `data-ran` (what its `app.js` said it is). */
  readonly page: string | null
  readonly ran: string | null
  /** How the page's own worker registration ended. */
  readonly registered: string | null
  readonly controlled: boolean
  readonly controller: WorkerAnswer | null
  readonly active: WorkerAnswer | null
  readonly waiting: WorkerAnswer | null
  readonly installing: WorkerAnswer | null
  readonly caches: readonly string[]
  readonly held: readonly string[]
  /** What `orivon.app.grants()` said when the document loaded: `granted:<capabilities>`, `rejected:<code>`, `no-orivon`, or `pending`. */
  readonly grants: string
  /** What the page found in local storage and IndexedDB, `<local>/<idb>`, each the build that first wrote it; `pending` until the page has read both. */
  readonly kept: string
}

/** Runs in the page; every worker it asks has two and a half seconds to answer. A cache is read by `match` with its name, since opening it would create it again where a worker has just deleted it. */
const READ_IN_PAGE = `(async () => {
  const within = (promise, ms) => Promise.race([promise, new Promise((resolve) => { setTimeout(resolve, ms, undefined) })])
  const ask = async (worker) => {
    if (worker === null || worker === undefined) return null
    const channel = new MessageChannel()
    const answer = new Promise((resolve) => { channel.port1.onmessage = (event) => { resolve(event.data) } })
    try { worker.postMessage('state', [channel.port2]) } catch (error) { return { error: String(error) } }
    const data = await within(answer, 2500)
    return data === undefined ? { silent: true } : typeof data === 'string' ? { build: data } : data
  }
  const registration = await navigator.serviceWorker.getRegistration()
  const names = (await caches.keys()).sort()
  const held = []
  for (const name of names) {
    const hit = await caches.match('/app.js', { cacheName: name })
    const found = hit === undefined ? null : /dataset\\.ran = "([^"]*)"/.exec(await hit.text())
    held.push(found === null ? '-' : found[1])
  }
  const [controller, active, waiting, installing] = await Promise.all([
    ask(navigator.serviceWorker.controller),
    ask(registration && registration.active),
    ask(registration && registration.waiting),
    ask(registration && registration.installing)
  ])
  const body = document.body
  return JSON.stringify({
    page: body && body.dataset.build || null,
    ran: body && body.dataset.ran || null,
    registered: body && body.dataset.registered || null,
    controlled: navigator.serviceWorker.controller !== null,
    controller, active, waiting, installing,
    grants: body && body.dataset.grants || 'pending',
    kept: body && body.dataset.kept || 'pending',
    caches: names, held
  })
})()`

/** What the newest tab at `url` says for `expression`, or why it said nothing. */
export async function evalAt (app: ElectronApplication, url: string, expression: string, ms = 15_000): Promise<string> {
  return await app.evaluate(async ({ webContents }, { address, code, limit }) => {
    const tab = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL() === address).sort((a, b) => b.id - a.id)[0]
    if (tab === undefined) return 'no tab'
    try {
      return String(await Promise.race([tab.executeJavaScript(code), new Promise((resolve) => { setTimeout(resolve, limit, 'no answer') })]))
    } catch (error) {
      return `threw ${String(error)}`
    }
  }, { address: url, code: expression, limit: ms })
}

/** The newest tab at `url`'s reading, or null while it is not a page that has run its script. */
export async function readAt (app: ElectronApplication, url: string): Promise<Reading | null> {
  const raw = await evalAt(app, url, READ_IN_PAGE)
  try {
    return JSON.parse(raw) as Reading
  } catch {
    return null
  }
}

/** How many live tabs show `url`. */
export async function tabsAt (app: ElectronApplication, url: string): Promise<number> {
  return await app.evaluate(({ webContents }, address) => webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL() === address).length, url)
}

/** `shared` when the newest tab at `url` runs in the session websites run in, else the folder of the partition it runs in. */
export async function sessionOf (app: ElectronApplication, url: string): Promise<string> {
  return await app.evaluate(({ webContents, session }, address) => {
    const tab = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL() === address).sort((a, b) => b.id - a.id)[0]
    if (tab === undefined) return 'no tab'
    if (tab.session === session.defaultSession) return 'shared'
    return `partition ${String(tab.session.storagePath).split(/[\\/]/).pop() ?? '?'}`
  }, url)
}

/** The build the profile's mark says the workers and caches of `origin` were cleared for, or undefined while there is no mark. */
export function clearedMarkOf (app: ElectronApplication, origin: string): string | undefined {
  try {
    return readFileSync(join(profileOf(app), CLEARED_MARKS_DIRECTORY, originHash(origin)), 'utf8').trim() || undefined
  } catch {
    return undefined
  }
}

/** The bundle hash the pin of `origin` records, or undefined while there is no pin. */
export function pinnedBuildOf (app: ElectronApplication, origin: string): string | undefined {
  try {
    return (JSON.parse(readFileSync(join(profileOf(app), 'apps', originHash(origin), 'pin.json'), 'utf8')) as { bundleHash?: string }).bundleHash
  } catch {
    return undefined
  }
}

/** How a mark reads against the pin's build: `pin` when it names it, `none` when there is no mark, else what it names (`live` for a first visit's, `other` for another build's). */
export const markNote = (mark: string | undefined, pinBuild: string | undefined): string => mark === undefined ? 'none' : mark === pinBuild ? 'pin' : mark === 'live' ? 'live' : 'other'

export interface Settled {
  readonly reading: Reading | null
  /** True when the reading stayed the same for the hold with no worker installing; false when the budget ran out first. */
  readonly settled: boolean
}

/**
 * The reading of the newest tab at `url` once it has run its script, no worker is installing and the reading has not changed
 * for `holdMs`; or the last reading and `settled: false` when `budgetMs` ran out first.
 */
export async function settledReading (app: ElectronApplication, url: string, holdMs = 8_000, budgetMs = 60_000): Promise<Settled> {
  const deadline = Date.now() + budgetMs
  let last = ''
  let since = 0
  let latest: Reading | null = null
  for (;;) {
    const reading = await readAt(app, url)
    const key = reading === null ? '' : JSON.stringify(reading)
    if (reading !== null) latest = reading
    if (reading === null || reading.ran === null || reading.installing !== null) {
      last = ''
    } else if (key !== last) {
      last = key
      since = Date.now()
    } else if (Date.now() - since >= holdMs) {
      return { reading, settled: true }
    }
    if (Date.now() >= deadline) return { reading: latest, settled: false }
    await delay(500)
  }
}

/** The build an answer names: `-` for no worker, `?` for one that did not answer, `!` for one that could not be asked. */
const buildOf = (answer: WorkerAnswer | null): string => answer === null ? '-' : answer.silent === true ? '?' : answer.error !== undefined ? '!' : answer.build ?? '-'

const joined = (names: readonly string[]): string => names.length === 0 ? '-' : names.join(',')

/**
 * One line: what the page says, what its script ran, the worker that controls it, the caches and the build each holds, the
 * workers active, waiting and installing, what the page's grants call said when it loaded, what the page kept in its storage, the version the pin records, the cleared mark and the session. A worker that answers with
 * other caches than the page reads adds what it sees.
 */
export function describeReading (settled: Settled, extra: { readonly pin: string, readonly mark: string, readonly session: string }): string {
  const { reading } = settled
  if (reading === null) return `NO READING pin=${extra.pin} mark=${extra.mark} session=${extra.session}`
  const workerCaches = reading.controller?.caches
  const disagrees = workerCaches !== undefined && (joined(workerCaches) !== joined(reading.caches) || joined(reading.controller?.held ?? []) !== joined(reading.held))
  return [
    `page=${reading.page ?? '-'}`,
    `ran=${reading.ran ?? '-'}`,
    `worker=${reading.controlled ? buildOf(reading.controller) : 'none'}`,
    `caches=${joined(reading.caches)}`,
    `held=${joined(reading.held)}`,
    `reg=${buildOf(reading.active)}/${buildOf(reading.waiting)}/${buildOf(reading.installing)}`,
    `grants=${reading.grants}`,
    `kept=${reading.kept}`,
    `pin=${extra.pin}`,
    `mark=${extra.mark}`,
    `session=${extra.session}`,
    ...(disagrees ? [`workerSees=${joined(workerCaches)}/${joined(reading.controller?.held ?? [])}`] : []),
    ...(settled.settled ? [] : ['UNSETTLED'])
  ].join(' ')
}

/** The version the pin of `origin` records, or `-` while there is none. */
export const pinnedVersionOf = (app: ElectronApplication, origin: string): string => pinOf(app, origin)?.version ?? '-'

/** Reloads the first tab, the way the shell's reload command does. */
export async function reloadFirstTab (app: ElectronApplication): Promise<void> {
  const chrome = findChrome(app)
  const [tab] = await tabIds(chrome) as string[]
  await chrome.evaluate((id: string) => { (window as unknown as { orivonShell: { reload: (tab: string) => void } }).orivonShell.reload(id) }, tab as string)
}

/** Every page the browser holds, as `url loading|loaded`, for a line that says what a tab that never reached its address was doing. */
export async function pagesNow (app: ElectronApplication): Promise<string> {
  return await app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((contents) => !contents.isDestroyed()).map((contents) => `${contents.getURL()} ${contents.isLoading() ? 'loading' : 'loaded'}`).join(' | '))
}
