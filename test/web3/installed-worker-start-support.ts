// What a spec of a browser started on a profile that holds an installed site reads, and what it prints when a start does
// not show the site: the tab at the address, the page it ran, whether a worker controls it, and, for a start that stayed
// on the loading screen, what the tabs and the shell's service workers did from the moment the address was typed.
import type { ElectronApplication } from 'playwright'
import { mainOutput } from '../support/launch-electron.mjs'
import { findChrome, tabIds } from '../support/smoke-helpers.mjs'

/** What a tab at the address says about its document. `null` while the page has not run its script. */
export interface PageState {
  readonly ran: string | null
  readonly controlled: boolean
  readonly caches: readonly string[]
}

/** How many live tabs have committed a document at `url`. */
export async function tabsShowing (app: ElectronApplication, url: string): Promise<number> {
  return await app.evaluate(({ webContents }, address) => webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL() === address).length, url)
}

/** What the newest tab at `url` says for its document, or null when there is no such tab or it does not answer within 3 s (a page mid-navigation never does). */
export async function pageStateAt (app: ElectronApplication, url: string): Promise<PageState | null> {
  const raw = await app.evaluate(async ({ webContents }, address) => {
    const tab = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed() && contents.getURL() === address).sort((a, b) => b.id - a.id)[0]
    if (tab === undefined) return null
    const read = tab.executeJavaScript('(async () => JSON.stringify({ ran: document.body ? document.body.dataset.ran || null : null, controlled: navigator.serviceWorker.controller !== null, caches: await caches.keys() }))()').catch(() => null)
    return await Promise.race([read, new Promise<null>((resolve) => { setTimeout(resolve, 3_000, null) })]) as string | null
  }, url)
  return raw === null ? null : JSON.parse(raw) as PageState
}

/**
 * From now on the main process notes, in `globalThis.__startLog`, what every tab does (a navigation starting, committing, failing, the load
 * starting and stopping, the renderer going away) and what the shell's service workers do (registered, starting, running, stopped), each with
 * the seconds since this call. Only listeners are added: nothing the browser does is changed.
 */
export async function watchStart (app: ElectronApplication): Promise<void> {
  await app.evaluate(({ webContents, session, app: electron }) => {
    const store = globalThis as unknown as { __startLog?: string[] }
    const began = Date.now()
    const log: string[] = []
    store.__startLog = log
    const say = (text: string): void => { log.push(`+${((Date.now() - began) / 1000).toFixed(1)}s ${text}`) }
    const watched = new Set<number>()
    const watch = (contents: Electron.WebContents): void => {
      if (watched.has(contents.id)) return
      watched.add(contents.id)
      const tag = `tab${String(contents.id)}`
      for (const name of ['did-start-loading', 'did-stop-loading', 'dom-ready', 'did-finish-load', 'unresponsive', 'responsive', 'destroyed']) {
        contents.on(name as 'did-start-loading', () => { say(`${tag} ${name}`) })
      }
      contents.on('did-start-navigation', (event: unknown, ...rest: unknown[]) => {
        const details = event as { url?: string, isMainFrame?: boolean }
        say(`${tag} did-start-navigation ${String(details.url ?? rest[0])}${(details.isMainFrame ?? rest[2]) === false ? ' (a frame)' : ''}`)
      })
      contents.on('did-redirect-navigation', (event: unknown, ...rest: unknown[]) => { say(`${tag} did-redirect-navigation ${String((event as { url?: string }).url ?? rest[0])}`) })
      contents.on('did-navigate', (_event: unknown, address: string) => { say(`${tag} did-navigate ${address}`) })
      contents.on('did-fail-load', (_event: unknown, code: number, description: string, address: string) => { say(`${tag} did-fail-load ${String(code)} ${description} ${address}`) })
      contents.on('render-process-gone', (_event: unknown, details: { reason: string }) => { say(`${tag} render-process-gone ${details.reason}`) })
    }
    for (const contents of webContents.getAllWebContents()) watch(contents)
    electron.on('web-contents-created', (_event, contents) => { watch(contents) })
    const workers = session.defaultSession.serviceWorkers
    workers.on('registration-completed', (_event: unknown, details: { scope: string }) => { say(`worker registration-completed ${details.scope}`) })
    workers.on('running-status-changed', (details: unknown) => {
      const { versionId, runningStatus } = details as { versionId: number, runningStatus: string }
      say(`worker version ${String(versionId)} ${runningStatus}`)
    })
  })
}

/** What `watchStart` noted. */
export async function startLogOf (app: ElectronApplication): Promise<string[]> {
  return await app.evaluate(() => (globalThis as unknown as { __startLog?: string[] }).__startLog ?? [])
}

/** Every tab the browser holds with its committed address and whether it is loading or waiting for an answer, and the service workers that are running. */
export async function tabsNow (app: ElectronApplication): Promise<string> {
  return await app.evaluate(({ webContents, session }) => {
    const tabs = webContents.getAllWebContents().filter((contents) => !contents.isDestroyed()).map((contents) => `tab${String(contents.id)} [${contents.getURL()}] ${contents.isLoading() ? 'loading' : 'loaded'}${contents.isWaitingForResponse() ? ' waiting-for-response' : ''}`)
    const running = Object.entries(session.defaultSession.serviceWorkers.getAllRunning()).map(([id, info]) => `version ${id} ${info.scriptUrl}`)
    return `${tabs.join(' | ')} || running workers: ${running.length === 0 ? 'none' : running.join(', ')}`
  })
}

const NOISE = /dbind-WARNING|AT-SPI|MaxListenersExceededWarning|trace-warnings|Debugger ending|For help, see|ORIVON_WINDOW_NO_FOCUS|^\s*$/

/** What the main process wrote since it launched, without the lines every launch writes. */
export function mainLinesOf (app: ElectronApplication): string[] {
  return mainOutput(app).split('\n').filter((line) => !NOISE.test(line)).map((line) => line.slice(0, 300))
}

/** Reloads the first tab, the way the shell's reload command does. */
export async function reloadFirstTab (app: ElectronApplication): Promise<void> {
  const chrome = findChrome(app)
  const [tab] = await tabIds(chrome) as string[]
  await chrome.evaluate((id: string) => { (window as unknown as { orivonShell: { reload: (tab: string) => void } }).orivonShell.reload(id) }, tab as string)
}
