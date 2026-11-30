// Wires `website-workers.ts`, `app-workers.ts` and `worker-settle.ts` into the serving of an app. Before the shell serves an origin
// where websites run, the guard on its worker scripts is armed and the workers and Cache Storage of what was there before (a
// website of that address, or the build the pin held before an update) are removed; once it serves it, the origin settles (the host is
// told, the pages of the earlier version or website load again, what they could have written goes), and only then does a worker's
// answer count as the app's. An app in a partition of its own has its partition cleared when its pin moves, and nothing waits there.

import { rmSync } from 'node:fs'
import { session } from 'electron'
import type { Session, WebContents } from 'electron'
import { join } from 'node:path'
import type { Subsystem, SubsystemContext } from '../registry.js'
import { AppNotReady, onServingChange, servedOrigins } from '../../loader/electron/app-partitions.js'
import { isCarryPageUrl } from '../../loader/electron/carry-page.js'
import { afterAppSessionServes, beforeAppSessionServes, onAppOriginRetired } from '../../loader/electron/serve.js'
import { forgetUncheckedAnswers } from '../../loader/electron/unchecked-answers.js'
import { couldRunAsWebsite, runsAsWebsite } from '../shell/app-session.js'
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
import type { SettleLimits } from './worker-settle.js'

/** How long each wait of the settling may take before the origin stays unsettled and a worker's answer is denied the grants. Provisional: field reports of a slow host would settle it. */
const LIMITS: SettleLimits = { hostMs: 10_000, pageMs: 15_000, enteringMs: 30_000, clearMs: 15_000 }

/** What a report says when a settling attempt ended with the origin unsettled, and when the removal before a serving failed. No address, no name: a note travels in a report. */
const UNSETTLED_WORDS = 'A site Orivon keeps could not be settled after it was served, so a page its worker answers gets none of its permissions until it is.'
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

/** The origin an address shows, as the URL parser spells it, as `pagesOfOrigin` reads it; undefined for a blank page or an address with none. */
function originShown (address: string): string | undefined {
  try {
    const { origin } = new URL(address)
    return origin === 'null' ? undefined : origin
  } catch {
    return undefined
  }
}

/**
 * Resolves once `page` shows a document the shell answered, or is gone: destroyed, or no longer showing the origin it showed. A first
 * visit that gives the tab the app's own view leaves the page it was sent in from kept on a blank page, which never shows the shell's document.
 */
async function becameOwnDocument (page: WebContents): Promise<void> {
  const showed = originShown(page.getURL())
  const own = (): boolean => page.isDestroyed() || documentAnsweredByShell(page) || originShown(page.getURL()) !== showed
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
    onAppOriginRetired((origin) => { clearedWorkers.forget(origin); markWhenSettled.delete(origin); movedWhen.delete(origin); releaseWorkerScripts(origin); forgetSettling(origin); forgetUncheckedAnswers(origin) })

    const settleOnce = async (origin: string): Promise<boolean> => await settleServedOrigin<WebContents>(origin, {
      hostKnows: servedKnownToHost,
      pagesOf: pagesOfOrigin,
      // The hidden page of the storage carry is the shell's own: a reload would end the carry it is in the middle of.
      isOwnDocument: (page) => documentAnsweredByShell(page) || isCarryPageUrl(page.getURL()),
      isEntering: isEnteringPage,
      committedAt: documentCommittedAt,
      reload: reloadAndWait,
      // The update's cover loads each tab of the origin once, so a tab is waited for; a page no tab shows (a popup, a web context's host) is loaded here.
      // So is a tab nothing has loaded for as long as a page may take: the pin moved by a path that moves no tab, and the origin would never settle.
      renew: async (page, since) => {
        const coverMayLoadIt = (ctx.openTabs?.on(origin) ?? []).includes(page) && Date.now() - (movedWhen.get(origin) ?? 0) < LIMITS.pageMs
        if (coverMayLoadIt) await showsDocumentSince(page, since)
        else await reloadAndWait(page)
      },
      becameOwn: becameOwnDocument,
      clear: async (target) => {
        for (const where of websiteSessionsOf(target, ctx.routes?.store)) await forgetWebsiteWorkers(where, target)
        console.log(`[workers] ${target} service workers and Cache Storage removed once the pages that could have written them were loaded again`)
      },
      limits: LIMITS,
      log: (message, error) => { console.warn(message, error) }
    })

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
          noteProblem({ area: 'app-install', summary: UNSETTLED_WORDS, code: 'origin-unsettled', detail: `${origin} attempt ${String(settleAttempts(origin))}` })
          await new Promise<void>((resolve) => { setTimeout(resolve, retryDelayMs(settleAttempts(origin))).unref() })
        }
      })().catch((error: unknown) => { console.error('[workers] settling an origin failed:', error) }).finally(() => { settling.delete(origin) })
    }
    forNewlyServed({ served: () => servedOrigins().filter(runsAsWebsite), onServingChange }, settle)
    // A serving that replaces one already served (a pin that moved to another build) is no origin newly served, yet it began the settling anew.
    afterAppSessionServes((origin) => { if (runsAsWebsite(origin)) settle(origin) })

    beforeAppSessionServes(async (appSession, origin, from, build) => {
      const relays = couldRunAsWebsite(origin)
      if (!relays && from === 'verifier') return
      const serving: Serving = { from, build, ownPartition: !relays }
      const moved = pinMoved(clearedWorkers, origin, serving)
      if (relays) {
        // Before the earlier workers go: from here a worker script the shell does not serve is refused, so none is registered between the removal and the serving, and no worker's answer counts until the origin settles.
        guardWorkerScripts(origin)
        beginSettling(origin, moved)
        if (moved) movedWhen.set(origin, Date.now())
      }
      try {
        const prepared = await prepareWebsiteWorkers(relays ? websiteSessionsOf(origin, ctx.routes?.store) : [appSession], origin, serving, clearedWorkers)
        if (prepared.removed) console.log(prepared.moved ? `[workers] ${origin} the pin moved to another build; the service workers and Cache Storage of the earlier build were removed` : `[workers] ${origin} the service workers and Cache Storage a website of this address left were removed`)
        if (relays && prepared.moved) markWhenSettled.set(origin, buildOf(serving))
      } catch (error) {
        noteProblem({ area: 'app-install', summary: moved ? NOT_REMOVED_WORDS.moved : NOT_REMOVED_WORDS.first, code: 'workers-not-removed', detail: `${origin} ${error instanceof Error ? error.message : String(error)}` })
        throw new AppNotReady(moved ? 'the service workers and Cache Storage of the version it replaces could not be removed' : 'the workers a website of this address installed could not be removed', 'Open it again in a moment.', { cause: error })
      }
    })
  }
}
