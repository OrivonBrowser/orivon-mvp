// What the shell shows of a tab whose renderer is ended on purpose and loaded again, read the way a person sees it: the tab strip's
// crashed mark, the sad-tab card, the colour painted behind a dead page, and whether the page is loading; and, in the main process, each
// event of the page and what the shell showed at it. The renderer is ended the way the shell ends one on purpose, with
// `forcefullyCrashRenderer()`, and the page loads again in the same turn, as the settling does. `watchTab` and `readTabWatch` record the
// same things over a stretch of a real run, as each one changes.
import type { ElectronApplication, Page } from 'playwright'
import { delay, popoverShown } from '../support/smoke-helpers.mjs'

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

/**
 * Ends the renderer of the tab at `address` with the shell's own deliberate end and loads it again in the same turn, and reads the
 * tab's state before, 200 ms after and 2 s after, with every event the page had and what the shell had painted at it. Returns one line each.
 */
export async function endOneTab (app: ElectronApplication, chrome: Page, address: string, title: string): Promise<{ readonly before: TabState, readonly after200: TabState, readonly after2000: TabState, readonly lines: string[] }> {
  const before = await stateOf(app, chrome, address, title)
  await app.evaluate(({ webContents }, target) => {
    const tab = webContents.getAllWebContents().find((contents) => !contents.isDestroyed() && contents.getURL() === target)
    if (tab === undefined) throw new Error(`no page at ${target}`)
    const timeline: string[] = []
    ;(globalThis as unknown as { __ended?: string[] }).__ended = timeline
    const backing = (): string => (globalThis as unknown as { __orivonDevViewBackgrounds?: Map<number, string> }).__orivonDevViewBackgrounds?.get(tab.id) ?? 'none'
    const began = Date.now()
    const note = (what: string): void => { timeline.push(`+${String(Date.now() - began)} ms ${what}: backing=${backing()} loading=${String(tab.isLoading())}`) }
    for (const event of ['render-process-gone', 'did-start-loading', 'did-navigate', 'dom-ready', 'did-stop-loading'] as const) tab.on(event as 'dom-ready', () => { note(event) })
    // Deferred, so the evaluate itself returns before the renderer goes.
    setTimeout(() => {
      note('before the end')
      tab.forcefullyCrashRenderer()
      tab.reloadIgnoringCache()
      note('ended and loaded again')
    }, 0)
  }, address)
  await delay(200)
  const after200 = await stateOf(app, chrome, address, title)
  await delay(1_800)
  const after2000 = await stateOf(app, chrome, address, title)
  const timeline = await app.evaluate(() => (globalThis as unknown as { __ended?: string[] }).__ended ?? [])
  return {
    before,
    after200,
    after2000,
    lines: [`before the end: ${line(before)}`, ...timeline, `200 ms after: ${line(after200)}`, `2 s after: ${line(after2000)}`]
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
  return await app.evaluate(({ webContents }, { target, from }) => {
    const tab = webContents.getAllWebContents().find((contents) => !contents.isDestroyed() && contents.getURL() === target)
    if (tab === undefined) throw new Error(`no page at ${target}`)
    /** The colour behind the tab's view, whether it loads, whether the sad-tab card is open, and its address, as one line. */
    const shown = (page: Electron.WebContents): string => {
      const globals = globalThis as unknown as { __orivonDevPopoverShown?: Set<number>, __orivonDevViewBackgrounds?: Map<number, string> }
      const card = webContents.getAllWebContents().some((contents) => !contents.isDestroyed() && contents.getURL().includes('overlay=sad-tab') && globals.__orivonDevPopoverShown?.has(contents.id) === true)
      return `backing=${globals.__orivonDevViewBackgrounds?.get(page.id) ?? 'none'} loading=${String(page.isLoading())} card=${String(card)} url=${page.getURL()}`
    }
    const holder = globalThis as unknown as { __tabWatch?: string[], __tabWatchTimer?: ReturnType<typeof setInterval> }
    if (holder.__tabWatchTimer !== undefined) clearInterval(holder.__tabWatchTimer)
    const log: string[] = []
    holder.__tabWatch = log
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
