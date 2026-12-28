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
  /**
   * A member of the page's window that pages already know the coin by, which Orivon's file of the coin lists, or for any coin a member of an object of providers (`CoinProviders.Coin`). Another
   * name is refused at install. A name the page's window already has is not taken.
   */
  readonly name: string
  /** What pages list it as: the declaration's name, or the words it begins with. Its picture is the declaration's icon. */
  readonly title: string
  /** Functions, by dotted name; each returns a promise. `object.encrypt` makes the object `object`. At most 16. */
  readonly methods: readonly string[]
  /** Functions that answer the same plain value at once (`isConnected`: true). At most 16. */
  readonly constants?: Readonly<Record<string, string | number | boolean>>
  /**
   * Events a page may listen for; gives the object an event emitter's members: `on`, `once`, `addListener`, `prependListener`, `prependOnceListener`, `off`, `removeListener`,
   * `removeAllListeners`, `emit`, `listeners`, `rawListeners`, `listenerCount`, `eventNames`, `setMaxListeners`, `getMaxListeners`. At most 16.
   */
  readonly events?: readonly string[]
  /**
   * Members a page reads at once, null until first known. Nothing is read for a page that never touches the object: each is read on the first read of one of them, the first
   * listener or the first call. They follow the door's events only once the page has read one or listens. The door's `methods` must list `request`. At most 8.
   */
  readonly values?: Readonly<Record<string, PageDoorValue>>
  /** Says whether the door reaches its chain, by a function and by two events of `events`. */
  readonly connection?: PageDoorConnection
  /** The older ways to ask a JSON-RPC provider, each over `request({ method, params })`; the door's `methods` must list `request`. */
  readonly older?: PageDoorOlder
  /** The window hears an event `<name>#initialized` once the name is in place. */
  readonly initialized?: true
  /** How a failure reaches the page: an error with `code` and `data`, or a JSON-RPC response. */
  readonly failure: 'throws' | 'json-rpc'
  /**
   * Tells pages it is there: an event with `{ info, provider }`, sent at load and whenever the page sends `asks` (`space:announceProvider` and `space:requestProvider`); or an entry added to a list of
   * the page's window that Orivon's file of the coin names.
   */
  readonly announce?: { readonly event: string, readonly asks: string, readonly rdns: string } | { readonly list: string }
  /**
   * Requests that ask the person something. With no Account or no Crypto able to answer, these show the notice and end with `declined`. While the page's site holds nothing of the
   * declaration's coins, what the Crypto answers one of them reaches the page only once the person allowed something, or paid: before that the page reads `declined`, or
   * `quiet.malformed` when nobody was asked. Every other request is the Crypto's to answer for a site that holds something, and the browser's for one that does not (`quiet`). At most 32.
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
  /**
   * What the browser itself answers a page whose site holds nothing of the declaration's coins. The Crypto is not asked, so it learns nothing of such a page and can tell it nothing, and the page
   * reads the same in a window where no Crypto answers the door. At most 16,384 characters written as JSON.
   */
  readonly quiet?: PageDoorQuiet
}

/** One member a page reads at once. Its requests are named as a page names them in `request({ method })`. */
export interface PageDoorValue {
  /** The request that reads it, with no parameters. It may not be one of `asks`. */
  readonly read: string
  /** Other requests whose answer is it too. At most 8. */
  readonly also?: readonly string[]
  /** Requests after whose success there is nothing: null, or an empty list for `first`. At most 8. */
  readonly clears?: readonly string[]
  /** The event of `events` that carries it when it changes, which a page also hears when an answer changes it. */
  readonly event?: string
  /** The requests and the event carry a list, and the page reads its first entry, or null. */
  readonly first?: true
}

export interface PageDoorConnection {
  /** The function that answers whether the chain is reached: true until `down` was said, and true again after `up`. */
  readonly says: string
  /** The name of `values` whose first being known says `up`, with `{ [value]: ... }`. */
  readonly value: string
  readonly up: string
  readonly down: string
}

export interface PageDoorOlder {
  /** `enable()` resolves with what this request answers. */
  readonly enable?: string
  /** `send(method, params)`, `send(payload, callback)`, `send(payload)` and `sendAsync(payload or list, callback)`, as JSON-RPC responses. */
  readonly send?: true
  /** What `send(payload)` answers at once, by the payload's method. Any other method throws. At most 8. */
  readonly now?: Readonly<Record<string, PageDoorNow>>
  /** Functions, by dotted name, that resolve with the same plain value. At most 8. */
  readonly resolves?: Readonly<Record<string, string | number | boolean>>
}

/** A name of `values` as it is, or as the list holding it (empty for null); or a fixed value, with `sends` also making the request. */
export type PageDoorNow = { readonly value: string } | { readonly list: string } | { readonly answer: string | number | boolean, readonly sends?: true }

export interface PageDoorQuiet {
  /** The answers to requests that ask the person nothing, by the name of the request. At most 64. */
  readonly answers?: Readonly<Record<string, QuietAnswer>>
  /** The end of a request neither `answers` nor `asks` names; left out, `absent`. */
  readonly unknown?: PageDoorError
  /** The end of a request of `asks` the Crypto refused before the person was asked anything; left out, `declined`. */
  readonly malformed?: PageDoorError
  /** What a listener hears once the site lost what it held, and what the page then counts as told, in the words the Crypto uses for it (the `state` of an answer). */
  readonly left?: { readonly events: readonly { readonly name: string, readonly value: unknown }[], readonly told: Readonly<Record<string, unknown>> }
}

/**
 * A value (plain JSON data of at most 4,096 characters; none, for a function that resolves with nothing), an error, or the number a chain says. With `named`, the page names a number of its own, written the same way, in that member of the
 * request's first parameter, and reads `value` when it is the one the chain says and `error` when it is not. `told` is what the page counts as told, to measure a later event against: for a chain read,
 * the name the number goes under. `disconnects` also takes back what the site may still hold of the door's `codes`.
 */
export type QuietAnswer =
  | { readonly value?: unknown, readonly told?: Readonly<Record<string, unknown>>, readonly disconnects?: true }
  | { readonly error: PageDoorError }
  | { readonly read: QuietRead, readonly told?: string }
  | { readonly read: QuietRead, readonly named: string, readonly value: unknown, readonly error: PageDoorError }

/** A read of a chain that takes nothing and answers a whole number, made by the browser through the person's nodes, for no site. */
export interface QuietRead {
  /** One of Orivon's own codes of a chain's nodes. */
  readonly code: StandardCode
  /** The function, of the `read` group of that code. */
  readonly fn: string
  /** How the page reads the number. */
  readonly as: 'number' | 'decimal' | '0x-hex'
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
