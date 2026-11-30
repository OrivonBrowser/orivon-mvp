// Wires `website-workers.ts`, `app-workers.ts` and `worker-settle.ts` into the serving of an app. Before the shell serves an origin
// where websites run, the guard on its worker scripts is armed and the workers and Cache Storage of what was there before (a
// website of that address, or the build the pin held before an update) are removed; once it serves it, the origin settles (the host is
// told, the pages of the earlier version or website load again, what they could have written goes), and only then does a worker's
// answer count as the app's. An app in a partition of its own has that partition cleared when its pin moves and settles by the same
// steps, with no host to tell and no update cover: every page of the partition is the earlier build's until the settling has dealt with
// it. It ends the renderer of every page at once, then loads each one that shows an address of the app and closes every other, so no
// page of the earlier build is left running, and none can script a page the loads bring.

import { rmSync } from 'node:fs'
import { session } from 'electron'
import type { Session, WebContents } from 'electron'
import { join } from 'node:path'
import type { Subsystem, SubsystemContext } from '../registry.js'
import { AppNotReady, onServingChange, servedOrigins } from '../../loader/electron/app-partitions.js'
import { isCarryPageUrl } from '../../loader/electron/carry-page.js'
import { afterAppSessionServes, beforeAppSessionServes, onAppOriginRetired } from '../../loader/electron/serve.js'
import { forgetUncheckedAnswers } from '../../loader/electron/unchecked-answers.js'
import { couldRunAsWebsite, hasOwnPartition, runsAsWebsite } from '../shell/app-session.js'
import { markEndedOnPurpose, takeEndedOnPurpose } from '../diagnostics/crash-lookup.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { pagesOfOrigin } from '../app-setup/pages-of-origin.js'
import type { Profile } from '../route/site-partition.js'
import { profilePartitionsHolding } from '../route/site-partition.js'
import { sitePartitionForOrigin } from '../route/site-routes.js'
import { servedKnownToHost } from '../verifier/shell-serves.js'
import { guardWorkerScripts, releaseWorkerScripts } from './app-workers.js'
import { documentAnsweredByShell, documentCommittedAt } from './session-attribution.js'
import { forNewlyServed, isEnteringPage, reloadStalePage } from './stale-pages.js'
import { CLEARED_MARKS_DIRECTORY, LEGACY_CLEARED_MARKS_DIRECTORIES, buildOf, clearedOriginsIn, clearedOriginsInMemory, forgetWebsiteWorkers, pinMoved, prepareWebsiteWorkers } from './website-workers.js'
import type { Serving } from './website-workers.js'
import { beginSettling, forgetSettling, isUnsettled, retryDelayMs, settleAttempts, settleServedOrigin } from './worker-settle.js'
import type { SettleDeps, SettleLimits } from './worker-settle.js'

/** How long each wait of the settling may take before the origin stays unsettled and a worker's answer is denied the grants. Provisional: field reports of a slow host would settle it. */
const LIMITS: SettleLimits = { hostMs: 10_000, pageMs: 15_000, enteringMs: 30_000, clearMs: 15_000 }

/** What a report says when a settling attempt ended with the origin unsettled, and when the removal before a serving failed. No address, no name: a note travels in a report. */
const UNSETTLED_WORDS = 'A site Orivon keeps could not be settled after it was served, so a page its worker answers gets none of its permissions until it is.'
const UNSETTLED_OWN_WORDS = 'An app Orivon keeps could not be settled after its update, so a page, a worker or Cache Storage of its earlier version may still be there until it is.'
const NOT_REMOVED_WORDS = {
  first: 'The workers a website left at the address of a site Orivon keeps could not be removed, so Orivon did not open the site.',
  moved: 'The service workers and Cache Storage of the earlier version of a site Orivon keeps could not be removed, so Orivon did not open its new version.'
}

/**
 * Every session a website at `origin` may have installed workers in: the shared one, the profile its own entry names, and any
 * profile it has storage in (a tab's choice put it there once). The workers of a website are cleared in all of them, since the
 * app runs in whichever of them the person's entry or a tab's choice picks.
 */
function websiteSessionsOf (origin: string, store: { isApart: (origin: string, profile: Profile) => boolean } | undefined): Session[] {
  const names = new Set<string>(store === undefined ? [] : profilePartitionsHolding(origin, (o, p) => store.isApart(o, p)))
  const own = sitePartitionForOrigin(origin)
  if (own !== undefined) names.add(own)
  return [session.defaultSession, ...[...names].map((name) => session.fromPartition(name))]
}

/** Loads `page` again and resolves once the new document has committed, or the page is gone. */
async function reloadAndWait (page: WebContents): Promise<void> {
  if (page.isDestroyed()) return
  await new Promise<void>((resolve) => {
    const done = (): void => { page.removeListener('did-navigate', done); page.removeListener('destroyed', done); resolve() }
    page.on('did-navigate', done)
    page.on('destroyed', done)
    reloadStalePage(page)
  })
}

/** Closes `page` and resolves once it is gone. It asks the page nothing first: a page cannot hold itself open. */
async function closeAndWait (page: WebContents): Promise<void> {
  if (page.isDestroyed()) return
  await new Promise<void>((resolve) => {
    const done = (): void => { page.removeListener('destroyed', done); resolve() }
    page.on('destroyed', done)
    page.close({ waitForBeforeUnload: false })
  })
}

/** Whether `address` is an `https:` address of `origin`: the one kind of page that a load brings to the app's own document. */
function isHttpsAddressOf (address: string, origin: string): boolean {
  try {
    const url = new URL(address)
    return url.protocol === 'https:' && url.origin === origin
  } catch {
    return false
  }
}

/** Resolves once `page`, which loads and has committed nothing yet, shows a document or stops loading, or is gone. A page that loads nothing has none to wait for. */
async function showsFirstDocument (page: WebContents): Promise<void> {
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
 * How long the pages of an app that is to be ended are given, once their scripts are stopped, to finish what they have under way.
 * A renderer ended while it is writing Cache Storage can leave the removal of Cache Storage waiting for that write for good, and an
 * origin that cannot be cleared stays unsettled. Provisional: a field report of a removal that stays stuck would settle it.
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
 * What the settling does for an app in a partition of its own, where nothing tells a page of the earlier build from a page of the new
 * one: every page of the partition's session is the earlier build's until the settling has dealt with it, whatever moment its document
 * committed. The renderer of every page is ended first, all of them in one turn after their scripts were stopped and given a moment to
 * finish what they have under way, so no code of the earlier build runs when the first page is loaded: a page keeps running until its
 * own new document commits, and could script a document another load has just brought.
 * Then, once the renderer of every one of them is gone, a page that shows an `https:` address of the app is loaded again (a load asked
 * for sooner is lost with the renderer, and a page of the earlier build still running could be reached by the new one, through a shared
 * worker it made, for one). A page that shows any other address (`about:blank`, a `blob:` address) is closed and never loaded: a load of an initial empty document may load nothing, and a load of a `blob:` address may bring
 * the earlier build's bytes again. Once the loads have ended the partition is looked at again, since a page may have turned to another
 * address while they ran, or been made. A page with no document yet that is loading one (the view the shell puts in the place of a popup
 * whose opener went) is waited for. Then a page at any address but an `https:` one of the app is closed; one at such an address whose
 * renderer was lost (a window a renderer asked for as it was ended, hosted by the process that was) is loaded again; and one whose
 * renderer lives is left, since the shell made it after every renderer was ended and the pin's new build answered its document. The
 * pages are found by the session, not by the address they show. The storage carry's hidden page is the shell's own and is left alone,
 * and so is a page of another session that shows the app's address, which holds nothing of the partition's.
 */
function ownPartitionSteps (origin: string, own: Session): Required<Pick<SettleDeps<WebContents>, 'hostKnows' | 'pagesOf' | 'isOwnDocument' | 'reload' | 'renew' | 'endPages' | 'afterLoads'>> {
  const pages = (target: string): readonly WebContents[] => pagesOfOrigin(target).filter((page) => page.session === own && !isCarryPageUrl(page.getURL()))
  const dealt = new WeakSet<WebContents>()
  const gone = new WeakMap<WebContents, Promise<void>>()
  /** What each ended page is dealt with as, by the address it showed when it was ended: a page that lost its renderer may show another. */
  const loadsAgain = new WeakMap<WebContents, boolean>()
  const endAll = (found: readonly WebContents[]): void => {
    for (const page of found) loadsAgain.set(page, isHttpsAddressOf(page.getURL(), origin))
    const allGone = (async (): Promise<void> => {
      const letGo = await Promise.all(found.map(stopScripts))
      if (letGo.some((release) => release !== undefined)) await new Promise<void>((resolve) => { setTimeout(resolve, DRAIN_MS) })
      await Promise.all(found.map(endRenderer))
      for (const release of letGo) release?.()
    })()
    for (const page of found) {
      dealt.add(page)
      gone.set(page, allGone)
    }
  }
  const dealWith = async (page: WebContents): Promise<void> => {
    await gone.get(page)
    if (loadsAgain.get(page) ?? isHttpsAddressOf(page.getURL(), origin)) await reloadAndWait(page)
    else await closeAndWait(page)
  }
  return {
    // The partition is answered by the shell's handler with no verifier host in between, so there is none to wait for.
    hostKnows: async () => {},
    pagesOf: pages,
    isOwnDocument: () => false,
    reload: dealWith,
    renew: dealWith,
    endPages: endAll,
    afterLoads: async () => {
      await Promise.all(pages(origin).filter((page) => !dealt.has(page)).map(showsFirstDocument))
      const found = pages(origin)
      // A page made meanwhile that lost its renderer was hosted by a process that was ended; one whose renderer lives was made by the shell after every end, and holds a document the pin's new build answered.
      const lost = found.filter((page) => !dealt.has(page) && page.isCrashed() && isHttpsAddressOf(page.getURL(), origin))
      endAll(lost)
      await Promise.all([...found.filter((page) => !isHttpsAddressOf(page.getURL(), origin)).map(closeAndWait), ...lost.map(dealWith)])
    }
  }
}

/** Resolves once `page` shows a document the shell answered, or is gone. */
async function becameOwnDocument (page: WebContents): Promise<void> {
  const own = (): boolean => page.isDestroyed() || documentAnsweredByShell(page)
  if (own()) return
  await new Promise<void>((resolve) => {
    const check = (): void => { if (own()) { page.removeListener('did-navigate', check); page.removeListener('destroyed', check); resolve() } }
    page.on('did-navigate', check)
    page.on('destroyed', check)
  })
}

/** Resolves once `page` shows a document that committed at or after `since` (`worker-settle.ts`'s clock), or is gone. */
async function showsDocumentSince (page: WebContents, since: number): Promise<void> {
  const newer = (): boolean => page.isDestroyed() || (documentCommittedAt(page) ?? 0) >= since
  if (newer()) return
  await new Promise<void>((resolve) => {
    const check = (): void => { if (newer()) { page.removeListener('did-navigate', check); page.removeListener('destroyed', check); resolve() } }
    page.on('did-navigate', check)
    page.on('destroyed', check)
  })
}

export const websiteWorkersSubsystem: Subsystem = {
  name: 'website-workers',
  afterReady: (ctx: SubsystemContext): void => {
    const userData = ctx.app.getPath('userData')
    // Marks an earlier rule wrote say nothing about the guard or about a build: they are not read, and are removed.
    if (!ctx.privateSession) {
      for (const directory of LEGACY_CLEARED_MARKS_DIRECTORIES) {
        try { rmSync(join(userData, directory), { recursive: true, force: true }) } catch { /* A mark that stays is never read. */ }
      }
    }
    const clearedWorkers = ctx.privateSession ? clearedOriginsInMemory() : clearedOriginsIn(join(userData, CLEARED_MARKS_DIRECTORY))
    // The build an origin whose pin moved is marked for once it settles: until the pages of the earlier build are gone and the workers and caches were removed again, a stop must leave the mark on the earlier build, so the next start removes them.
    const markWhenSettled = new Map<string, string>()
    // When each origin's pin last moved to another build (`Date.now`), until it settles: how long a tab of the earlier build has had to be loaded by whoever moved the pin.
    const movedWhen = new Map<string, number>()
    // The session of each origin served in a partition of its own: what the settling removes from, since websites' sessions never held its storage.
    const ownSessions = new Map<string, Session>()
    onAppOriginRetired((origin) => { clearedWorkers.forget(origin); markWhenSettled.delete(origin); movedWhen.delete(origin); ownSessions.delete(origin); releaseWorkerScripts(origin); forgetSettling(origin); forgetUncheckedAnswers(origin) })

    const settleOnce = async (origin: string): Promise<boolean> => {
      const own = ownSessions.get(origin)
      const steps: Pick<SettleDeps<WebContents>, 'hostKnows' | 'pagesOf' | 'isOwnDocument' | 'reload' | 'renew' | 'endPages' | 'afterLoads'> = own !== undefined
        ? ownPartitionSteps(origin, own)
        : {
            hostKnows: servedKnownToHost,
            pagesOf: pagesOfOrigin,
            // The hidden page of the storage carry is the shell's own: a reload would end the carry it is in the middle of.
            isOwnDocument: (page) => documentAnsweredByShell(page) || isCarryPageUrl(page.getURL()),
            reload: reloadAndWait,
            // The update's cover loads each tab of the origin once, so a tab is waited for; a page no tab shows (a popup, a web context's host) is loaded here.
            // So is a tab nothing has loaded for as long as a page may take: the pin moved by a path that moves no tab, and the origin would never settle.
            renew: async (page, since) => {
              const coverMayLoadIt = (ctx.openTabs?.on(origin) ?? []).includes(page) && Date.now() - (movedWhen.get(origin) ?? 0) < LIMITS.pageMs
              if (coverMayLoadIt) await showsDocumentSince(page, since)
              else await reloadAndWait(page)
            }
          }
      return await settleServedOrigin<WebContents>(origin, {
        ...steps,
        isEntering: isEnteringPage,
        committedAt: documentCommittedAt,
        becameOwn: becameOwnDocument,
        clear: async (target) => {
          for (const where of own === undefined ? websiteSessionsOf(target, ctx.routes?.store) : [own]) await forgetWebsiteWorkers(where, target)
          console.log(`[workers] ${target} service workers and Cache Storage removed once the pages that could have written them were loaded again`)
        },
        limits: LIMITS,
        log: (message, error) => { console.warn(message, error) }
      })
    }

    /** Settles `origin`, and again after each delay until it has, for as long as the shell serves it. One run at a time for an origin. */
    const settling = new Set<string>()
    const settle = (origin: string): void => {
      if (settling.has(origin)) return
      settling.add(origin)
      void (async () => {
        for (;;) {
          if (await settleOnce(origin)) {
            const build = markWhenSettled.get(origin)
            if (build !== undefined) {
              markWhenSettled.delete(origin)
              clearedWorkers.add(origin, build)
            }
            movedWhen.delete(origin)
            console.log(`[workers] ${origin} settled (attempt ${String(settleAttempts(origin))}); a page its worker answers keeps the app's grants`)
            return
          }
          if (!isUnsettled(origin) || !servedOrigins().includes(origin)) return
          noteProblem({ area: 'app-install', summary: ownSessions.has(origin) ? UNSETTLED_OWN_WORDS : UNSETTLED_WORDS, code: 'origin-unsettled', detail: `${origin} attempt ${String(settleAttempts(origin))}` })
          await new Promise<void>((resolve) => { setTimeout(resolve, retryDelayMs(settleAttempts(origin))).unref() })
        }
      })().catch((error: unknown) => { console.error('[workers] settling an origin failed:', error) }).finally(() => { settling.delete(origin) })
    }
    forNewlyServed({ served: () => servedOrigins().filter(runsAsWebsite), onServingChange }, settle)
    // A serving that replaces one already served (a pin that moved to another build) is no origin newly served, yet it began the settling anew.
    // An app in a partition of its own settles only when its pin moved: a first serving has no page of an earlier build to wait for.
    afterAppSessionServes((origin) => { if (runsAsWebsite(origin) || (hasOwnPartition(origin) && isUnsettled(origin))) settle(origin) })

    beforeAppSessionServes(async (appSession, origin, from, build) => {
      const relays = couldRunAsWebsite(origin)
      if (!relays && from === 'verifier') return
      const serving: Serving = { from, build }
      const moved = pinMoved(clearedWorkers, origin, serving)
      if (relays) {
        ownSessions.delete(origin)
        // Before the earlier workers go: from here a worker script the shell does not serve is refused, so none is registered between the removal and the serving, and no worker's answer counts until the origin settles.
        guardWorkerScripts(origin)
        beginSettling(origin, moved)
        if (moved) movedWhen.set(origin, Date.now())
      } else {
        ownSessions.set(origin, appSession)
        // No guard: the partition's handler answers every worker script from the pin. No update cover loads a tab here, so `movedWhen` stays unset and the settling loads each page of the earlier build itself.
        if (moved) beginSettling(origin, true)
      }
      try {
        const prepared = await prepareWebsiteWorkers(relays ? websiteSessionsOf(origin, ctx.routes?.store) : [appSession], origin, serving, clearedWorkers)
        if (prepared.removed) console.log(prepared.moved ? `[workers] ${origin} the pin moved to another build; the service workers and Cache Storage of the earlier build were removed` : relays ? `[workers] ${origin} the service workers and Cache Storage a website of this address left were removed` : `[workers] ${origin} the service workers and Cache Storage in its partition were removed: no mark said the build the pin holds was served there`)
        if (prepared.moved) markWhenSettled.set(origin, buildOf(serving))
      } catch (error) {
        noteProblem({ area: 'app-install', summary: moved ? NOT_REMOVED_WORDS.moved : NOT_REMOVED_WORDS.first, code: 'workers-not-removed', detail: `${origin} ${error instanceof Error ? error.message : String(error)}` })
        throw new AppNotReady(moved ? 'the service workers and Cache Storage of the version it replaces could not be removed' : 'the workers a website of this address installed could not be removed', 'Open it again in a moment.', { cause: error })
      }
    })
  }
}
