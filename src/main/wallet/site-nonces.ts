// What a site's own Ethereum transaction asks of the payments before it signs: a nonce no payment of the same address holds. The payments side provides the
// door (`provideSiteNonces`), this side owns its shape, so the wallet never imports the payments and the nonce ledger never leaves them: the wallet is
// handed a number, and the signer is handed that number in the transaction it is asked to sign.

import { isOrivonErrorLike } from '../../broker/errors.js'
import { isProviderCrash, isUnreadableAnswer } from '../standards/standard-router.js'

/**
 * What holds an address a site transaction waits for: the transaction of a site that is not told over, a series that signed its transactions and has not sent them all, a payment or a
 * turn ahead of it, or a request of a site that only the person ends (its sheet is open or its Account is signing), which is waited for with no clock.
 */
export type AddressHolder = 'site' | 'series' | 'other' | 'request'

/**
 * The ledger's line for `address` in the line a Crypto's `place` names (`eip155:<chain>`): the same line a payment of that address on that chain is held in (`keyOfLeg`), so a
 * site's transaction, a series and a payment are never given one place. The address is compared without its case, which for an address that has one only makes more callers wait.
 */
export const lineOf = (key: string, address: string): string => `${key.replace(/^eip155:/, '')}:${address.toLowerCase()}`

/** How the chain is asked about a transaction after its call is over, which the Crypto that placed it answers for the site of that call. Either rejects when it cannot tell. */
export interface Follow {
  /** The next free place of the address: a place below it is taken by a block. */
  readonly count: (signal: AbortSignal) => Promise<number>
  /** What became of the signed bytes `raw`, whose transaction is `id`. */
  readonly look: (id: string, raw: Uint8Array, signal: AbortSignal) => Promise<'none' | 'known' | 'mined' | 'failed' | 'replaced'>
}

/** One site transaction's place in the queue of an address. */
export interface SiteNonceRequest {
  /** The line of the address, as the payments' ledger spells it (`lineOf`). */
  readonly line: string
  /** Left out, nothing is asked of the chain and the address stays held until its hold lapses. */
  readonly follow?: Follow
  /** The site the transaction is for, on whose behalf the door asks the node later whether a block shows it, when the call that made it is long over. */
  readonly origin: string
  /** The address, spelled as the Crypto spells it. */
  readonly address: string
  /** The next free place of the address by the chain's count at the latest block, read once the address is free of every payment in flight. */
  readonly latest: () => Promise<number>
  /**
   * The nonce the page named. It does not wait for the site's own earlier transactions, because a page that names its nonce speeds up or cancels an earlier transaction, or sends the
   * one after it, and waiting for the earlier one to go through would make that impossible. It waits for a payment of the address that is going on or that holds a nonce, which the page
   * may name because the node does not show it yet, and for a series that signs now and sends later (`sendsLater`) until its sends are told: nothing replaces a series. It is held like any other when it is the next free nonce or follows nonces that are all held, and it never lowers what the address has taken.
   */
  readonly given?: number
  /**
   * The caller signs the bytes now and sends them later, one after another (a series, or a plan of storage): it tells how each send ended through `SiteNonces.sent`, and `not-sent` for each
   * it never sends. Until then a signed transaction the node does not know keeps its nonce held, though no send was told, because it has not been sent yet.
   */
  readonly sendsLater?: true
  readonly signal: AbortSignal
  /**
   * Whether the tab the transaction's sheet waits in is not the one in front of its window, asked each time a payment is told what holds the address, since the person moves
   * between tabs. Left out for a transaction with no tab, or when the browser cannot tell: the sheet is then taken to be where the person sees it.
   */
  readonly inBackground?: () => boolean
  /**
   * Told `true` when the request starts to wait for the address, with what holds it when that is known, and `false` when it stops. It is told `request` while the wait is for a
   * request of a site that only the person ends: no time limit of the caller runs then, and it counts again from the next `true` that names another holder.
   */
  readonly waiting: (waiting: boolean, heldBy?: AddressHolder) => void
}

/**
 * What a claim of a series ends with, at once and with no wait, when a request of a site on the address is still waiting for the person's answer or being signed by their Account:
 * nothing but the person ends it, so waiting for it proves nothing, and a series that waited would hold the address from the person's own payments. A site's single transaction
 * waits for it instead. It names no site, since the page that asks must not learn which other page asked first. `elsewhere` is whether that request's sheet waits in a tab that is not
 * in front, and `signing` whether the person confirmed it and the Account is at work.
 */
export class AddressAwaitsAnswer extends Error {
  override readonly name = 'AddressAwaitsAnswer'
  constructor (readonly elsewhere: boolean, readonly signing: boolean = false) { super('a request of a site on this address is waiting for the person\'s answer') }
}

export interface SiteNonceClaim {
  readonly nonce: number
  /** How many nonces above the node's count this one is: earlier transactions of the address are taken and not in a block yet, and this one goes after them. 0 when none. */
  readonly ahead: number
  /** Whether the nonce the page named is one an earlier transaction of the address, not in a block yet, already uses: this transaction replaces it. */
  readonly replaces: boolean
  /**
   * The signature was made, and `raw` is the signed transaction when the answer was one. The address stays held until the send is told (`SiteNonces.sent`), a block shows the
   * transaction, or the node does not know it a grace after the signature (a send that never came). `id` is the transaction's name as the Crypto gave it, without which the
   * bytes cannot be looked up and the address stays held until a block has the place.
   */
  readonly signed: (raw?: Uint8Array, id?: string) => void
  /** The person confirmed the sheet and the Account is at work: the address is no longer held by an answer the person owes, which a payment that meets it is told. */
  readonly confirmed: () => void
  /** Nothing was signed, or the bytes will not be sent: the address is let go and nothing stays taken. */
  readonly unsigned: () => void
}

/** What became of the bytes a site's transaction was signed into: `not-sent` only when the network certainly did not take them. */
export type SendOutcome = 'sent' | 'not-sent' | 'unknown'

/**
 * Codes of a send that the network certainly did not take. A timeout or a closed call may have been taken, and so may a send that ended `denied` or `revoked`: the grant
 * is withdrawn while the call runs (a Disconnect), after the router handed the bytes on, and `needs` has already checked it before anything was signed.
 */
const NOT_TAKEN: ReadonlySet<string> = new Set(['invalid', 'unavailable', 'limit'])

/** How the send that failed with `error` ended: an answer the router could not read and a provider that crashed wear a code of a refusal, but the bytes may be in a pool, so only a refusal a provider chose to raise says they are not. */
export const sendOutcomeOf = (error: unknown): SendOutcome =>
  isOrivonErrorLike(error) && NOT_TAKEN.has(error.code) && !isUnreadableAnswer(error) && !isProviderCrash(error) ? 'not-sent' : 'unknown'

export interface SiteNonces {
  /**
   * Waits until nothing holds the address (a nonce the page names: until no payment does), then holds it for the sheet and names the nonce to sign at. Throws when `signal` aborts or
   * the wait runs out. A request nobody has answered, or whose Account is signing, is waited for with no clock but `signal`, the queue the person works through; a claim of a
   * series (`sendsLater`) throws `AddressAwaitsAnswer` at once instead.
   */
  claim: (request: SiteNonceRequest) => Promise<SiteNonceClaim>
  /**
   * Tells how the send of a signed transaction ended: the place stays taken only for bytes the network took, and the address is let go; for bytes that may be in a pool it stays held until a
   * block shows them or the node does not know them. `address` narrows the search when the caller knows it; the bytes alone name the transaction.
   */
  sent: (address: string | undefined, raw: Uint8Array, outcome: SendOutcome) => void
}

/** Until the payments exist, nothing is held and nothing is taken: the node's own count. */
const UNLEDGERED: SiteNonces = {
  claim: async (request) => ({ nonce: request.given ?? await request.latest(), ahead: 0, replaces: false, signed: () => {}, confirmed: () => {}, unsigned: () => {} }),
  sent: () => {}
}

let provided: SiteNonces | undefined

/** Told once the payments exist; a second provision replaces the first. */
export function provideSiteNonces (nonces: SiteNonces | undefined): void {
  provided = nonces
}

/** The door the wallet's providers read at each call, because the payments start after the wallet does. */
export const siteNonces: SiteNonces = {
  claim: async (request) => await (provided ?? UNLEDGERED).claim(request),
  sent: (address, raw, outcome) => { (provided ?? UNLEDGERED).sent(address, raw, outcome) }
}
