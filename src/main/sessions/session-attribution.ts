// Publishes ctx.senderAttributed (registry.ts) -- the one answer to "is this
// WebContents attributed to this origin" every renderer-reachable broker
// channel needs before it may trust a frame's own claimed origin. Split into
// its own subsystem, listed before brokerIpcSubsystem in subsystems.ts,
// because the broker itself cannot compute this answer: it needs the
// loader's bundle-cache state (isOriginServedFromCacheSync), and
// src/broker/ must never import src/loader/ (../../broker/README.md).
// ../shell/tab-partition.ts's partitionForTab already decides the same thing
// for a navigating tab (a cache-served origin's own partition or, for a host
// the verifier hands to the shell, the default session; the default session
// for every other origin, granted or not: ADR-0044); this reuses it
// rather than re-deriving the rule a second time.
//
// Why attribution is decided at a document's own commit, never re-decided
// under a live document: README.md's Design notes.
import { app, session } from 'electron'
import type { WebContents } from 'electron'
import type { Subsystem, SubsystemContext } from '../registry.js'
import { publishSenderAttributed } from '../registry.js'
import { appTabContents, partitionForTab } from '../shell/tab-partition.js'
import { forgetShellAnswered, takeMainFrameAnswer } from './shell-answered.js'
import type { MainFrameAnswer } from './shell-answered.js'
import { forgetWorkerControl, installWorkerControlReports, isControlledByWorker, onWorkerControl } from './worker-control.js'
import { tabChoiceOfContents } from '../route/tab-tunnel.js'
import { isChildHostFor } from '../children/child-host.js'
import { isDashboardSessionFor } from '../dashboard/dashboard-sessions.js'
import { isLocalFileKey, isolationKeyFromUrl } from '../../broker/policy/origin.js'
import { localPartitionFor } from '../local-files/partition.js'
import { isOriginServedFromCacheSync } from '../../loader/electron/serve.js'
import { runsAsWebsite } from '../shell/app-session.js'
import { nextTick, workerAnswersTrusted } from './worker-settle.js'

interface AttributionRecord {
  readonly origin: string | null
  /** The address the document committed at, which the preload's report of a worker is matched against. */
  readonly url: string
  /** What answered the document (`./shell-answered.ts`): the shell's own handler, the network or the HTTP cache, or no response the session saw (a worker). */
  readonly answer: MainFrameAnswer
  /** Whether the document ran in the session a website at its origin runs in. */
  readonly inExpectedSession: boolean
  /** Whether the shell served the origin where websites run when the document committed: only then can the app's own worker have answered it. */
  readonly servedAsWebsite: boolean
  /** When the document committed, on `worker-settle.ts`'s clock: a worker's answer counts only if it came after the origin's website left nothing in its storage. */
  readonly committedAt: number
  /** Whether the preload reported a worker controlling this document, which can arrive before or after its commit: it is kept with the document, so a navigation that starts and never commits does not take it away. */
  controlled: boolean
}

/**
 * Whether the shell's own handler, or the app's own worker, answered this document. The worker's code is the shell's: while an
 * origin is served where websites run, a worker script is installed only when the shell answered it (`./app-workers.ts`),
 * and the workers a website left were removed before the serving began. So a document no response was seen for, committed
 * while the origin was served, whose preload reported a controller, was answered by the app's worker; its bytes are the app's
 * only once the origin has settled (`./worker-settle.ts`), which keeps a page of the website from having written them.
 */
function answeredByShell (record: AttributionRecord): boolean {
  if (record.answer === 'shell') return true
  return record.answer === 'none' && record.servedAsWebsite && record.controlled && record.origin !== null && workerAnswersTrusted(record.origin, record.committedAt)
}

/** Whether the document `page` shows now was answered by the shell's own handler. */
export function documentAnsweredByShell (page: WebContents): boolean {
  return attributionRecords.get(page)?.answer === 'shell'
}

/** When the document `page` shows now committed, on `worker-settle.ts`'s clock; undefined for a page that has committed none since this subsystem started. */
export function documentCommittedAt (page: WebContents): number | undefined {
  return attributionRecords.get(page)?.committedAt
}

/**
 * One record per WebContents, holding only what its OWN last main-frame
 * commit found true -- never updated except by that WebContents' own next
 * `did-navigate`, so an origin leaving the pinned cache (an uninstall),
 * which changes what this same origin's NEXT document would find, never
 * touches an already-committed record.
 *
 * RESIDUAL: IPC from a newly-committed document can in principle arrive
 * before its own `did-navigate` is processed (both cross the same event
 * loop, but nothing orders one strictly before the other), so a same-origin
 * reload right after its origin leaves the pinned cache can briefly be
 * answered by the PREVIOUS document's record instead of its own. It matters
 * only for an origin not served from cache -- one that is served from cache
 * is checked live below, never through this map -- and only until that
 * document's own `did-navigate` lands, since both documents are running the
 * same origin on the same live code either way.
 */
const attributionRecords = new WeakMap<WebContents, AttributionRecord>()

// A report about a worker's control can arrive after the document committed, so it reaches the document's record here.
onWorkerControl((page) => {
  const record = attributionRecords.get(page as WebContents)
  if (record !== undefined && isControlledByWorker(page, record.url)) record.controlled = true
})

export const sessionAttributionSubsystem: Subsystem = {
  name: 'session-attribution',
  afterReady: (ctx: SubsystemContext) => {
    installWorkerControlReports()
    // The session `wc`'s tab puts `origin` in: a tab with a tunnel choice puts every website in its profile.
    const expectedSession = (origin: string, wc: WebContents): unknown => {
      const partition = partitionForTab(origin, tabChoiceOfContents(wc.id))
      return partition === undefined ? session.defaultSession : session.fromPartition(partition)
    }

    // Fires for every WebContents Electron ever creates (tabs, popups,
    // embed guests, isolated web contexts), synchronously during its own
    // construction -- BEFORE tab-view.ts's wireView() can attach its own
    // did-navigate handler to the same WebContents, since that call happens
    // only after construction returns. Registration order is firing order
    // for listeners on the same event, so this always records a wrong-
    // session commit before tab-view.ts's own did-navigate handler swaps
    // the view out from under it. Moving this subsystem's position in
    // subsystems.ts does not change this: it is `web-contents-created`
    // firing early that matters, not afterReady's own ordering.
    app.on('web-contents-created', (_createdEvent, wc) => {
      // A response seen from here on belongs to the next document: a commit nothing answered (the cache, a worker) takes none.
      wc.on('did-start-navigation', (details) => {
        if (details.isMainFrame && !details.isSameDocument) {
          forgetShellAnswered(wc)
          forgetWorkerControl(wc)
        }
      })
      wc.on('did-navigate', (_navEvent, url) => {
        const origin = isolationKeyFromUrl(url)
        attributionRecords.set(wc, {
          origin,
          url,
          answer: takeMainFrameAnswer(wc, url),
          inExpectedSession: origin !== null && wc.session === expectedSession(origin, wc),
          // An origin the shell serves where websites run attributes only a document it answered, even once it stops serving it.
          servedAsWebsite: origin !== null && runsAsWebsite(origin),
          committedAt: nextTick(),
          controlled: isControlledByWorker(wc, url)
        })
      })
    })

    /** Whether `wc`'s current document is `origin`'s, was answered by the shell, and runs in a view built as the app's tab. */
    const shellDocumentOf = (wc: WebContents, origin: string): boolean => {
      const record = attributionRecords.get(wc)
      return record !== undefined && record.origin === origin && answeredByShell(record) && appTabContents.has(wc)
    }

    publishSenderAttributed(ctx, (sender, origin) => {
      const wc = sender as WebContents
      // A local file is checked live and strictly, like a cache-served origin: a document's path is
      // fixed for its life (a same-document navigation cannot change it), so only the session can be
      // wrong, and it must be the one `localPartitionFor` names at this call. A record removed since the
      // commit therefore denies the document at once.
      if (isLocalFileKey(origin)) {
        const partition = localPartitionFor(origin)
        return partition !== undefined && wc.session === session.fromPartition(partition)
      }
      // An app's own child host (ADR-0046) runs in a session of its own by design.
      if (isChildHostFor(wc, origin)) return true
      // A dashboard the person chose (src/main/dashboard/) runs in a session made to serve that one origin's installed files.
      if (isDashboardSessionFor(wc.session, origin)) return true
      // Cache-served origins are checked LIVE and STRICTLY, never through a
      // record: the session they run in is the one `partitionForTab` names at
      // this call. An app on a partition of its own is only ever intercepted
      // there (ADR-0007). An app the verifier hands to the shell runs where
      // websites run and is never attributed in the partition it had before,
      // but its document must also be one the shell's own handler answered,
      // in a view built as the app's tab: a document the network answered
      // (one that committed before the app was served, or one a gateway or a
      // profile's route gave) does not get the grants the app holds now
      // (README.md's Design notes).
      if (isOriginServedFromCacheSync(origin)) {
        if (runsAsWebsite(origin) && !shellDocumentOf(wc, origin)) return false
        return wc.session === expectedSession(origin, wc)
      }
      const record = attributionRecords.get(wc)
      if (record !== undefined && record.origin === origin) return record.inExpectedSession && (!record.servedAsWebsite || answeredByShell(record))
      // No record yet (a call arriving before this WebContents' first
      // did-navigate, or one this subsystem never saw) -- the live check,
      // today's original rule, is the fallback.
      return wc.session === expectedSession(origin, wc)
    })
  }
}
