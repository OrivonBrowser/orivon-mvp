// Where a site's own Ethereum transaction stands among the transactions of its address. The nonce is taken through the payments' ledger (`site-nonces.ts`) and put
// into the transaction the Crypto is asked to prepare, so the Crypto and the Account see a number and nothing of the ledger; a payment's own signature
// names its nonce, holds the ledger's turn itself, and never comes here.
import { fail, isOrivonErrorLike } from '../../broker/errors.js'
import { PAYMENTS_PRINCIPAL } from '../../broker/policy/principal.js'
import type { EthNetCall } from '../../wallet/eth/eth-crypto.js'
import type { ConfirmRow } from '../shell/confirm-sheet/confirm-spec.js'
import { addressHeld } from '../standards/standard-router.js'
import { ADDRESS_AWAITS_WORDS } from '../standards/page-words.js'
import type { ProviderContext, ServedParties } from '../standards/standard-router.js'
import { placeOf, rootOf } from './asking-place.js'
import type { PlaceDeps } from './asking-place.js'
import { AddressAwaitsAnswer, siteNonces } from './site-nonces.js'
import type { AddressHolder, SiteNonces } from './site-nonces.js'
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
 * transactions of one address in flight: ETH_0_1 lists no codes per function, so any of the contract's may be answered, and `unavailable` would tell a page that speaks EIP-1193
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

export interface SiteTransactionDeps {
  readonly nonces: SiteNonces
  readonly log: (message: string) => void
  readonly now: () => number
  /** Whether the tab the call's sheet is asked on is not in front of its window; taken as false when left out, for a call with no tab and when the browser cannot tell. */
  readonly inBackground?: (parties: ServedParties) => boolean
}

/** Where a site's transaction, or a member of a series, takes its place among the transactions of its address: the door the payments provide unless one is given, and the log a report reads. */
export const placingOf = (deps: { readonly nonces?: SiteNonces, readonly log?: (message: string) => void, readonly flow: { readonly now: () => number, readonly places?: PlaceDeps } }): SiteTransactionDeps => {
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

export interface PlacedTransaction {
  /** The arguments of the call, with the nonce the transaction signs at. */
  readonly args: readonly unknown[]
  /** Rows the sheet shows besides what the Crypto read from the bytes. */
  readonly rows: readonly ConfirmRow[]
  /** Whether the nonce is one an earlier transaction of the address, not in a block yet, already uses. */
  readonly replaces: boolean
  /** The person confirmed the sheet and the Account is at work: a payment that meets the address is told its request is being signed, not waiting for an answer. */
  readonly confirmed: () => void
  /** The signature was made and the bytes (`raw`, when the answer was a signed transaction) are on their way to the person's page: the address stays held until the send is told or a block has the nonce. */
  readonly signed: (raw?: Uint8Array) => void
  /** The call ended with no signature, or with bytes nobody will send: the address is let go and no nonce stays taken. */
  readonly unsigned: () => void
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array)

const HOLDER_WORDS: Readonly<Record<AddressHolder, string>> = {
  site: 'an earlier transaction of a site that is not told over',
  series: 'a series of transactions that is being sent',
  other: 'a payment, or a turn ahead of it',
  request: 'a request of a site that waits for the person, or for their account'
}

const seconds = (ms: number): string => String(Math.round(ms / 1000))

/**
 * Takes the place of the transaction `args` asks to sign, after every payment of the address in flight. Nothing is taken for a call whose arguments the Crypto
 * is to refuse, or for a payment's own. A wait is logged when it begins and when it ends, with what held the address, and never the address, an amount or a site.
 */
export async function placeTransaction (
  deps: SiteTransactionDeps,
  job: { readonly session: Session, readonly context: ProviderContext, readonly net: EthNetCall, readonly args: readonly unknown[], readonly sendsLater?: true }
): Promise<PlacedTransaction | undefined> {
  const { session, context, net } = job
  if (session.parties.caller === PAYMENTS_PRINCIPAL && session.parties.internal === true) return undefined
  const [transaction] = job.args
  if (job.args.length !== 1 || !isRecord(transaction)) return undefined
  const named = transaction['nonce']
  if (named !== undefined && !(typeof named === 'number' && Number.isSafeInteger(named) && named >= 0)) return undefined

  const unavailable = (): never => { throw fail('unavailable', 'no provider can answer this call now') }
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
  let failed: 'the chain' | 'the count of the address' | undefined
  let began: number | undefined
  let waitedMs = 0
  let heldBy: AddressHolder = 'other'
  const waited = (then: string): void => {
    if (began === undefined) return
    deps.log(`[wallet] a site transaction waited ${seconds(waitedMs)} s for its address, held by ${HOLDER_WORDS[heldBy]}, and ${then}`)
    began = undefined
  }
  /** A read of the node that must give a number; what it could not give is told in the log. */
  const asked = async (what: NonNullable<typeof failed>, fn: string, args: readonly unknown[], valid: (value: number) => boolean): Promise<number> => {
    let value: unknown
    try {
      value = await net(fn, args)
    } catch (error) {
      failed = what
      throw error
    }
    if (typeof value === 'number' && Number.isSafeInteger(value) && valid(value)) return value
    failed = what
    return unavailable()
  }
  try {
    const chainId = await asked('the chain', 'chainId', [], (value) => value > 0)
    const claim = await deps.nonces.claim({
      chainId,
      origin: rootOf(session.parties),
      address: session.text,
      ...(named === undefined ? {} : { given: named }),
      ...(job.sendsLater === true ? { sendsLater: true as const } : {}),
      latest: async () => await asked('the count of the address', 'getTransactionCount', [session.text, 'latest'], (value) => value >= 0),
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
      args: named === undefined ? [{ ...transaction, nonce: claim.nonce }] : job.args,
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
