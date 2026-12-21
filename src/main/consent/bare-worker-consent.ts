// Who may run a Pear desktop app's worker as a process of this computer (`bare.worker`, provisional):
//   - an origin `https://<label>.ipns.orivon` whose key is on the allow-list holds it with no question, until the person
//     turns it off (`BareWorkerOffStore`); the pre-grant is derived from the list at each question and never written to the ledger;
//   - a loopback origin is asked, under the highest warning level and with two presses, and a yes is a session grant in the
//     ledger, as every loopback grant is (T13c); it is asked again each session and each time the grant is gone;
//   - every other origin is refused, and nothing is asked.
// No Web3 Score level changes any of this: the level is never read here. The question and the row are this file's and
// `../permissions/bare-worker-row.ts`'s; the ordinary prompts never offer the kind (`../../broker/policy/request-grant.ts`).
import type { Broker } from '../../broker/broker-contracts.js'
import { isLoopbackHost, isPersistableOrigin } from '../../broker/policy/origin.js'
import type { CapabilityKind } from '../../contracts/index.js'
import type { BareWorkerOffStore } from './bare-worker-off.js'
import { askCaller, holdCaller } from './ask-caller.js'
import { formatOriginForDisplay } from './grant-prompt-origin.js'
import type { DialogCaller } from './request-grant.js'

export const BARE_WORKER: CapabilityKind = 'bare.worker'

/** What the consent needs of the allow-list (`../bare/allow-list.ts`'s `BareAllowList` satisfies it). */
export interface BareWorkerListing {
  /** The normalised key when `origin` is `https://<label>.ipns.orivon` and its key is listed now; else null. */
  listedKeyOf (origin: string): string | null
}

/** What the consent needs of the broker: the session grant of a loopback origin, and a way to see it go. */
export interface BareWorkerBroker {
  readonly app: Pick<Broker['app'], 'heldSync' | 'manifest'>
  grant: Broker['grant']
  onGrantsChanged: Broker['onGrantsChanged']
}

export interface BareWorkerConsentDeps {
  readonly allowList: BareWorkerListing
  readonly off: BareWorkerOffStore
  readonly broker: BareWorkerBroker
}

/** What the site's permissions show for an origin whose key is on the list. */
export interface BareWorkerListedState {
  /** False once the person turned it off. */
  readonly on: boolean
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
  /** Loopback only: asks the person under the top warning level, two presses; resolves the answer. Any other origin is refused with no question. */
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

export const BARE_WORKER_QUESTION_TITLE = 'Let this page run a program on your computer?'
const MESSAGE = 'This page is not from a developer Orivon knows. The program it starts can do everything you can do on this computer, and no Orivon protection applies to it. Allow it only for code you are writing yourself.'
/** The headline of the permission row, and the first line of the question's detail. */
export const BARE_WORKER_ROW_SENTENCE = 'Run a program on your computer with everything you can do on it'
/** The line under the row of a listed publisher's app. */
export const BARE_WORKER_LISTED_NOTE = "Granted by Orivon's list of known developers."
/** The line under the row once the person turned the pre-grant off. */
export const BARE_WORKER_OFF_NOTE = "You turned this off. Orivon's list of known developers would otherwise allow it."
const SERVER_LINE = "Its files come from this page's own server, and Orivon does not check them"
const BUTTONS = ["Don't allow", 'Allow (press twice)'] as const
const ALLOW = 1
/** The entries the question names before it says how many more there are. */
const ENTRIES_SHOWN = 8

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

function entriesLine (entries: readonly string[]): string {
  const shown = entries.slice(0, ENTRIES_SHOWN).join(', ')
  const more = entries.length - ENTRIES_SHOWN
  return `Programs it may start: ${shown}${more > 0 ? ` and ${String(more)} more` : ''}`
}

export function createBareWorkerConsent (deps: BareWorkerConsentDeps): BareWorkerConsent {
  const { allowList, off, broker } = deps
  const listeners = new Set<(origin: string) => void>()
  /** Loopback origins this consent gave the session grant: the ones whose going is told. */
  const sessionGranted = new Set<string>()
  const asking: Array<{ readonly origin: string, readonly callerId: unknown, readonly answer: Promise<boolean> }> = []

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
      sessionGranted.delete(origin)
      revoked(origin)
    }
  })

  const listed = (origin: string): boolean => !isLoopbackOrigin(origin) && allowList.listedKeyOf(origin) !== null

  function bareWorkerGranted (origin: string): boolean {
    // A loopback origin is decided by the session alone, whatever the list says of it.
    if (isLoopbackOrigin(origin)) return broker.app.heldSync(origin, BARE_WORKER)
    return listed(origin) && !off.has(origin)
  }

  async function declaredWorker (origin: string): Promise<DeclaredWorker | undefined> {
    try {
      const worker = (await broker.app.manifest(origin)).capabilities.bare?.worker
      return worker === undefined ? undefined : { pack: worker.pack, entries: [...worker.entries] }
    } catch {
      return undefined
    }
  }

  async function ask (origin: string, caller: DialogCaller | undefined): Promise<boolean> {
    if (caller !== undefined && !caller.stillOn(origin)) return false
    const shown = await declaredWorker(origin)
    if (shown === undefined) return false
    const release = holdCaller(caller)
    try {
      const { response } = await askCaller(caller, {
        kind: 'consent',
        origin: formatOriginForDisplay(origin),
        warning: 'highest',
        title: BARE_WORKER_QUESTION_TITLE,
        message: MESSAGE,
        detail: [BARE_WORKER_ROW_SENTENCE, entriesLine(shown.entries), SERVER_LINE, origin].join('\n'),
        buttons: [...BUTTONS],
        cancelId: 0,
        doublePress: [ALLOW],
        focus: 'dialog'
      })
      if (response !== ALLOW) return false
      // The page may have moved on, or its manifest changed, while the question was up: a yes covers what was shown.
      if (caller !== undefined && !caller.stillOn(origin)) return false
      const now = await declaredWorker(origin)
      if (now === undefined || now.pack !== shown.pack || now.entries.join('\n') !== shown.entries.join('\n')) return false
      await broker.grant(origin, BARE_WORKER, [])
      sessionGranted.add(origin)
      return true
    } catch (error) {
      console.error('[consent] the bare.worker question or its grant failed:', origin, error)
      return false
    } finally {
      release()
    }
  }

  async function askBareWorker (origin: string, caller: DialogCaller | undefined): Promise<boolean> {
    if (!isLoopbackOrigin(origin)) return false
    if (broker.app.heldSync(origin, BARE_WORKER)) return true
    // One question per origin and tab at a time: a page that asks again while it is open shares that answer.
    const open = asking.find((entry) => entry.origin === origin && entry.callerId === caller?.id)
    if (open !== undefined) return await open.answer
    const entry = { origin, callerId: caller?.id, answer: ask(origin, caller) }
    asking.push(entry)
    try {
      return await entry.answer
    } finally {
      asking.splice(asking.indexOf(entry), 1)
    }
  }

  return {
    bareWorkerGranted,
    askBareWorker,
    onBareWorkerRevoked (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    listedState: (origin) => listed(origin) ? { on: !off.has(origin) } : undefined,
    turnOff (origin) {
      if (!listed(origin) || off.has(origin)) return false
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
      return { off: turnedOff, offError: lastError, sessionGrants: [...sessionGranted].sort(), asking: asking.map((entry) => entry.origin) }
    },
    dispose () {
      unwatch()
      listeners.clear()
    }
  }
}
