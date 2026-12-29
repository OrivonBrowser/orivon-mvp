// What the shell shows of a tab whose renderer is ended on purpose and loaded again, read the way a person sees it: the tab strip's
// crashed mark, the sad-tab card, the colour painted behind a dead page, and whether the page is loading; and, in the main process, each
// event of the page and what the shell showed at it. The renderer is ended the way the shell ends one on purpose, with
// `forcefullyCrashRenderer()`, and the page is loaded again in the same turn or once the renderer is gone. `watchTab` and `readTabWatch`
// record the same things over a stretch of a real run, as each one changes.
import type { ElectronApplication, Page } from 'playwright'
import { delay, popoverShown } from '../support/smoke-helpers.mjs'
import { partitionFor } from '../../src/broker/grants/origin-hash.js'
import { eventually } from './app-update-support.js'
import { readAt } from './app-update-worker-support.js'

/** What the shell shows of the tab at one moment. */
export interface TabState {
  /** The strip's mark for the tab (`.tab.crashed`), or undefined when no tab of that title is in the strip. */
  readonly crashed: boolean | undefined
  /** Whether the sad-tab card is open. */
  readonly card: boolean
  /** The colour the shell painted behind the page's view: Electron's default while the page lives, the shell's page colour while it is dimmed. */
  readonly backing: string
  readonly loading: boolean
  readonly url: string
}

/** The tab at `address`, as the shell shows it: from the strip of the chrome page, the card overlay, and the main process. */
export async function stateOf (app: ElectronApplication, chrome: Page, address: string, title: string): Promise<TabState> {
  const crashed = await chrome.evaluate((wanted) => Array.from(document.querySelectorAll<HTMLElement>('.tab')).find((tab) => (tab.querySelector('.title')?.textContent ?? '').includes(wanted))?.classList.contains('crashed'), title)
  const card = await popoverShown(app, 'overlay=sad-tab')
  const own = await app.evaluate(({ webContents }, target) => {
    const tab = webContents.getAllWebContents().find((contents) => !contents.isDestroyed() && contents.getURL() === target)
    if (tab === undefined) return { backing: 'no page', loading: false, url: 'no page at the address' }
    const backing = (globalThis as unknown as { __orivonDevViewBackgrounds?: Map<number, string> }).__orivonDevViewBackgrounds?.get(tab.id) ?? 'none'
    return { backing, loading: tab.isLoading(), url: tab.getURL() }
  }, address)
  return { crashed, card, ...own }
}

const line = (state: TabState): string => `crashed=${String(state.crashed)} card=${String(state.card)} backing=${state.backing} loading=${String(state.loading)} url=${state.url}`

/** How the tab is loaded again: in the turn its renderer is ended in, or once the renderer is gone. */
export type EndWay = 'same-turn' | 'after-gone'

/**
 * Ends the renderer of the tab at `address` with the shell's own deliberate end and loads it again, in the way `way` says, and reads the
 * tab's state before, 200 ms after and 2 s after; then waits up to 20 s for the page to run again, so that an end that comes late shows. The
 * timeline is `watchTab`'s: each change of what the shell shows and each event of the page, with the end and the load asked for.
 */
export async function endOneTab (app: ElectronApplication, chrome: Page, address: string, title: string, way: EndWay): Promise<{ readonly before: TabState, readonly after200: TabState, readonly after2000: TabState, readonly back: boolean, readonly lines: string[] }> {
  // The strip is told a page's title a moment after the page has run, and a tab without it is no tab to read.
  await eventually(async () => (await stateOf(app, chrome, address, title)).crashed !== undefined, 10_000)
  const before = await stateOf(app, chrome, address, title)
  await watchTab(app, chrome, address, title)
  await app.evaluate(({ webContents }, { target, how }) => {
    const tab = webContents.getAllWebContents().find((contents) => !contents.isDestroyed() && contents.getURL() === target)
    if (tab === undefined) throw new Error(`no page at ${target}`)
    const holder = globalThis as unknown as { __tabWatch?: string[], __tabWatchFrom?: number }
    const note = (what: string): void => { holder.__tabWatch?.push(`+${String(Date.now() - (holder.__tabWatchFrom ?? 0))} ms ${what}`) }
    // Deferred, so the evaluate itself returns before the renderer goes.
    setTimeout(() => {
      note('the end is asked for')
      tab.forcefullyCrashRenderer()
      if (how === 'same-turn') {
        tab.reloadIgnoringCache()
        note('the load is asked for, in the same turn')
      } else {
        tab.once('render-process-gone', () => {
          tab.reloadIgnoringCache()
          note('the load is asked for, once the renderer is gone')
        })
      }
    }, 0)
  }, { target: address, how: way })
  await delay(200)
  const after200 = await stateOf(app, chrome, address, title)
  await delay(1_800)
  const after2000 = await stateOf(app, chrome, address, title)
  const back = await eventually(async () => (await readAt(app, address))?.ran === 'A', 20_000)
  const timeline = await readTabWatch(app, chrome)
  return {
    before,
    after200,
    after2000,
    back,
    lines: [`before the end: ${line(before)}`, ...timeline, `200 ms after: ${line(after200)}`, `2 s after: ${line(after2000)}`, `the page runs again within 20 s more: ${String(back)}`]
  }
}

/**
 * Starts recording what the shell shows of the tab at `address` from now on: each change of its backing, loading, card and address (looked
 * at every 25 ms), each event of the page, and each change of the strip's crashed mark of the tab titled `title`, each with the milliseconds
 * since this call. Returns the tab's state now.
 */
export async function watchTab (app: ElectronApplication, chrome: Page, address: string, title: string): Promise<string> {
  const began = Date.now()
  await chrome.evaluate(({ wanted, from }) => {
    const log: string[] = []
    const holder = window as unknown as { __crashedLog?: string[] }
    holder.__crashedLog = log
    let last = ''
    const read = (): void => {
      const tab = Array.from(document.querySelectorAll<HTMLElement>('.tab')).find((candidate) => (candidate.querySelector('.title')?.textContent ?? '').includes(wanted))
      const now = tab === undefined ? 'no tab' : String(tab.classList.contains('crashed'))
      if (now !== last) { last = now; log.push(`+${String(Date.now() - from)} ms strip crashed=${now}`) }
    }
    read()
    new MutationObserver(read).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true })
  }, { wanted: title, from: began })
  return await app.evaluate(({ webContents, BaseWindow }, { target, from }) => {
    const tab = webContents.getAllWebContents().find((contents) => !contents.isDestroyed() && contents.getURL() === target)
    if (tab === undefined) throw new Error(`no page at ${target}`)
    /** Whether a loading-screen view (the cover an update puts over a tab) is up in any window. */
    const coverUp = (): boolean => {
      const visible = (view: { children?: unknown[] }): boolean => ((view.children ?? []) as Array<{ webContents?: { getURL: () => string }, getVisible?: () => boolean, children?: unknown[] }>)
        .some((child) => (child.webContents?.getURL().includes('overlay=loading-screen') === true && child.getVisible?.() !== false) || visible(child))
      return BaseWindow.getAllWindows().some((win) => visible(win.contentView as unknown as { children?: unknown[] }))
    }
    /** The colour behind the tab's view, whether it loads, whether the sad-tab card is open, whether a cover is up, and its address, as one line. */
    const shown = (page: Electron.WebContents): string => {
      const globals = globalThis as unknown as { __orivonDevPopoverShown?: Set<number>, __orivonDevViewBackgrounds?: Map<number, string> }
      const card = webContents.getAllWebContents().some((contents) => !contents.isDestroyed() && contents.getURL().includes('overlay=sad-tab') && globals.__orivonDevPopoverShown?.has(contents.id) === true)
      return `backing=${globals.__orivonDevViewBackgrounds?.get(page.id) ?? 'none'} loading=${String(page.isLoading())} card=${String(card)} cover=${String(coverUp())} url=${page.getURL()}`
    }
    const holder = globalThis as unknown as { __tabWatch?: string[], __tabWatchFrom?: number, __tabWatchTimer?: ReturnType<typeof setInterval> }
    if (holder.__tabWatchTimer !== undefined) clearInterval(holder.__tabWatchTimer)
    const log: string[] = []
    holder.__tabWatch = log
    holder.__tabWatchFrom = from
    let last = shown(tab)
    log.push(`+0 ms start: ${last}`)
    const stamp = (): string => `+${String(Date.now() - from)} ms`
    for (const event of ['render-process-gone', 'did-start-loading', 'did-navigate', 'dom-ready', 'did-stop-loading'] as const) tab.on(event as 'dom-ready', () => { log.push(`${stamp()} event ${event}: ${shown(tab)}`) })
    holder.__tabWatchTimer = setInterval(() => {
      if (tab.isDestroyed()) return
      const now = shown(tab)
      if (now !== last) { last = now; log.push(`${stamp()} sampled: ${now}`) }
    }, 25)
    return last
  }, { target: address, from: began })
}

/** Stops the recording `watchTab` started and returns its lines, the strip's marks merged in by time. */
export async function readTabWatch (app: ElectronApplication, chrome: Page): Promise<string[]> {
  const main = await app.evaluate(() => {
    const holder = globalThis as unknown as { __tabWatch?: string[], __tabWatchTimer?: ReturnType<typeof setInterval> }
    if (holder.__tabWatchTimer !== undefined) clearInterval(holder.__tabWatchTimer)
    delete holder.__tabWatchTimer
    return holder.__tabWatch ?? []
  })
  const strip = await chrome.evaluate(() => (window as unknown as { __crashedLog?: string[] }).__crashedLog ?? [])
  const at = (entry: string): number => Number(/^\+(\d+) ms/.exec(entry)?.[1] ?? 0)
  return [...main, ...strip].sort((a, b) => at(a) - at(b))
}

/**
 * Starts recording, for every page that runs in the partition of `origin` (the ones there are and the ones made from now on), when it is
 * made, loads, commits, fails to load, loses its renderer and is destroyed, with the milliseconds since this call.
 */
export async function watchPages (app: ElectronApplication, origin: string): Promise<void> {
  const began = Date.now()
  await app.evaluate(({ app: main, session, webContents }, { partition, from }) => {
    const holder = globalThis as unknown as { __pageWatch?: string[] }
    if (holder.__pageWatch !== undefined) return
    const log: string[] = []
    holder.__pageWatch = log
    const own = session.fromPartition(partition)
    const watch = (contents: Electron.WebContents): void => {
      if (contents.session !== own) return
      const id = contents.id
      // The address the page showed last, kept for the moment it is destroyed and has none to say.
      let last = ''
      const where = (): string => {
        try { last = contents.getURL() } catch { return `${last} (destroyed)` }
        return last
      }
      const note = (what: string): void => { log.push(`+${String(Date.now() - from)} ms wc=${String(id)} ${what} url=${where()}`) }
      for (const event of ['render-process-gone', 'did-start-loading', 'did-navigate', 'did-stop-loading', 'destroyed'] as const) contents.on(event as 'destroyed', () => { note(event) })
      contents.on('did-fail-load', (_event, code, description) => { note(`did-fail-load ${String(code)} ${description}`) })
      contents.on('did-start-navigation', (details) => { if (details.isMainFrame) note(`did-start-navigation to ${details.url}`) })
      // Who closes the page: the first lines of the stack of the call, to tell the settling's close from any other.
      const closeIt = contents.close.bind(contents)
      contents.close = (options?: Electron.CloseOpts): void => {
        note(`close() called by ${(new Error().stack ?? '').split('\n').slice(2, 6).map((frame) => frame.trim().replace(/\(.*[\\/]/, '(')).join(' < ')}`)
        closeIt(options)
      }
    }
    for (const contents of webContents.getAllWebContents()) watch(contents)
    main.on('web-contents-created', (_event, contents) => {
      if (contents.session === own) log.push(`+${String(Date.now() - from)} ms wc=${String(contents.id)} made type=${contents.getType()}`)
      watch(contents)
    })
  }, { partition: partitionFor(origin), from: began })
}

/** The lines `watchPages` recorded, oldest first. */
export async function readPageWatch (app: ElectronApplication): Promise<string[]> {
  return await app.evaluate(() => (globalThis as unknown as { __pageWatch?: string[] }).__pageWatch ?? [])
}

/**
 * What the partition's service workers and Cache Storage are doing when the origin has not settled: the workers that run, the
 * processes, and whether each of the two removals ends by itself on its own within 8 s. Run once, after the settling has had its time.
 */
export async function diagnoseUnsettled (app: ElectronApplication, origin: string): Promise<string[]> {
  return await app.evaluate(async ({ app: main, session }, { partition, target }) => {
    const own = session.fromPartition(partition)
    const lines: string[] = []
    const race = async (what: string, work: Promise<unknown>): Promise<void> => {
      const began = Date.now()
      const result = await Promise.race([work.then(() => 'ended', (error: unknown) => `failed: ${String(error)}`), new Promise<string>((resolve) => { setTimeout(() => { resolve('no end') }, 8_000) })])
      lines.push(`${what}: ${result} after ${String(Date.now() - began)} ms`)
    }
    lines.push(`running workers: ${JSON.stringify(Object.values(own.serviceWorkers.getAllRunning()).map((worker) => ({ script: worker.scriptUrl, process: worker.renderProcessId, version: worker.versionId })))}`)
    lines.push(`processes: ${JSON.stringify(main.getAppMetrics().map((metric) => `${String(metric.pid)} ${metric.type}${metric.name === undefined ? '' : ` ${metric.name}`}`))}`)
    await race('removing Cache Storage alone', own.clearStorageData({ origin: target, storages: ['cachestorage'] }))
    await race('removing service workers alone', own.clearStorageData({ origin: target, storages: ['serviceworkers'] }))
    return lines
  }, { partition: partitionFor(origin), target: origin })
}
