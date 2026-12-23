// The messages between the package's own page and its host, over a `BroadcastChannel` of the package's origin: the browser draws the page in the host's session (`PackageInfo.guiHost`), so both are of
// one origin and one partition, and no other document is on the channel. The page asks with an id and the host answers that id; the host also tells every change under `PUSHED`. The host keeps every
// value and checks every ask again. A key travels once, in `add`, and no answer or push carries one, an address or a token.

import type { Billing, EffortLevel } from '../../standards/llm/model-types.js'
import type { TiedChoice } from './carry-wire.js'
import type { ConnectionKind } from './engine/connection-kinds.js'

export type { Billing, ConnectionKind, EffortLevel }

export const MODELS_CHANNEL = 'orivon.models.gui'
/** The `id` of a message the host sends by itself: the state as it is now. */
export const PUSHED = ''

/** What the person reads, on the page and in the browser, while a removed connection's key is still here. */
export const keysLeftWords = (count: number): string => count === 1
  ? 'The key of a removed connection could not be deleted from this computer. Orivon tries again at the next start.'
  : `The keys of ${String(count)} removed connections could not be deleted from this computer. Orivon tries again at the next start.`

export type ConnectionState = 'connected' | 'needs-sign-in' | 'usage-limit' | 'failing'

/** A model a connection offers, with the efforts it takes (none for one that takes no choice of effort). */
export interface ModelOffer {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly effortLevels: readonly EffortLevel[]
}

export interface ModelChoice {
  /** The models the person may choose from. */
  readonly models: readonly ModelOffer[]
  /** The id a call that names no model runs while none is chosen, or the one chosen is gone. */
  readonly defaultModel: string
  /** The id chosen, or null for the default. It is kept even when the list no longer holds it, so the page can say so. */
  readonly model: string | null
  readonly effort: EffortLevel | null
  /** False only when a model is chosen and the connection no longer lists it. */
  readonly modelListed: boolean
  /** False only when an effort is chosen and the model that runs does not take it. */
  readonly effortListed: boolean
}

/** One connection, in the order it is asked. */
export interface ConnectionRow {
  readonly id: string
  readonly kind: ConnectionKind
  readonly kindLabel: string
  readonly name: string
  readonly billing: Billing
  /** A server of this computer or a home network. */
  readonly local: boolean
  /** A connection that is off is skipped by every call. */
  readonly on: boolean
  readonly choice: ModelChoice
  readonly state: ConnectionState
  /** The failure kind behind a state that is not `connected`, or an empty string. */
  readonly reason: string
  /** The fixed words of that kind, or an empty string. */
  readonly words: string
  /** When the failures behind the state began, in milliseconds since the epoch. */
  readonly since?: number
  /** For a spent plan: when the next call is let through. */
  readonly retryAt?: number
  /** Calls that began today (this computer's day) and the tokens they used. */
  readonly calls: number
  readonly inputTokens: number
  readonly outputTokens: number
}

/** A kind the connect sheets offer: a hosted service reached at its own address with a key, or a server of this computer or a home network. */
export interface KindChoice {
  readonly kind: ConnectionKind
  readonly label: string
  readonly flow: 'key' | 'local'
  readonly address?: string
  readonly key: 'required' | 'optional'
}

/** How the sign-in started last stands. `waiting`: its page is for the person to sign in on. */
export type SignInState =
  | { readonly status: 'none' }
  | { readonly status: 'waiting', readonly url: string }
  | { readonly status: 'done' }
  | { readonly status: 'failed', readonly words: string }

/** What the move of the connections an earlier version kept leaves to say, by the names the person gave. */
export interface MoveNotes {
  /** Those left off, since they bill for each call and the Claude plan was asked before them. */
  readonly off: readonly string[]
  /** The integrations that asked one connection alone, and now ask every one of the package. */
  readonly tied: readonly TiedChoice[]
}

export interface ModelsState {
  readonly rows: readonly ConnectionRow[]
  readonly moved: MoveNotes
  readonly kinds: readonly KindChoice[]
  /** Whether a plan can be signed in to here. */
  readonly canSignIn: boolean
  /** The sentences and the button of the plan's sign-in. */
  readonly signInWords?: Readonly<Record<string, string>>
  /** Whether another connection fits. */
  readonly full: boolean
  /** The paid switch: whether a call a plan could not answer may go to a connection paid per request. */
  readonly paid: boolean
  /** Whether a key outlives this run. */
  readonly keysPersist: boolean
  /** Removed connections whose key or sign-in could not be deleted from this computer yet. */
  readonly keysLeft: number
  readonly signIn: SignInState
}

export type ModelsAsk =
  | { readonly id: string, readonly type: 'state' }
  | { readonly id: string, readonly type: 'add', readonly kind: ConnectionKind, readonly name: string, readonly baseUrl?: string, readonly key?: string, readonly modelIds?: readonly string[] }
  /** Changes what the person keeps of a connection: its name, or whether it is on. A field left out stays. */
  | { readonly id: string, readonly type: 'change', readonly connection: string, readonly name?: string, readonly on?: boolean }
  | { readonly id: string, readonly type: 'remove', readonly connection: string }
  /** Moves a connection one place in the order. */
  | { readonly id: string, readonly type: 'order', readonly connection: string, readonly direction: 'up' | 'down' }
  /** A field left out stays, `null` returns it to the default. */
  | { readonly id: string, readonly type: 'choose', readonly connection: string, readonly model?: string | null, readonly effort?: EffortLevel | null }
  /** Asks the service for its models again. */
  | { readonly id: string, readonly type: 'check', readonly connection: string }
  /** Lets calls through a connection whose plan was spent before the next probe is due. */
  | { readonly id: string, readonly type: 'resume', readonly connection: string }
  | { readonly id: string, readonly type: 'paid', readonly on: boolean }
  /** The person has read what the move left to say. */
  | { readonly id: string, readonly type: 'movedSeen' }
  /**
   * Starts the ChatGPT plan's sign-in: the answer's `state.signIn` holds the address to open, which the page offers as a link for the person to press. With `connection`, signs that one in again.
   * How it ends arrives in a pushed state.
   */
  | { readonly id: string, readonly type: 'signIn', readonly connection?: string }
  | { readonly id: string, readonly type: 'cancelSignIn' }

/** `words` are the host's own sentence for the person, never a service's text. */
export type ModelsAnswer =
  | { readonly id: string, readonly ok: true, readonly state: ModelsState }
  | { readonly id: string, readonly ok: false, readonly reason: string, readonly words: string }
