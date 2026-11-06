// What a site's own Ethereum transaction asks of the payments before it signs: a nonce no payment of the same address holds. The payments side provides the
// door (`provideSiteNonces`), this side owns its shape, so the wallet never imports the payments and the nonce ledger never leaves them: the wallet is
// handed a number, and the signer is handed that number in the transaction it is asked to sign.

/** What holds an address a site transaction waits for: the transaction of a site that is not told over, or a payment or a turn ahead of it. */
export type AddressHolder = 'site' | 'other'

/** One site transaction's place in the queue of an address. */
export interface SiteNonceRequest {
  readonly chainId: number
  /** The address, spelled as the Crypto spells it. */
  readonly address: string
  /** The node's count of the address at the latest block, read once the address is free of every payment in flight. */
  readonly latest: () => Promise<number>
  /** The nonce the page named: it waits for the address like any other, and is held like any other, but it never lowers or lifts what the address has taken. */
  readonly given?: number
  /** How long the address stays held for the sheet, in milliseconds, asked once the turn is taken: the wait for it has used up some of the call's time. */
  readonly holdMs: () => number
  readonly signal: AbortSignal
  /** Told `true` when the request starts to wait for the address, with what holds it when that is known, and `false` when it stops. */
  readonly waiting: (waiting: boolean, heldBy?: AddressHolder) => void
}

export interface SiteNonceClaim {
  readonly nonce: number
  /** How many nonces above the node's count this one is: earlier transactions of the address are taken and not in a block yet, and this one goes after them. 0 when none. */
  readonly ahead: number
  /** Whether the nonce the page named is one an earlier transaction of the address, not in a block yet, already uses: this transaction replaces it. */
  readonly replaces: boolean
  /** The signature was made: the address stays held until the send is told (`SiteNonces.sent`), and for a bounded time when it never is. */
  readonly signed: () => void
  /** Nothing was signed, or the bytes will not be sent: the address is let go and nothing stays taken. */
  readonly unsigned: () => void
}

/** What became of the bytes a site's transaction was signed into: `not-sent` only when the network certainly did not take them. */
export type SendOutcome = 'sent' | 'not-sent' | 'unknown'

export interface SiteNonces {
  /** Waits until nothing holds the address, then holds it for the sheet and names the nonce to sign at. Throws when `signal` aborts or the wait runs out. */
  claim: (request: SiteNonceRequest) => Promise<SiteNonceClaim>
  /** Tells how the send of a signed transaction ended: the nonce stays taken only for bytes the network took, and the address is let go; for bytes that may be in a pool it stays held for a bounded time. */
  sent: (address: string, raw: Uint8Array, outcome: SendOutcome) => void
}

/** Until the payments exist, nothing is held and nothing is taken: the node's own count. */
const UNLEDGERED: SiteNonces = {
  claim: async (request) => ({ nonce: request.given ?? await request.latest(), ahead: 0, replaces: false, signed: () => {}, unsigned: () => {} }),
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
