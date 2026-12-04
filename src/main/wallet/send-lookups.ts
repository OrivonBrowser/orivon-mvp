// The send form's lookups. A name is looked up by the browser's own call of NAMES_PAY_0_1 payTo, shaped as any caller's, and the answer is kept here by an opaque
// id for the send that may start from it; the page names the id and never an account. The same call is made again, with the same shape, right before a signature.
// README.md's Design notes say why the call carries no site, no parent and no provider.
import { randomUUID } from 'node:crypto'
import { noteProblem as noteProblemInDiagnostics } from '../diagnostics/problem-hook.js'
import type { NewProblem } from '../diagnostics/problem-notes.js'
import type { StandardRouter } from '../standards/standard-router.js'
import { WALLET_PRINCIPAL } from './net-reads.js'
import type { SendAsset } from './send-assets.js'
import { readRecipient } from './send-recipient.js'
import type { RecipientRefusal } from './send-recipient.js'
import type { SendEnding, SendStats } from './send-stats.js'

const PAYMENT_CODE = 'NAMES_PAY_0_1'

/** How many answers a page holds at once; the oldest goes first. */
export const SEND_HELD_LIMIT = 8
/** How long an answer is held. */
export const SEND_HELD_MS = 10 * 60_000

export const RECHECK_CHANGED_WORDS = 'The account a name is paid to changed after the person looked it up, so the send was stopped and nothing was sent.'
export const RECHECK_UNREAD_WORDS = 'A name could not be looked up again right before a send was signed, so the send was stopped and nothing was sent.'

/** Whether the first resolver of a name's ending is one Orivon ships or one the person installed. */
export type AnswererKind = 'orivon' | 'installed'
/** `unknown` when nothing says who answers the ending; `typed` for an address the person typed, which no one answered. */
export type LookupKind = AnswererKind | 'unknown' | 'typed'

export interface HeldLookup {
  readonly id: string
  /** The name as it was looked up, or the typed address in the one spelling of its coin. */
  readonly text: string
  /** The coin the name was looked up on, or the coin of the asset the address was typed for. */
  readonly coinType: number | undefined
  readonly account: string
  /** Who answered, as the router named it; absent for a typed address. */
  readonly by?: string
  readonly proven: boolean
  readonly block?: number
  readonly kind: LookupKind
  /** The send's number in this launch, which the log names every step of it by (a lookup, a recheck, the send made from it) and never says what it pays. */
  readonly number: number
  /** When the answer stops being held, in the clock's milliseconds: a send made from it lives no longer. */
  readonly expires: number
}

/** How a lookup of a name ended without an answer to hold: the router's own codes, and `no-account` for a name that holds none. */
export type LookupFailure = 'no-account' | 'invalid' | 'unavailable' | 'timeout' | 'limit' | 'closed'
export type LookupOutcome = { readonly held: HeldLookup } | { readonly refused: LookupFailure | RecipientRefusal }
export type RecheckOutcome = 'same' | 'changed' | 'unread'

export interface SendLookups {
  /** Reads `text` as the recipient of `asset`: an address is held as typed, a name is looked up, anything else is refused. A newer lookup of the page ends the older one. */
  lookup: (page: object, text: string, asset: SendAsset) => Promise<LookupOutcome>
  /** What `page` holds under `id`, or undefined for an id that is unknown, expired, another page's or gone. */
  held: (page: object, id: string) => HeldLookup | undefined
  /**
   * Holds the lookup `id` for a send made from it, and answers what lets it go (once; calling it again does nothing). A lookup so held is never pushed out by newer ones of its page and
   * counts against the page's eight, outlives its ten minutes and its page for `recheck`, and is forgotten when released. Undefined for an id that is unknown.
   */
  pin: (id: string) => (() => void) | undefined
  /** Asks again what the lookup asked, and compares who answered, what and whether it is proven; never `same` for an answer that is not read. */
  recheck: (id: string, signal: AbortSignal) => Promise<RecheckOutcome>
  /** Ends the lookup in flight for the page and forgets what it holds. */
  drop: (page: object) => void
}

export interface SendLookupsOptions {
  readonly callInternal: StandardRouter['callInternal']
  /** Who answers the name's ending first, as the order the consent question reads says; undefined when nothing does. `ending` is the last label in lower case. */
  readonly answererOf: (ending: string) => AnswererKind | undefined
  readonly now: () => number
  readonly counts: Pick<SendStats, 'note'>
  readonly noteProblem?: (problem: NewProblem) => unknown
  readonly log?: (line: string) => void
  readonly newId?: () => string
}

interface Stored {
  readonly held: HeldLookup
  readonly owner: object
  /** The send's number in this launch, which the log names it by. */
  readonly number: number
  readonly expires: number
  /** How many sends hold it now; a lookup held is kept past its ten minutes and past its page. */
  pins: number
  /** Whether its page went while it was held: it is forgotten when the last send lets go. */
  orphan: boolean
}

interface Read {
  readonly account: string
  readonly by: string
  readonly proven: boolean
  readonly block?: number
}

type Asked = { readonly read: Read } | { readonly failure: LookupFailure }

/**
 * What a send holds of an answer. A name resolver the person installed may say that it proved the account, and a page that asks reads it as said; a send that moves money does not hold it as proof,
 * because its sheets show no level beside the answer to judge that word by, so they keep their caution for such an answer, as `kind` (main's own reading of the provider) says.
 */
function heldAs (read: Read, kind: LookupKind): Read {
  return kind === 'installed' && read.proven ? { account: read.account, by: read.by, proven: false } : read
}

const FAILURE_ENDINGS: Readonly<Record<LookupFailure, SendEnding>> = {
  'no-account': 'lookupNoAccount', invalid: 'lookupInvalid', unavailable: 'lookupUnavailable', timeout: 'lookupTimeout', limit: 'lookupLimit', closed: 'lookupClosed'
}

/** The router's code for a call that ended, and `unavailable` for anything else that went wrong: nobody answered. */
function failureOf (error: unknown): LookupFailure {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return code === 'invalid' || code === 'timeout' || code === 'limit' || code === 'closed' ? code : 'unavailable'
}

/** The account and provenance of an answer of payTo; null for a name that holds no account, and undefined for a value that is not the shape the standard declares. */
function readAnswer (value: unknown): Read | null | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { recipient, provenance } = value as { recipient?: unknown, provenance?: unknown }
  if (recipient !== null && (typeof recipient !== 'string' || recipient === '')) return undefined
  if (typeof provenance !== 'object' || provenance === null) return undefined
  const { by, proven, block } = provenance as { by?: unknown, proven?: unknown, block?: unknown }
  if (typeof by !== 'string' || typeof proven !== 'boolean') return undefined
  if (block !== undefined && (typeof block !== 'number' || !Number.isSafeInteger(block) || block < 0)) return undefined
  return recipient === null ? null : { account: recipient, by, proven, ...(block === undefined ? {} : { block }) }
}

export function createSendLookups (options: SendLookupsOptions): SendLookups {
  const { callInternal, answererOf, now, counts } = options
  const noteProblem = options.noteProblem ?? noteProblemInDiagnostics
  const log = options.log ?? ((line: string) => { console.log(line) })
  const newId = options.newId ?? randomUUID
  const stored = new Map<string, Stored>()
  const idsOf = new WeakMap<object, string[]>()
  const inFlight = new WeakMap<object, AbortController>()
  let launched = 0

  function end (ending: SendEnding, number: number | undefined, word: string): void {
    counts.note(ending)
    log(`[wallet] send${number === undefined ? '' : ` #${String(number)}`}: ${word}`)
  }

  function forget (id: string): void {
    const found = stored.get(id)
    if (found === undefined) return
    stored.delete(id)
    const ids = idsOf.get(found.owner)
    const at = ids?.indexOf(id) ?? -1
    if (at >= 0) ids?.splice(at, 1)
  }

  const pinned = (id: string): boolean => (stored.get(id)?.pins ?? 0) > 0

  /** Makes room for one more answer of the page by pushing out its oldest that no send holds; false when all eight are held. */
  function room (page: object): boolean {
    const ids = idsOf.get(page) ?? []
    while (ids.length >= SEND_HELD_LIMIT) {
      const oldest = ids.find((id) => !pinned(id))
      if (oldest === undefined) return false
      forget(oldest)
    }
    return true
  }

  function keep (page: object, held: Omit<HeldLookup, 'id' | 'expires' | 'number'>, number: number): HeldLookup | undefined {
    if (!room(page)) return undefined
    const expires = now() + SEND_HELD_MS
    const whole: HeldLookup = { id: newId(), ...held, number, expires }
    const ids = idsOf.get(page) ?? []
    idsOf.set(page, ids)
    ids.push(whole.id)
    stored.set(whole.id, { held: whole, owner: page, number, expires, pins: 0, orphan: false })
    return whole
  }

  /** The one call both the lookup and the recheck make, so that a resolver cannot tell them apart. */
  async function ask (text: string, coinType: number, signal: AbortSignal): Promise<Asked> {
    try {
      const read = readAnswer(await callInternal(WALLET_PRINCIPAL, PAYMENT_CODE, 'payTo', [text, coinType], { signal }))
      if (read === undefined) return { failure: 'invalid' }
      return read === null ? { failure: 'no-account' } : { read }
    } catch (error) {
      return { failure: failureOf(error) }
    }
  }

  function kindOf (ending: string): LookupKind {
    try {
      return answererOf(ending) ?? 'unknown'
    } catch {
      return 'unknown'
    }
  }

  function refused (failure: LookupFailure, number: number): LookupOutcome {
    end(FAILURE_ENDINGS[failure], number, failure)
    return { refused: failure }
  }

  async function lookup (page: object, text: string, asset: SendAsset): Promise<LookupOutcome> {
    inFlight.get(page)?.abort()
    inFlight.delete(page)
    launched += 1
    const number = launched
    const reading = readRecipient(text, asset)
    if (reading.kind === 'refused') {
      end('typedRefused', number, 'typed address refused')
      return { refused: reading.reason }
    }
    // Eight sends holding their answers leave no room: nothing is asked of a resolver for a lookup there is nowhere to keep.
    if (reading.kind === 'address') {
      const held = keep(page, { text: reading.address, coinType: asset.coinType, account: reading.address, proven: false, kind: 'typed' }, number)
      if (held === undefined) return refused('limit', number)
      end('typedTaken', number, 'typed address taken')
      return { held }
    }
    if (asset.coinType === undefined) {
      end('typedRefused', number, 'typed address refused')
      return { refused: 'no-coin' }
    }
    if (!room(page)) return refused('limit', number)
    const controller = new AbortController()
    inFlight.set(page, controller)
    const asked = await ask(reading.name, asset.coinType, controller.signal)
    if (inFlight.get(page) === controller) inFlight.delete(page)
    // An answer that came after the lookup was replaced belongs to a text the form no longer shows.
    if (controller.signal.aborted) return refused('closed', number)
    if ('failure' in asked) return refused(asked.failure, number)
    const kind = kindOf(reading.ending)
    const read = heldAs(asked.read, kind)
    const held = keep(page, { text: reading.name, coinType: asset.coinType, account: read.account, by: read.by, proven: read.proven, ...(read.block === undefined ? {} : { block: read.block }), kind }, number)
    if (held === undefined) return refused('limit', number)
    end(read.proven ? 'lookupProven' : 'lookupAnswered', number, read.proven ? 'proven' : kind)
    return { held }
  }

  function heldBy (page: object, id: string): HeldLookup | undefined {
    const found = stored.get(id)
    if (found === undefined || found.orphan || found.owner !== page) return undefined
    if (found.expires <= now()) {
      // A lookup a send holds is kept for the recheck, but no send can start from it any more.
      if (found.pins === 0) forget(id)
      return undefined
    }
    return found.held
  }

  async function recheck (id: string, signal: AbortSignal): Promise<RecheckOutcome> {
    const live = stored.get(id)
    if (live === undefined || (live.expires <= now() && live.pins === 0)) {
      forget(id)
      return unread(undefined)
    }
    const { held, number } = live
    // The person typed this account: nothing could have changed it, and nothing was asked for it.
    if (held.kind === 'typed') return 'same'
    if (held.coinType === undefined) return unread(number)
    const asked = await ask(held.text, held.coinType, signal)
    if (signal.aborted || 'failure' in asked) return unread(number)
    const read = heldAs(asked.read, held.kind)
    if (read.account === held.account && read.by === held.by && read.proven === held.proven) {
      end('recheckSame', number, 'recheck same')
      return 'same'
    }
    end('recheckChanged', number, 'recheck changed')
    noteProblem({ area: 'wallet', summary: RECHECK_CHANGED_WORDS, code: 'send-name-changed' })
    return 'changed'
  }

  function unread (number: number | undefined): RecheckOutcome {
    end('recheckUnread', number, 'recheck unread')
    noteProblem({ area: 'wallet', summary: RECHECK_UNREAD_WORDS, code: 'send-name-unread' })
    return 'unread'
  }

  function pin (id: string): (() => void) | undefined {
    const found = stored.get(id)
    if (found === undefined) return undefined
    found.pins += 1
    let released = false
    return () => {
      if (released) return
      released = true
      found.pins -= 1
      if (found.pins === 0 && found.orphan) forget(id)
    }
  }

  return {
    lookup,
    held: heldBy,
    pin,
    recheck,
    drop (page) {
      inFlight.get(page)?.abort()
      inFlight.delete(page)
      for (const id of [...idsOf.get(page) ?? []]) {
        const found = stored.get(id)
        // What a send holds outlives the page, for a payment that goes on after the page is gone, and is forgotten with the send.
        if (found !== undefined && found.pins > 0) {
          found.orphan = true
          const ids = idsOf.get(page)
          ids?.splice(ids.indexOf(id), 1)
        } else forget(id)
      }
      idsOf.delete(page)
    }
  }
}
