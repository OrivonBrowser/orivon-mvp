// What a site's own Ethereum transaction asks of the payments before it signs: a nonce no payment of the same address holds. The payments side provides the
// door (`provideSiteNonces`), this side owns its shape, so the wallet never imports the payments and the nonce ledger never leaves them: the wallet is
// handed a number, and the signer is handed that number in the transaction it is asked to sign.

/** One site transaction's place in the queue of an address. */
export interface SiteNonceRequest {
  readonly chainId: number
  /** The address, spelled as the Crypto spells it. */
  readonly address: string
  /** The node's count of the address at the latest block, read once the address is free of every payment in flight. */
  readonly latest: () => Promise<number>
  /** The nonce the page named: it waits for the payments of its address like any other, and none is taken for it. */
  readonly given?: number
  /** How long the address stays held for the sheet, in milliseconds. */
  readonly holdMs: number
  readonly signal: AbortSignal
  /** Told `true` when the request starts to wait for a payment of its address, and `false` when it stops. */
  readonly waiting: (waiting: boolean) => void
}

export interface SiteNonceClaim {
  readonly nonce: number
  /** Whether an earlier nonce of the address is taken and not in a block yet, so the transaction goes after it. */
  readonly behind: boolean
  /** The signature was made: the nonce stays taken, and the address stays held for a moment, until the send is told (`SiteNonces.sent`). */
  readonly signed: () => void
  /** Nothing was signed: the nonce goes back, and the address is let go. */
  readonly unsigned: () => void
}

/** What became of the bytes a site's transaction was signed into: `not-sent` only when the network certainly did not take them. */
export type SendOutcome = 'sent' | 'not-sent' | 'unknown'

export interface SiteNonces {
  /** Waits until no payment holds the address, then takes the next nonce. Throws when the wait runs out or `signal` aborts. */
  claim: (request: SiteNonceRequest) => Promise<SiteNonceClaim>
  /** Tells how the send of a signed transaction ended: the address is let go, and a transaction the network certainly did not take gives its nonce back. */
  sent: (address: string, raw: Uint8Array, outcome: SendOutcome) => void
}

/** Until the payments exist, nothing is held and nothing is taken: the node's own count. */
const UNLEDGERED: SiteNonces = {
  claim: async (request) => ({ nonce: request.given ?? await request.latest(), behind: false, signed: () => {}, unsigned: () => {} }),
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
