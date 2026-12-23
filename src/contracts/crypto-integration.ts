// What a Crypto declaration says beyond its codes: the names pages find its coin under, drawn by the browser from this data alone, and what can be held and paid with it.

import type { IntegrationBase } from './integrations.js'
import type { StandardCode } from './standards.js'

/** The one implementation of each crypto code it lists (`BTC_0_1`). */
export interface CryptoIntegration extends IntegrationBase {
  readonly type: 'crypto'
  readonly codes: readonly StandardCode[]
  /** The names pages find this coin under. Answered while this is the active Crypto of a code it lists. At most 4. */
  readonly page?: readonly PageDoor[]
  /** What can be held and paid with this coin. At most 64. */
  readonly assets?: readonly CoinAsset[]
}

/** One name a Crypto's coin is found under in a page. The browser draws it from this data; no code of the Crypto runs in the page. */
export interface PageDoor {
  /**
   * A member of the page's window that pages already know the coin by, which Orivon's file of the coin lists, or for any coin a member of an object of providers (`CoinProviders.Coin`). Another
   * name is refused at install. A name the page's window already has is not taken.
   */
  readonly name: string
  /** What pages list it as: `Orivon`. Its picture is the declaration's icon. */
  readonly title: string
  /** Functions, by dotted name; each returns a promise. `object.encrypt` makes the object `object`. At most 32. */
  readonly methods: readonly string[]
  /** Functions that answer the same plain value at once (`isConnected`: true). At most 16. */
  readonly constants?: Readonly<Record<string, string | number | boolean>>
  /** Events a page may listen for; gives the object `on`, `off`, `addListener`, `removeListener`, `removeAllListeners`. At most 16. */
  readonly events?: readonly string[]
  /** How a failure reaches the page: an error with `code` and `data`, or a JSON-RPC response. */
  readonly failure: 'throws' | 'json-rpc'
  /**
   * Tells pages it is there: an event with `{ info, provider }`, sent at load and whenever the page sends `asks` (`space:announceProvider` and `space:requestProvider`); or an entry added to a list of
   * the page's window that Orivon's file of the coin names.
   */
  readonly announce?: { readonly event: string, readonly asks: string, readonly rdns: string } | { readonly list: string }
  /**
   * Requests that ask the person something. With no Account or no Crypto able to answer, these show the notice and end with `declined`. Every other request is still the
   * Crypto's to answer with no Account there, and ends with `absent` where no Crypto answers the door. At most 32.
   */
  readonly asks: readonly string[]
  /** The door's requests need no Account of the coin: with none, the Crypto answers those of `asks` as well, and the notice is only for a window where no Crypto answers. */
  readonly accountless?: true
  readonly declined: PageDoorError
  readonly absent: PageDoorError
}

/** The error a page is given when a request cannot be answered. */
export interface PageDoorError {
  readonly code: string | number
  readonly message: string
}

/** A coin or token that can be held and paid with. */
export interface CoinAsset {
  readonly code: StandardCode
  /** The coin or token's symbol; on a test network the symbol, `@` and the network's name. */
  readonly asset: string
  readonly title: string
  readonly decimals: number
  readonly test?: true
  /** What a name is asked for to be paid in it. */
  readonly coinType?: number
}
