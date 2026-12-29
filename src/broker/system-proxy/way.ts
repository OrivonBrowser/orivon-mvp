// What the browser tells the broker of the system's proxy, for the connections an integration opens (./integration-ways.ts), and what the broker asks for on the way there. Types only.

import type { LookupAddress } from '../../contracts/index.js'
import type { ProxyEntry } from '../route/proxy-upstream.js'
import type { RouteProvider } from '../route/provider.js'

/** Which way the system sends one connection. */
export type SystemWay =
  /** Outside any proxy: the system's first answer is DIRECT. */
  | { readonly kind: 'direct' }
  /** Through the first of `proxies` that can be reached. `isolate`: the proxy keeps connections apart by their sign-in, so each integration signs in with a name of its own. */
  | { readonly kind: 'proxies', readonly proxies: readonly ProxyEntry[], readonly isolate?: true }
  /** Not at all: the system gave no answer that can be followed, or the host is one that is never put to it. */
  | { readonly kind: 'refused' }

/** The longest realm the browser is asked about: far past any a proxy names. */
export const MAX_SIGN_IN_REALM = 1_024

/** What a proxy that asks for a sign-in named: the proxy, the kind it asks for and the realm. */
export interface SignInAsk {
  readonly proxy: { readonly scheme: 'http' | 'https', readonly host: string, readonly port: number }
  readonly kind: 'basic' | 'digest'
  readonly realm: string
  /** The proxy offers a kind a browser takes first, so only an answer the browser already gave in this one is wanted. */
  readonly stronger?: true
  /** The answer it just refused, by its number. */
  readonly tried?: number
}

/** The person's answer for one proxy, numbered so that a refused one is told from the one that replaced it, and `taken` once that proxy has let the browser through with it; or that there is none; or that theirs stands and the proxy refuses that one connection. */
export type SignInAnswer =
  | { readonly username: string, readonly password: string, readonly revision: number, readonly taken?: true }
  | { readonly none: 'unanswered' | 'stands' }

/** Names looked up over DNS-over-HTTPS, every connection to its servers opened by the provider it was made over. */
export interface NamesOverHttps {
  /** The addresses of `host`; none for a name that has none. Rejects when no server answered. */
  readonly lookup: (host: string) => Promise<readonly LookupAddress[]>
  /** One DNS question in the bytes of a datagram, and the answer in the same form; undefined when no server gave one. */
  readonly ask: (question: Uint8Array, ended: AbortSignal) => Promise<Uint8Array | undefined>
}

/** What is said of how the connections of one integration fare at the system's proxy. */
export type WayWord =
  /** The proxy carried one. */
  | 'through'
  /** The proxy asks for a sign-in nobody gave. */
  | 'sign-in'
  /** The proxy asks for a sign-in of a kind that cannot be given for an integration. */
  | 'sign-in-kind'

/**
 * The proxy the system sets, as the browser reads it (`CreateBrokerOptions.systemProxy`). With it an integration that is on no tunnel opens each connection the way the system sends it; without it
 * an integration is refused while a proxy applies, as every other caller is (T20).
 */
export interface SystemProxy {
  /** Whether the system may send a connection through a proxy; true, too, when it cannot be told. */
  readonly applies: () => Promise<boolean>
  /** Which way the system sends a connection to `host` (a name, or an address) and `port`, asked anew each time. Never rejects: what cannot be told is refused, and so is a name Orivon serves, which is never put to the system. `asker` is the principal the connection is for. */
  readonly wayTo: (host: string, port: number, asker?: string) => Promise<SystemWay>
  /** The person's answer for a proxy `wayTo` named that asks for a sign-in. May take as long as the person does. Never rejects. */
  readonly signIn?: (ask: SignInAsk) => Promise<SignInAnswer>
  /** Called when the person's answers changed: those kept here are asked for again. */
  readonly onSignInsChanged?: (listener: () => void) => void
  /** Called when the system's proxy came, went or moved: what was opened under the old answers ends. */
  readonly onMoved: (listener: () => void) => void
  /** Names over DNS-over-HTTPS, its servers reached through `provider`. */
  readonly namesOver: (provider: RouteProvider) => NamesOverHttps
  /** Told each time the word for `integration` (its principal) changes, and with none when what was said no longer holds. Never a host, a port, a realm or a username. */
  readonly told?: (integration: string, word: WayWord | undefined) => void
  readonly log?: (line: string) => void
}
