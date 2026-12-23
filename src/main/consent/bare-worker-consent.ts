// Who may run a Pear desktop app's worker as a process of this computer (`bare.worker`, provisional):
//   - an origin `https://<label>.ipns.orivon` whose key is on the allow-list holds it with no question, until the person
//     turns it off (`BareWorkerOffStore`); the pre-grant is derived from the list at each question and never written to the ledger;
//   - a loopback origin is asked, under the highest warning level and with two presses, and a yes is a session grant in the
//     ledger, as every loopback grant is (T13c). The yes covers the pack folder and entries it showed, and ends when the
//     origin's last page closes; a no stands until the asking page is loaded again;
//   - every other origin is refused, and nothing is asked.
// No Web3 Score level changes any of this: the level is never read here. The question and the row are this file's and
// `../permissions/bare-worker-row.ts`'s; the ordinary prompts never offer the kind (`../../broker/policy/request-grant.ts`).
import type { Broker } from '../../broker/broker-contracts.js'
import { isLoopbackHost, isPersistableOrigin } from '../../broker/policy/origin.js'
import type { PageTracker } from '../children/page-tracker.js'
import type { BareWorkerOffReason, BareWorkerOffStore } from './bare-worker-off.js'
import { askCaller, holdCaller } from './ask-caller.js'
import {
  BARE_WORKER, BARE_WORKER_BUTTONS, BARE_WORKER_QUESTION_MESSAGE, BARE_WORKER_QUESTION_TITLE, BARE_WORKER_ROW_SENTENCE, BARE_WORKER_SERVER_LINE, bareWorkerEntriesLine
} from './bare-worker-words.js'
import { formatOriginForDisplay } from './grant-prompt-origin.js'
import type { DialogCaller } from './request-grant.js'

/** What the consent needs of the allow-list (`../bare/allow-list.ts`'s `BareAllowList` satisfies it). */
export interface BareWorkerListing {
  /** The normalised key when `origin` is `https://<label>.ipns.orivon` and its key is listed now; else null. */
  listedKeyOf (origin: string): string | null
}

/** What the consent needs of the broker: the session grant of a loopback origin, and a way to see it go. */
export interface BareWorkerBroker {
  readonly app: Pick<Broker['app'], 'heldSync' | 'manifest' | 'grants'>
  grant: Broker['grant']
  revoke: Broker['revoke']
  onGrantsChanged: Broker['onGrantsChanged']
}

export interface BareWorkerConsentDeps {
  readonly allowList: BareWorkerListing
  readonly off: BareWorkerOffStore
  readonly broker: BareWorkerBroker
  /** The live pages of each origin: the session grant ends with the last one, since another program may serve that port later. */
  readonly pages: Pick<PageTracker, 'countAt' | 'onceEmpty'>
}

/** What the site's permissions show for an origin whose key is on the list. */
export interface BareWorkerListedState {
  /** False once the person turned it off. */
  readonly on: boolean
  /** Why it is off; absent while it is on. */
  readonly off?: BareWorkerOffReason
}

export interface BareWorkerConsentStatus {
  /** Origins whose person turned the listed pre-grant off, and why that record could not be read or kept. */
  readonly off: readonly string[]
  readonly offError: string | null
  /** Loopback origins holding the session grant now. */
  readonly sessionGrants: readonly string[]
  /** Loopback origins with a question open. */
  readonly asking: readonly string[]
}

export interface BareWorkerConsent {
  /** Granted when: the origin is listed and the person has not turned it off; or a loopback origin's session grant. */
  bareWorkerGranted (origin: string): boolean
  /** Loopback only: true when the session grant covers the manifest as it is now, else asks the person under the top warning level, two presses; resolves the answer. Any other origin is refused with no question. */
  askBareWorker (origin: string, caller: DialogCaller | undefined): Promise<boolean>
  /** Fires when an origin's grant goes by the person's hand: the listed pre-grant turned off, or a loopback session grant revoked. A key leaving the list is the allow-list's `onChange`. */
  onBareWorkerRevoked (listener: (origin: string) => void): () => void
  /** The pre-grant row of the site's permissions: undefined unless `origin`'s key is listed now. */
  listedState (origin: string): BareWorkerListedState | undefined
  /** The row's switch turned off: stored, and told to the listeners. False when `origin` holds no pre-grant to turn off. */
  turnOff (origin: string): boolean
  /** The row's switch turned on again: clears the stored off. False unless `origin`'s key is listed now (a loopback page is asked, never switched on). */
  turnOn (origin: string): boolean
  status (): BareWorkerConsentStatus
  dispose (): void
}

const stateOf = (off: BareWorkerOffReason | undefined): BareWorkerListedState => off === undefined ? { on: true } : { on: false, off }

/** The index of Allow among the question's buttons. */
const ALLOW = 1

/** True for a plain http or https origin on this computer, in the canonical shape, that no grant of the ledger would ever persist. */
export function isLoopbackOrigin (origin: string): boolean {
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return false
  }
  return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === origin && isLoopbackHost(url.hostname) && !isPersistableOrigin(origin)
}

/** The worker a manifest declares: what the question shows and what a yes is checked against again. */
interface DeclaredWorker {
  readonly pack: string
  readonly entries: readonly string[]
}

let installed: BareWorkerConsent | undefined

/** The Bare worker subsystem installs the running consent here (and removes it at quit), so the permissions that show its row read it at the moment of use. */
export function installBareWorkerConsent (consent: BareWorkerConsent | undefined): void {
  installed = consent
}

/** The consent the Bare worker subsystem installed, or undefined while it is not running. */
export const installedBareWorkerConsent = (): BareWorkerConsent | undefined => installed

export function createBareWorkerConsent (deps: BareWorkerConsentDeps): BareWorkerConsent {
  const { allowList, off, broker, pages } = deps
  const listeners = new Set<(origin: string) => void>()
  /** Loopback origins this consent gave the session grant: the ones whose going is told. */
  const sessionGranted = new Set<string>()
  /** What the question showed for each origin holding the session grant. */
  const shownFor = new Map<string, DeclaredWorker>()
  /** The watch for each such origin's last page. */
  const pageWatches = new Map<string, () => void>()
  /** The origins each page (by its contents) was refused, until it loads another document. */
  const declined = new WeakMap<object, Set<string>>()
  /** The calls under way, one per origin and tab; `open` while its question is on screen. */
  const pending: Array<{ readonly origin: string, readonly callerId: unknown, open: boolean, answer: Promise<boolean> }> = []

  function revoked (origin: string): void {
    for (const listener of [...listeners]) {
      try {
        listener(origin)
      } catch (error) {
        console.error('[consent] a listener of a revoked bare.worker grant threw:', error)
      }
    }
  }

  const unwatch = broker.onGrantsChanged(() => {
    for (const origin of [...sessionGranted]) {
      if (broker.app.heldSync(origin, BARE_WORKER)) continue
      forgetGrant(origin)
      revoked(origin)
    }
  })

  function forgetGrant (origin: string): void {
    sessionGranted.delete(origin)
    shownFor.delete(origin)
    pageWatches.get(origin)?.()
    pageWatches.delete(origin)
  }

  /** Takes the session grant back, which the watch above tells the listeners. */
  async function drop (origin: string): Promise<void> {
    for (const grant of await broker.app.grants(origin)) {
      if (grant.capability === BARE_WORKER) await broker.revoke(origin, grant.id)
    }
  }

  function dropAfterLastPage (origin: string): void {
    drop(origin).catch((error: unknown) => { console.error('[consent] dropping a bare.worker grant at the last page failed:', origin, error) })
  }

  /**
   * A reload closes the old document and opens the new one in one step, so the count is read again once that step is
   * done: the grant goes only when no page is left.
   */
  function watchPagesOf (origin: string): void {
    pageWatches.get(origin)?.()
    pageWatches.set(origin, pages.onceEmpty(origin, () => {
      queueMicrotask(() => {
        if (!sessionGranted.has(origin)) return
        if (pages.countAt(origin) > 0) watchPagesOf(origin)
        else dropAfterLastPage(origin)
      })
    }))
    if (pages.countAt(origin) === 0) dropAfterLastPage(origin)
  }

  /** The page's own contents, when it can say it has loaded another document. */
  function documentOf (caller: DialogCaller | undefined): { once (event: 'did-navigate', listener: () => void): unknown } | undefined {
    const contents = caller?.contents?.() as { once?: unknown } | undefined
    return typeof contents?.once === 'function' ? contents as { once (event: 'did-navigate', listener: () => void): unknown } : undefined
  }

  function rememberNo (origin: string, caller: DialogCaller | undefined): void {
    const page = documentOf(caller)
    if (page === undefined || caller?.stillOn(origin) === false) return
    let origins = declined.get(page)
    if (origins === undefined) {
      origins = new Set()
      declined.set(page, origins)
      page.once('did-navigate', () => { declined.delete(page) })
    }
    origins.add(origin)
  }

  const listed = (origin: string): boolean => !isLoopbackOrigin(origin) && allowList.listedKeyOf(origin) !== null

  function bareWorkerGranted (origin: string): boolean {
    // A loopback origin is decided by the session alone, whatever the list says of it.
    if (isLoopbackOrigin(origin)) return broker.app.heldSync(origin, BARE_WORKER)
    return listed(origin) && off.why(origin) === undefined
  }

  async function declaredWorker (origin: string): Promise<DeclaredWorker | undefined> {
    try {
      const worker = (await broker.app.manifest(origin)).capabilities.bare?.worker
      return worker === undefined ? undefined : { pack: worker.pack, entries: [...worker.entries] }
    } catch {
      return undefined
    }
  }

  const sameWorker = (a: DeclaredWorker | undefined, b: DeclaredWorker): boolean => a !== undefined && a.pack === b.pack && a.entries.join('\n') === b.entries.join('\n')

  async function ask (origin: string, caller: DialogCaller | undefined, opened: () => void): Promise<boolean> {
    if (caller !== undefined && !caller.stillOn(origin)) return false
    const page = documentOf(caller)
    if (page !== undefined && declined.get(page)?.has(origin) === true) return false
    const shown = await declaredWorker(origin)
    if (shown === undefined) return false
    let release: (() => void) | undefined
    try {
      if (broker.app.heldSync(origin, BARE_WORKER)) {
        if (sameWorker(shownFor.get(origin), shown)) return true
        // The yes covered another folder or other programs.
        await drop(origin)
      }
      release = holdCaller(caller)
      opened()
      const { response } = await askCaller(caller, {
        kind: 'consent',
        origin: formatOriginForDisplay(origin),
        warning: 'highest',
        title: BARE_WORKER_QUESTION_TITLE,
        message: BARE_WORKER_QUESTION_MESSAGE,
        detail: [BARE_WORKER_ROW_SENTENCE, bareWorkerEntriesLine(shown.entries), BARE_WORKER_SERVER_LINE, origin].join('\n'),
        buttons: [...BARE_WORKER_BUTTONS],
        cancelId: 0,
        doublePress: [ALLOW],
        focus: 'dialog'
      })
      if (response !== ALLOW) {
        rememberNo(origin, caller)
        return false
      }
      // The page may have moved on, or its manifest changed, while the question was up: a yes covers what was shown.
      if (caller !== undefined && !caller.stillOn(origin)) return false
      if (!sameWorker(await declaredWorker(origin), shown)) return false
      await broker.grant(origin, BARE_WORKER, [])
      sessionGranted.add(origin)
      shownFor.set(origin, shown)
      watchPagesOf(origin)
      return true
    } catch (error) {
      console.error('[consent] the bare.worker question or its grant failed:', origin, error)
      return false
    } finally {
      release?.()
    }
  }

  async function askBareWorker (origin: string, caller: DialogCaller | undefined): Promise<boolean> {
    if (!isLoopbackOrigin(origin)) return false
    // One call per origin and tab at a time: a page that asks again while the question is open shares that answer.
    const under = pending.find((entry) => entry.origin === origin && entry.callerId === caller?.id)
    if (under !== undefined) return await under.answer
    const entry = { origin, callerId: caller?.id, open: false, answer: Promise.resolve(false) }
    pending.push(entry)
    entry.answer = ask(origin, caller, () => { entry.open = true })
    try {
      return await entry.answer
    } finally {
      pending.splice(pending.indexOf(entry), 1)
    }
  }

  return {
    bareWorkerGranted,
    askBareWorker,
    onBareWorkerRevoked (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    listedState: (origin) => listed(origin) ? stateOf(off.why(origin)) : undefined,
    turnOff (origin) {
      if (!listed(origin) || off.why(origin) !== undefined) return false
      off.set(origin, true)
      revoked(origin)
      return true
    },
    turnOn (origin) {
      if (!listed(origin)) return false
      off.set(origin, false)
      return true
    },
    status () {
      const { off: turnedOff, lastError } = off.status()
      return { off: turnedOff, offError: lastError, sessionGrants: [...sessionGranted].sort(), asking: pending.filter((entry) => entry.open).map((entry) => entry.origin) }
    },
    dispose () {
      unwatch()
      for (const stop of pageWatches.values()) stop()
      pageWatches.clear()
      listeners.clear()
    }
  }
}
