// What a Crypto declaration says beyond its codes: the names pages find its coin under, drawn by the browser from this data alone, what can be held and paid with it, and the node
// functions the browser itself sends a signed transaction of it through.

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
  /**
   * Where a signed transaction of this coin goes. The browser itself sends the bytes the person signed there, for its own payments and through the person's nodes. It gives the Crypto
   * nothing: a Crypto may use no code that can send. A payment no entry is for cannot be sent. At most 8.
   */
  readonly sends?: readonly SignedSend[]
}

/** A function of a node's code that takes one signed transaction, and nothing beside it. */
export interface SignedSend {
  /** The coin, one of the declaration's `codes`. */
  readonly code: StandardCode
  /** The code of the nodes, one of Orivon's own. */
  readonly node: StandardCode
  /** The function, of the `broadcast` group of that code. */
  readonly fn: string
  /** How the function takes the transaction: its bytes, or lower-case hex text, with `0x` in front of it or without. */
  readonly takes: 'bytes' | 'hex' | '0x-hex'
  /** The assets of the coin, as `assets` names them, whose payments go this way. Left out by one entry of a coin at most, which is for every payment no other entry names. */
  readonly assets?: readonly string[]
}

/** One name a Crypto's coin is found under in a page. The browser draws it from this data; no code of the Crypto runs in the page. */
export interface PageDoor {
  /** A member of the page's window, or a member of an object of its own (`Object.member`). A name the page's window already has is not taken. */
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
  /** Tells pages it is there: an event with `{ info, provider }`, sent at load and whenever the page sends `asks`; or an entry added to a list. */
  readonly announce?: { readonly event: string, readonly asks: string, readonly rdns: string } | { readonly list: string }
  /**
   * Requests that ask the person something. With no Account or no Crypto able to answer, these show the notice and end with `declined`. Every other request is still the
   * Crypto's to answer with no Account there, and ends with `absent` where no Crypto answers the door. At most 32.
   */
  readonly asks: readonly string[]
  /** The door's requests need no Account of the coin: with none, the Crypto answers those of `asks` as well, and the notice is only for a window where no Crypto answers. */
  readonly accountless?: true
  /**
   * The codes beside the declaration's own that a request may call, or ask the person for, as the page. They give the Crypto nothing: each call runs under what the page's own site was
   * granted, and only a code a page may be granted can be named. At most 8.
   */
  readonly codes?: readonly StandardCode[]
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
