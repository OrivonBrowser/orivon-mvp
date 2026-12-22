// What the connections need of the engine that speaks to a model service: the kinds it speaks, the check of a key and of a request, the list of a service's models and the answer to a call. The
// connections hold the person's order, keys and choices; the engine holds everything about the wire. Types only.
import type { Billing, ConnectionKind, EffortLevel } from './gui-wire.js'

export interface KindSpec {
  readonly label: string
  /** The address of a service that is only reached at one, up to its API path; undefined when the person gives it. */
  readonly address?: string
  /** `required` for a hosted service, `unless-local` for a server that may be a hosted one, `optional` for a server of the person's, `sign-in` for a plan. */
  readonly key: 'required' | 'unless-local' | 'optional' | 'sign-in'
  /** `by-address` is none for a server of this computer or a home network and per request for any other. */
  readonly billing: Billing | 'by-address'
  /** Whether the kind is spoken through a route that takes a choice of effort and gives a model its signed thinking back. */
  readonly efforts: boolean
}

/** One model a service lists. */
export interface EngineModel {
  readonly id: string
  readonly name: string
  readonly contextTokens: number
  readonly outputTokens: number
  readonly tools: boolean
  readonly images: boolean
}

export type FailureKind = 'auth' | 'usage-limit' | 'rate-limit' | 'too-large' | 'model-unavailable' | 'timeout' | 'connection' | 'rejected' | 'local-address'

export type ListOutcome = { readonly ok: true, readonly models: readonly EngineModel[] } | { readonly ok: false, readonly failure: FailureKind }

export interface EnginePart {
  readonly type: 'text' | 'image' | 'toolCall'
  readonly text?: string
  readonly mediaType?: string
  readonly data?: Uint8Array
  readonly id?: string
  readonly name?: string
  readonly arguments?: string
}

export interface EngineRequest {
  readonly model?: string
  readonly instructions?: string
  readonly input: ReadonlyArray<{ readonly role: 'user' | 'assistant' | 'tool', readonly parts: readonly EnginePart[], readonly toolCallId?: string }>
  readonly tools?: ReadonlyArray<{ readonly name: string, readonly description: string, readonly parameters: string }>
  readonly maxOutputTokens?: number
  readonly conversationId?: string
}

export interface EngineUsage {
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cachedInputTokens?: number
  readonly reasoningTokens?: number
}

export interface EngineItem {
  readonly type: 'text' | 'reasoning' | 'toolCall' | 'usage'
  readonly text?: string
  readonly id?: string
  readonly name?: string
  readonly arguments?: string
  readonly usage?: EngineUsage
}

export interface EngineFinal {
  readonly stopReason: 'end' | 'tool' | 'length' | 'refused' | 'cancelled'
  readonly usage: EngineUsage
}

/** A call that could not be answered, thrown by `answer`. */
export interface EngineFailure extends Error {
  readonly kind: FailureKind
  readonly usage: EngineUsage
  /** Whether any request left for the service. */
  readonly sent: boolean
}

export interface EngineCall {
  readonly connection: { readonly id: string, readonly kind: ConnectionKind, readonly baseUrl: string, readonly models: readonly EngineModel[] }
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
  /** Told for each earlier turn the call gave back with its signed thinking. */
  readonly onThinkingGiven?: () => void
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
  knownOf: (kind: ConnectionKind, modelId: string) => { readonly id: string, readonly name: string } | undefined
  /** The answer to one call, item by item. Throws an `EngineFailure`; a signal that fired ends it as `cancelled`. */
  answer: (call: EngineCall) => AsyncGenerator<EngineItem, EngineFinal>
  /** The thinking kept for a connection, in counts. */
  thinkingHeld: (connectionId: string) => { readonly conversations: number, readonly turns: number, readonly bytes: number }
  /** Drops everything kept for a connection that was removed. */
  forget: (connectionId: string) => void
}
