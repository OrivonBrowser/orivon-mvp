// What the connections need of the engine that speaks to a model service: the kinds it speaks, the check of a key and of a request, the list of a service's models and the answer to a call. The
// connections hold the person's order, keys and choices; the engine holds everything about the wire. Types only.
import type { FailureKind } from '../../standards/llm/failure-words.js'
import type { EffortLevel, ModelEntry, ModelFinal, ModelItem, ModelRequest, ModelUsage } from '../../standards/llm/model-types.js'
import type { KindSpec as SpokenKind } from './engine/connection-kinds.js'
import type { ListOutcome } from './engine/model-lists.js'
import type { ConnectionKind } from './gui-wire.js'

/** `key` `by-address` billing is none for a server of this computer or a home network and per request for any other. */
export type KindSpec = Pick<SpokenKind, 'label' | 'address' | 'key' | 'billing'>
export type { FailureKind, ListOutcome }
export type EngineModel = ModelEntry
export type EngineRequest = ModelRequest
export type EngineUsage = ModelUsage
export type EngineItem = ModelItem
export type EngineFinal = ModelFinal

/** A call that could not be answered, thrown by `answer`. */
export interface EngineFailure extends Error {
  readonly kind: FailureKind
  readonly usage: EngineUsage
  /** Whether any request left for the service. */
  readonly sent: boolean
}

export interface EngineCall {
  readonly connection: { readonly id: string, readonly kind: ConnectionKind, readonly name: string, readonly baseUrl: string, readonly models: readonly EngineModel[] }
  /** The model that runs: one of `connection.models`. */
  readonly model: EngineModel
  readonly apiKey: string
  readonly request: EngineRequest
  readonly effort?: EffortLevel
  /** Who asked, as a name that is the same for one asker: the engine gives the service a key made from it and the conversation id, never the id as written, and keeps signed thinking only under it. */
  readonly caller?: string
  /** The `fetch` that reaches the connection. The engine holds it to the connection's origin and follows no redirect. */
  readonly fetch: (url: string, init?: RequestInit) => Promise<Response>
  /** Fires when the answer is no longer wanted: the engine ends the request. */
  readonly signal: AbortSignal
}

export interface ModelEngine {
  readonly kinds: Readonly<Record<ConnectionKind, KindSpec>>
  /** The fixed words the person is told for each kind of failure. */
  readonly failureWords: Readonly<Record<FailureKind, string>>
  /** Why a key cannot be used with a kind, or undefined when it can. */
  keyProblem: (kind: ConnectionKind, key: string) => string | undefined
  /** Why a request is wrong whatever answers it, or undefined. */
  requestProblem: (request: EngineRequest) => string | undefined
  /** Why `model` cannot take the request (it holds an image or tools), or undefined. */
  capabilityProblem: (request: EngineRequest, model: EngineModel) => string | undefined
  /** The service's models, asked at `baseUrl` with `fetch`; only those of `only` when given. */
  list: (request: { readonly kind: ConnectionKind, readonly baseUrl: string, readonly key: string | undefined, readonly fetch: EngineCall['fetch'], readonly only?: readonly string[] }) => Promise<ListOutcome>
  /** The efforts each of the kind's models takes, by model id. */
  effortLevels: (kind: ConnectionKind) => Promise<ReadonlyMap<string, readonly EffortLevel[]>>
  /** The maker's public id and name of a model, when the engine knows it (`LLM_0_1` `known`). */
  knownOf: (kind: ConnectionKind, modelId: string) => Promise<{ readonly id: string, readonly name: string } | undefined>
  /** The answer to one call, item by item. Throws an `EngineFailure`; a signal that fired ends it as `cancelled`. */
  answer: (call: EngineCall) => AsyncGenerator<EngineItem, EngineFinal>
  /** The thinking kept for a connection, in counts. */
  thinkingHeld: (connectionId: string) => { readonly conversations: number, readonly turns: number, readonly bytes: number }
  /** Drops everything kept for a connection that was removed. */
  forget: (connectionId: string) => void
}
