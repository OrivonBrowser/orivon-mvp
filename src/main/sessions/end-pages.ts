// Ends the pages an app replaces (its earlier build, or the website that answered at its address) the way the shell ends a renderer on
// purpose, and deals with each once it is gone. Both ways an app runs use it: in a partition of its own the settling ends every page of the
// partition (`./website-workers-subsystem.ts`), and where websites run the pages of the origin are ended in the turn the app is about to be
// served, whether its pin moved or it is served for the first time. A page keeps running until its own new document commits, so one that is
// not ended could open or script a page a load has just brought, or write Cache Storage after it was removed. Tied to Electron: it drives
// a page's debugger, renderer and loads.

import type { WebContents } from 'electron'
import { isCarryPageUrl } from '../../loader/electron/carry-page.js'
import { markEndedOnPurpose, takeEndedOnPurpose } from '../diagnostics/crash-lookup.js'
import { isDashboardSessionFor } from '../newtab/dashboard-sessions.js'
import { blankPagesOf, isPopup, pagesInProcesses, pagesOfOrigin, processOf } from '../app-setup/pages-of-origin.js'
import { reloadStalePage } from './stale-pages.js'

/** Loads `page` again and resolves once the new document has committed, or the page is gone. */
export async function reloadAndWait (page: WebContents): Promise<void> {
  if (page.isDestroyed()) return
  await new Promise<void>((resolve) => {
    const done = (): void => { page.removeListener('did-navigate', done); page.removeListener('destroyed', done); resolve() }
    page.on('did-navigate', done)
    page.on('destroyed', done)
    reloadStalePage(page)
  })
}

/** Closes `page` and resolves once it is gone. It asks the page nothing first: a page cannot hold itself open. */
export async function closeAndWait (page: WebContents): Promise<void> {
  if (page.isDestroyed()) return
  await new Promise<void>((resolve) => {
    const done = (): void => { page.removeListener('destroyed', done); resolve() }
    page.on('destroyed', done)
    page.close({ waitForBeforeUnload: false })
  })
}

/** Whether `address` is an `https:` address of `origin`: the one kind of page that a load brings to the app's own document. */
export function isHttpsAddressOf (address: string, origin: string): boolean {
  try {
    const url = new URL(address)
    return url.protocol === 'https:' && url.origin === origin
  } catch {
    return false
  }
}

/** Whether `address` is an `https:` address of any origin. */
function isHttpsAddress (address: string): boolean {
  try {
    return new URL(address).protocol === 'https:'
  } catch {
    return false
  }
}

/** Resolves once `page`, which loads and has committed nothing yet, shows a document or stops loading, or is gone. A page that loads nothing has none to wait for. */
export async function showsFirstDocument (page: WebContents): Promise<void> {
  const waiting = (): boolean => !page.isDestroyed() && page.getURL() === '' && page.isLoading()
  if (!waiting()) return
  await new Promise<void>((resolve) => {
    const check = (): void => {
      if (waiting()) return
      page.removeListener('did-navigate', check)
      page.removeListener('did-stop-loading', check)
      page.removeListener('destroyed', check)
      resolve()
    }
    page.on('did-navigate', check)
    page.on('did-stop-loading', check)
    page.on('destroyed', check)
  })
}

/**
 * How long the pages that are to be ended are given, once their scripts are stopped, to finish what they have under way. A renderer ended
 * while it is writing Cache Storage can leave the removal of Cache Storage waiting for that write for good, and an origin that cannot be
 * cleared stays unsettled. Provisional: a field report of a removal that stays stuck would settle it.
 */
const DRAIN_MS = 250

/** How long stopping the scripts of a page may take before the page is ended all the same. */
const STOP_SCRIPTS_MS = 500

/**
 * Stops `page`'s scripts from starting any more work (its timers and its events), so that nothing new is written while what it has
 * under way finishes, and returns the way to let the debugger go. A page whose scripts cannot be stopped (its debugger is taken, it
 * refuses, it is gone) is left as it is: it is ended all the same.
 */
async function stopScripts (page: WebContents): Promise<(() => void) | undefined> {
  try {
    if (page.isDestroyed() || page.isCrashed() || page.debugger.isAttached()) return undefined
    page.debugger.attach('1.3')
  } catch {
    return undefined
  }
  const letGo = (): void => {
    try { page.debugger.detach() } catch { /* a page whose renderer is gone has no debugger to let go */ }
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      page.debugger.sendCommand('Emulation.setScriptExecutionDisabled', { value: true }),
      new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new Error('stopping the scripts took too long')) }, STOP_SCRIPTS_MS) })
    ])
  } catch {
    letGo()
    return undefined
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
  return letGo
}

/** How long a page may take to lose its renderer once it is ended before it is dealt with all the same. Provisional: a field report of a renderer that takes longer would settle it. */
const RENDERER_GONE_MS = 5_000

/**
 * Ends the renderer of `page` as the shell ends one on purpose, so it is no crash to report, and resolves once the renderer is gone, the
 * page is destroyed, or `RENDERER_GONE_MS` have passed. A load asked for before the renderer is gone is lost with it, so a page is loaded
 * only after. A page whose renderer is already gone needs no wait: the load that follows brings it back.
 */
function endRenderer (page: WebContents): Promise<void> {
  if (page.isDestroyed() || page.isCrashed()) return Promise.resolve()
  return new Promise<void>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (): void => {
      if (timer !== undefined) clearTimeout(timer)
      page.removeListener('render-process-gone', finish)
      page.removeListener('destroyed', finish)
      resolve()
    }
    markEndedOnPurpose(page.id)
    page.on('render-process-gone', finish)
    page.on('destroyed', finish)
    try {
      page.forcefullyCrashRenderer()
    } catch {
      takeEndedOnPurpose(page.id)
      finish()
      return
    }
    timer = setTimeout(() => { takeEndedOnPurpose(page.id); finish() }, RENDERER_GONE_MS)
  })
}

/**
 * Stops the scripts of every page of `pages`, waits `DRAIN_MS` when any stopped, then ends every renderer in one main-process turn, and
 * resolves once every renderer is gone. The debuggers are let go after. The caller starts it at once and loads nothing before it resolves.
 */
export async function endTogether (pages: readonly WebContents[]): Promise<void> {
  const letGo = await Promise.all(pages.map(stopScripts))
  if (letGo.some((release) => release !== undefined)) await new Promise<void>((resolve) => { setTimeout(resolve, DRAIN_MS) })
  await Promise.all(pages.map(endRenderer))
  for (const release of letGo) release?.()
}

/**
 * The look after every load has ended: a page may have turned to another address while they ran, or been made. A page that has no
 * document yet and loads one (the view the shell puts in the place of a popup whose opener went) is waited for. Then a page at any
 * address but an `https:` one of the app is closed; one at such an address whose renderer was lost (a window a renderer asked for as it
 * was ended, hosted by the process that was) is loaded again; and one whose renderer lives is left, since the shell made it after every
 * renderer was ended and the new build answered its document. `ended` holds the pages that were ended: they were dealt with already.
 */
export async function lookAgain (origin: string, pages: (target: string) => readonly WebContents[], ended: { has: (page: WebContents) => boolean }): Promise<void> {
  await Promise.all(pages(origin).filter((page) => !ended.has(page)).map(showsFirstDocument))
  const found = pages(origin)
  const lost = found.filter((page) => !ended.has(page) && page.isCrashed() && isHttpsAddressOf(page.getURL(), origin))
  await Promise.all([...found.filter((page) => !isHttpsAddressOf(page.getURL(), origin)).map(closeAndWait), ...lost.map(reloadAndWait)])
}

/** The renderer processes of `pages`, those that have one to read. */
function processesOf (pages: readonly WebContents[]): Set<number> {
  return new Set(pages.map(processOf).filter((process) => process !== undefined))
}

/** Resolves when `work` has, or after `ms`: a wait on something that may never end must not hold what follows. */
async function bounded (work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([work, new Promise<void>((resolve) => { timer = setTimeout(resolve, ms) })])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/**
 * Where websites run, `origin` is about to be served to replace what was there (`replaced` says what: the earlier build, when the pin moved,
 * or the website of that address, at a first serving): ends every page of it before the app is served, and returns the pages it ended and a
 * line for the log. The pages are those that show an address of the origin and every page whose main frame runs
 * in a renderer process that is ended with them (an `about:blank` popup, a window of a sibling subdomain): a process takes every page
 * it hosts with it, so each is ended on purpose too, and dealt with once the renderers are gone, by the address it showed:
 * - a page at an `https:` address of the origin is left for whoever loads the tabs (the update's cover) and the settling, since a load
 *   now would bring the earlier build again;
 * - a page at an `https:` address of another origin is loaded again, since it did nothing to deserve the end;
 * - any other (`about:blank`, a `blob:` address) is closed: a load of an initial empty document may load nothing, and a load of a
 *   `blob:` address may bring the earlier build's bytes again.
 * The storage carry's hidden page is the shell's own and is not ended. Nor is a page in the session of a dashboard of the origin: the shell
 * answered its document from the dashboard's own files, so it is neither the website nor the earlier build, and ending its renderer would
 * lose a dashboard tab for nothing. Nor is the page a first visit is sending in: it is on screen, and
 * the visit loads it itself only after the grants are applied and the host is told, so a renderer ended now would leave it a crashed tab
 * with the sad-tab card for that long; the settling waits for the visit's load instead. A blank or `blob:` page that shares its renderer is
 * closed, then and again when that load commits. Resolves once every renderer is gone (a renderer
 * that does not go within `RENDERER_GONE_MS` is let be), so that nothing is loaded into a page still going.
 * `covering`, when given, is handed the pages at an `https:` address of the origin before any is ended and returns what to call once every renderer is gone:
 * it covers the tabs among them, so a tab that has no renderer shows a cover instead of a flat page or the sad-tab card, and ends each cover as its tab's new
 * document is ready. A cover that cannot be put up is logged and the pages are ended all the same.
 */
export async function endEarlierPages (origin: string, isEntering: (page: WebContents) => boolean, replaced: string, covering?: (pages: readonly WebContents[]) => () => void): Promise<{ readonly ended: WeakSet<WebContents>, readonly note: string }> {
  const shells = (page: WebContents): boolean => isCarryPageUrl(page.getURL()) || isEntering(page)
  const ofDashboard = (page: WebContents): boolean => isDashboardSessionFor(page.session, origin)
  const shown = pagesOfOrigin(origin)
  const ofOrigin = [...new Set([...shown, ...blankPagesOf(origin)])].filter((page) => !shells(page) && !ofDashboard(page))
  const processes = processesOf(ofOrigin)
  const known = new Set(ofOrigin)
  const sharing = pagesInProcesses(processes).filter((page) => !known.has(page) && !shells(page))
  const ended = [...ofOrigin, ...sharing]
  // The page sent in keeps its renderer, so the pages that share it and show no address of their own are closed instead of ended with it.
  const entering = shown.filter(isEntering)
  const stays = new Set([...processesOf(entering)].filter((process) => !processes.has(process)))
  const blankBeside = (): readonly WebContents[] => pagesInProcesses(stays).filter((page) => !shells(page) && !ofDashboard(page) && !isHttpsAddress(page.getURL()) && isPopup(page))
  const beside = blankBeside()
  // Its scripts run until the visit's load commits, so what they open in the meantime is closed then.
  for (const page of entering) page.once('did-navigate', () => { for (const late of blankBeside()) late.close({ waitForBeforeUnload: false }) })
  const closes = [...ended.filter((page) => !isHttpsAddress(page.getURL())), ...beside]
  const elsewhere = sharing.filter((page) => isHttpsAddress(page.getURL()))
  let uncover: (() => void) | undefined
  try {
    uncover = covering?.(ofOrigin.filter((page) => isHttpsAddressOf(page.getURL(), origin)))
  } catch (error) {
    console.error(`[workers] the tabs of ${replaced} could not be covered while their renderers are ended:`, error)
  }
  await endTogether(ended)
  try {
    uncover?.()
  } catch (error) {
    console.error(`[workers] the covers over the tabs of ${replaced} could not be set to end with their loads:`, error)
  }
  await bounded(Promise.all(closes.map(closeAndWait)), RENDERER_GONE_MS)
  // Their own load is no wait of the serving: a page that never commits must not hold the update.
  for (const page of elsewhere) reloadAndWait(page).catch((error: unknown) => { console.error(`[workers] a page of another origin could not be loaded again after its renderer was ended with the pages of ${replaced}:`, error) })
  return {
    ended: new WeakSet([...ended, ...beside]),
    note: `the renderer of ${String(ended.length)} page(s) of ${replaced} was ended (${String(sharing.length)} shared a renderer process with one of them: ${String(elsewhere.length)} of another origin loaded again, ${String(closes.length)} closed)`
  }
}
