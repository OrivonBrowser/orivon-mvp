// Where a site's own transaction, or a member of a series, stands among the transactions of its address. The active Crypto's `place` says which line it is, the number the caller
// named and the next one by the chain's count; the number is taken in the payments' ledger (`site-nonces.ts`) and handed to the Crypto's `prepare` as `about.place`, so the Crypto
// and the Account see a number and nothing of the ledger, and core reads no byte and names no chain. A payment's own signature holds the ledger's turn itself and never comes here.
import { fail, isOrivonErrorLike } from '../../broker/errors.js'
import type { CryptoOperation } from '../../wallet/crypto.js'
import type { ConfirmRow } from '../shell/confirm-sheet/confirm-spec.js'
import { addressHeld } from '../standards/standard-router.js'
import { ADDRESS_AWAITS_WORDS } from '../standards/page-words.js'
import type { ProviderContext, ServedParties } from '../standards/standard-router.js'
import { placeOf, rootOf } from './asking-place.js'
import type { PlaceDeps } from './asking-place.js'
import type { CryptoMoney, MoneySource } from './crypto-money.js'
import { AddressAwaitsAnswer, lineOf, siteNonces } from './site-nonces.js'
import type { AddressHolder, Follow, SiteNonces } from './site-nonces.js'
import type { Session } from './wallet-session.js'

/** What the sheet says of a transaction that goes behind another of its address. */
export const GOES_AFTER: ConfirmRow = { label: 'Order', value: 'Goes after an earlier transaction from this address that is not in a block yet' }

/** What the sheet says of a transaction whose nonce an earlier transaction of its address, not in a block yet, already uses. */
export const REPLACES: ConfirmRow = { label: 'Order', value: 'Replaces an earlier transaction from this address that is not in a block yet' }

/**
 * The longest a site's transaction waits for its address, and never more than half of what is left of the call when the call has a deadline: a wait that used the call up would
 * end in the router's `timeout` with no sheet drawn and no word, and this ends well before, with an answer that says a transaction is in the way. A call with no deadline waits
 * this long alone: the wait is not the person's, so it is never a way to keep a call open. The wait for a request of a site that the person has not answered is the person's, and
 * runs no clock: it ends with the request, or with the call (the page cancels it or leaves). The code is `limit`, the contract's resource limit, which here is the cap on the
 * transactions of one address in flight: a code lists no codes per function, so any of the contract's may be answered, and `unavailable` would tell a page that speaks EIP-1193
 * that the wallet is disconnected.
 */
export const WAIT_FOR_ADDRESS_MS = 20_000

/** What a site's transaction, or a series, ends with when an earlier transaction of its address is still in the way: the marked `limit`, which the router passes on. */
export const addressInTheWay = (): Error => addressHeld(fail('limit', 'an earlier transaction from this address has not gone through yet'))

/**
 * What a series ends with when a request on its address is still waiting for the person's answer or being signed by their Account, which nothing but the person ends: the marked
 * `limit`, at once. It names no site and no tab: the page that asks is not told which other page asked first, or where (the log has the tab).
 */
export const addressAwaitsAnswer = (): Error => addressHeld(fail('limit', ADDRESS_AWAITS_WORDS))

/** How long a call with `leftMs` left waits for its address at most; `Infinity` for a call with no deadline. */
export const patienceOf = (leftMs: number): number => Math.max(0, Math.min(WAIT_FOR_ADDRESS_MS, leftMs / 2))

export interface PlacingDeps {
  readonly nonces: SiteNonces
  readonly log: (message: string) => void
  readonly now: () => number
  /** Whether the tab the call's sheet is asked on is not in front of its window; taken as false when left out, for a call with no tab and when the browser cannot tell. */
  readonly inBackground?: (parties: ServedParties) => boolean
}

/** Where a site's transaction, or a member of a series, takes its place among the transactions of its address: the door the payments provide unless one is given, and the log a report reads. */
export const placingOf = (deps: { readonly nonces?: SiteNonces, readonly log?: (message: string) => void, readonly flow: { readonly now: () => number, readonly places?: PlaceDeps } }): PlacingDeps => {
  const { places } = deps.flow
  return {
    nonces: deps.nonces ?? siteNonces,
    log: deps.log ?? ((message) => { console.warn(message) }),
    now: deps.flow.now,
    inBackground: (parties) => {
      if (places?.inFront === undefined) return false
      const place = placeOf(parties, places)
      return place.kind === 'tab' && !places.inFront(place.contents)
    }
  }
}

/** The line a transaction takes its place in, and what the ledger asks of the chain about it. */
export interface Line {
  /** `lineOf` of the key the Crypto named and the address. */
  readonly key: string
  /** The number the caller named. */
  readonly given?: number
  /** The next free place by the chain's count, read once the address is free of every payment in flight. */
  readonly next: () => Promise<number>
  /** The Crypto could not count the line when it was asked, so only a number the caller named can be placed in it. */
  readonly uncounted?: true
  readonly follow?: Follow
}

export interface TakenPlace {
  readonly place: number
  /** Rows the sheet shows besides what the Crypto read from the bytes. */
  readonly rows: readonly ConfirmRow[]
  /** Whether the number is one an earlier transaction of the address, not in a block yet, already uses. */
  readonly replaces: boolean
  /** The person confirmed the sheet and the Account is at work: a payment that meets the address is told its request is being signed, not waiting for an answer. */
  readonly confirmed: () => void
  /** The signature was made and the bytes (`raw`, when the answer was some) are on their way to the person's page: the address stays held until the send is told or a block has the place. */
  readonly signed: (raw?: Uint8Array, id?: string) => void
  /** The call ended with no signature, or with bytes nobody will send: the address is let go and no place stays taken. */
  readonly unsigned: () => void
}

const HOLDER_WORDS: Readonly<Record<AddressHolder, string>> = {
  site: 'an earlier transaction of a site that is not told over',
  series: 'a series of transactions that is being sent',
  other: 'a payment, or a turn ahead of it',
  request: 'a request of a site that waits for the person, or for their account'
}

const seconds = (ms: number): string => String(Math.round(ms / 1000))

/** The chain could not be asked where a transaction stands before anything was waited for: the caller lets the Crypto's own refusal speak first, when it has one. */
export class Unplaceable extends Error {
  override readonly name = 'Unplaceable'
  constructor (readonly reason: unknown) { super('the Crypto could not say where the transaction stands') }
}

const NO_ANSWER = 'no provider can answer this call now'

/**
 * The line of the transaction `operation` asks to sign, as the Crypto's money answers it, or undefined for an operation with no numbered place. `serving` is the Crypto asked inside the
 * call, and `later` the same asked for the site of the call once the call is over, which the ledger follows the transaction with: the site may be on a route of its own, so what became of
 * its transaction is never asked by the person's.
 */
export async function lineFrom (serving: CryptoMoney, later: (signal: AbortSignal) => CryptoMoney | undefined, operation: CryptoOperation, from: MoneySource): Promise<Line | undefined> {
  const asked = async (money: CryptoMoney | undefined) => {
    const answer = await money?.place(operation, from)
    if (answer === undefined || !answer.ok) throw fail('unavailable', NO_ANSWER)
    return answer.value
  }
  const first = await asked(serving)
  if (first === null) return undefined
  /** The count of the same line; a Crypto that names another line now (the network changed) has answered nothing of this one. */
  const count = async (money: CryptoMoney | undefined): Promise<number> => {
    const again = await asked(money)
    if (again === null || again.key !== first.key || again.next === undefined) throw fail('unavailable', NO_ANSWER)
    return again.next
  }
  return {
    key: lineOf(first.key, from.address),
    ...(first.given === undefined ? {} : { given: first.given }),
    ...(first.next === undefined ? { uncounted: true as const } : {}),
    next: async () => await count(serving),
    follow: {
      count: async (signal) => await count(later(signal)),
      look: async (id, raw, signal) => {
        const answer = await later(signal)?.look(id, Buffer.from(raw).toString('hex'), null)
        if (answer === undefined || !answer.ok) throw fail('unavailable', NO_ANSWER)
        return answer.value.state
      }
    }
  }
}


/**
 * Takes the place of a transaction after every payment of the address in flight. `line` is asked first, and undefined takes nothing; a failure there is `Unplaceable`. A wait is
 * logged when it begins and when it ends, with what held the address, and never the address, an amount or a site.
 */
export async function takePlace (
  deps: PlacingDeps,
  job: { readonly session: Session, readonly context: ProviderContext, readonly line: () => Promise<Line | undefined>, readonly given?: number, readonly sendsLater?: true }
): Promise<TakenPlace | undefined> {
  const { session, context } = job
  let line: Line | undefined
  try {
    line = await job.line()
  } catch (error) {
    if (context.signal.aborted) throw fail('closed', 'the call is no longer wanted')
    deps.log('[wallet] a site transaction was not signed: the node did not give the chain')
    throw new Unplaceable(isOrivonErrorLike(error) ? error : fail('unavailable', NO_ANSWER))
  }
  if (line === undefined) return undefined
  const named = job.given ?? line.given
  if (line.uncounted === true && named === undefined) {
    deps.log('[wallet] a site transaction was not signed: the node did not give the count of the address')
    throw new Unplaceable(fail('unavailable', NO_ANSWER))
  }
  const unavailable = (): never => { throw fail('unavailable', NO_ANSWER) }
  const impatient = new AbortController()
  let patience = patienceOf(context.deadlineAt - deps.now())
  let timer: ReturnType<typeof setTimeout> | undefined
  /** Starts the clock of the wait for a payment or a transaction the chain ends; it runs from the last time it was started, and never while a request waits for the person. */
  const tick = (): void => {
    if (timer !== undefined) return
    patience = patienceOf(context.deadlineAt - deps.now())
    timer = setTimeout(() => { impatient.abort() }, patience)
  }
  const stopTick = (): void => {
    clearTimeout(timer)
    timer = undefined
  }
  tick()
  let failed: 'the count of the address' | undefined
  let began: number | undefined
  let waitedMs = 0
  let heldBy: AddressHolder = 'other'
  const waited = (then: string): void => {
    if (began === undefined) return
    deps.log(`[wallet] a site transaction waited ${seconds(waitedMs)} s for its address, held by ${HOLDER_WORDS[heldBy]}, and ${then}`)
    began = undefined
  }
  /** The chain's count; what it could not give is told in the log. */
  const latest = async (): Promise<number> => {
    try {
      const value = await (line as Line).next()
      if (Number.isSafeInteger(value) && value >= 0) return value
    } catch (error) {
      failed = 'the count of the address'
      throw error
    }
    failed = 'the count of the address'
    return unavailable()
  }
  try {
    const claim = await deps.nonces.claim({
      line: line.key,
      ...(line.follow === undefined ? {} : { follow: line.follow }),
      origin: rootOf(session.parties),
      address: session.text,
      ...(named === undefined ? {} : { given: named }),
      ...(job.sendsLater === true ? { sendsLater: true as const } : {}),
      latest,
      signal: AbortSignal.any([context.signal, impatient.signal]),
      inBackground: () => deps.inBackground?.(session.parties) === true,
      waiting: (on, by) => {
        if (on) {
          if (by !== undefined) heldBy = by
          if (by === 'request') stopTick()
          else tick()
          if (began !== undefined) return
          began = deps.now()
          deps.log('[wallet] a site transaction waits for its address to be free of earlier transactions')
          return
        }
        if (began !== undefined) waitedMs = deps.now() - began
      }
    })
    waited('went on')
    if (claim.ahead > 0) deps.log(`[wallet] a site transaction takes a nonce ${String(claim.ahead)} above the node's count: earlier transactions of its address are not in a block yet`)
    if (claim.replaces) deps.log('[wallet] a site transaction names a nonce an earlier transaction of its address, not in a block yet, already uses: it replaces it')
    return {
      place: claim.nonce,
      rows: [...claim.ahead > 0 ? [GOES_AFTER] : [], ...claim.replaces ? [REPLACES] : []],
      replaces: claim.replaces,
      confirmed: claim.confirmed,
      signed: claim.signed,
      unsigned: claim.unsigned
    }
  } catch (error) {
    if (began !== undefined) waitedMs = Math.max(waitedMs, deps.now() - began)
    if (context.signal.aborted) {
      waited('the page left')
      throw fail('closed', 'the call is no longer wanted')
    }
    if (error instanceof AddressAwaitsAnswer) {
      waited('was told at once that a request waits for the person\'s answer')
      deps.log(`[wallet] a site transaction was not placed: a request of a site on its address is ${error.signing ? 'being signed by the person\'s account' : `waiting for the person's answer${error.elsewhere ? ', in another tab' : ''}`}, which only its end lets go`)
      throw addressAwaitsAnswer()
    }
    if (impatient.signal.aborted && began !== undefined) {
      waited(`gave up at the limit of ${seconds(patience)} s`)
      throw addressInTheWay()
    }
    waited('failed')
    deps.log(`[wallet] a site transaction was not signed: ${failed === undefined ? 'its place among the transactions of its address could not be taken' : `the node did not give ${failed}`}`)
    if (isOrivonErrorLike(error)) throw error
    return unavailable()
  } finally {
    stopTick()
  }
}
