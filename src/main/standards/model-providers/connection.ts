// A connection: one way the person reaches a language model, as the browser describes it. The description holds no secret (the credential
// vault does) and no vendor's wire format: a kind says which adapter speaks to the service, and everything else is plain words and numbers.
import { randomBytes } from 'node:crypto'
import { isLocalLiteral } from '../../../protocols/verifier-host/light-client/endpoint-mask.js'
import { CONNECTION_KINDS, KINDS } from './connection-kinds.js'
import type { ConnectionKind } from './connection-kinds.js'
import { storedChoiceOf } from './model-choice.js'
import type { StoredChoice } from './model-choice.js'
import type { Billing, ModelEntry } from './model-types.js'

export { CONNECTION_KINDS } from './connection-kinds.js'
export type { ConnectionKind } from './connection-kinds.js'

export const MAX_CONNECTIONS = 16
export const MAX_MODELS = 64
export const MAX_NAME = 80
const BILLINGS: readonly Billing[] = ['subscription', 'per-request', 'none']
const CONNECTION_ID = /^model-[a-f0-9]{12}$/

/** The longest id of a model the service lists, and so of the one the person chose. */
export const MAX_MODEL_ID = 128

export interface ModelConnection extends StoredChoice {
  /** `model-` and twelve hex digits; also the id of its provider and, after `builtin:`, of its row. */
  readonly id: string
  readonly kind: ConnectionKind
  /** The name the person sees. */
  readonly name: string
  /** The service's address up to its API path, with no trailing slash, no credentials, no query. */
  readonly baseUrl: string
  /** Whether a plan, each request, or nothing counted pays for the answers. */
  readonly billing: Billing
  readonly models: readonly ModelEntry[]
  /** Milliseconds since the epoch. */
  readonly addedAt: number
  /** When the models were last listed by the service (milliseconds since the epoch). */
  readonly refreshedAt: number
}

/** A description to keep: what the service said of itself is already in `models`. */
export type NewConnection = Omit<ModelConnection, 'id' | 'addedAt' | 'refreshedAt'>

export const newConnectionId = (): string => `model-${randomBytes(6).toString('hex')}`

export const rowIdOf = (connectionId: string): string => `builtin:${connectionId}`

/** Whether `rowId` is the row of a model connection. */
export const isModelRowId = (rowId: string): boolean => rowId.startsWith('builtin:') && CONNECTION_ID.test(rowId.slice('builtin:'.length))

export type BaseUrlCheck = { readonly ok: true, readonly url: string, readonly local: boolean } | { readonly ok: false, readonly reason: string }

/**
 * Whether `raw` is an address a request may be made to, and how: an https address reaches the service over the person's route, and an address
 * of this computer or a home network (localhost, a loopback or private literal, over http or https) is reached directly, at that address alone.
 * Any other http address would send a key in the clear.
 */
export function checkBaseUrl (raw: string): BaseUrlCheck {
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return { ok: false, reason: 'that is not an address' }
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return { ok: false, reason: 'an address starts with https:// or http://' }
  if (parsed.username !== '' || parsed.password !== '') return { ok: false, reason: 'an address does not carry a name or password' }
  if (parsed.search !== '' || parsed.hash !== '') return { ok: false, reason: 'an address does not carry a query' }
  const local = isLocalLiteral(parsed.hostname)
  if (parsed.protocol === 'http:' && !local) return { ok: false, reason: 'only a server on this computer or a home network is reached without https' }
  return { ok: true, url: `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`, local }
}

/** How the person pays for a connection of this kind at this address. */
export function billingFor (kind: ConnectionKind, local: boolean): Billing {
  const { billing } = KINDS[kind]
  return billing === 'by-address' ? (local ? 'none' : 'per-request') : billing
}

/** The default address of a kind that is a server on the person's computer and says where it listens. */
const OLLAMA_ADDRESS = 'http://127.0.0.1:11434'

/**
 * The address a connection of `kind` is made to, from what the person typed (nothing for a service that is only reached at one). A hosted service
 * keeps its own address and refuses another; Ollama is given the API path it serves the chat format at.
 */
export function addressFor (kind: ConnectionKind, given: string | undefined): BaseUrlCheck {
  const { address } = KINDS[kind]
  const typed = given === undefined || given.trim() === '' ? undefined : given.trim()
  if (address !== undefined) {
    const fixed = checkBaseUrl(address)
    if (typed === undefined) return fixed
    const same = checkBaseUrl(typed)
    return same.ok && fixed.ok && same.url === fixed.url ? fixed : { ok: false, reason: `${KINDS[kind].label} is only reached at ${address}` }
  }
  if (kind === 'ollama') {
    const checked = checkBaseUrl(typed ?? OLLAMA_ADDRESS)
    if (!checked.ok) return checked
    if (!checked.local) return { ok: false, reason: 'Ollama is a server of this computer or a home network' }
    return { ok: true, url: `${new URL(checked.url).origin}/v1`, local: true }
  }
  return typed === undefined ? { ok: false, reason: 'this kind of connection needs an address' } : checkBaseUrl(typed)
}

/** Whether the connection is a server of this computer or a home network, reached directly and without a key. */
export function isLocalConnection (connection: Pick<ModelConnection, 'baseUrl'>): boolean {
  const address = checkBaseUrl(connection.baseUrl)
  return address.ok && address.local
}

const integer = (value: unknown, min: number, max: number): number | undefined => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : undefined

function modelOf (value: unknown): ModelEntry | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const raw = value as Record<string, unknown>
  const contextTokens = integer(raw.contextTokens, 1, 100_000_000)
  const outputTokens = integer(raw.outputTokens, 1, 10_000_000)
  if (typeof raw.id !== 'string' || raw.id === '' || raw.id.length > MAX_MODEL_ID || typeof raw.name !== 'string' || raw.name === '' || raw.name.length > 128) return undefined
  if (contextTokens === undefined || outputTokens === undefined || typeof raw.tools !== 'boolean' || typeof raw.images !== 'boolean') return undefined
  return { id: raw.id, name: raw.name, contextTokens, outputTokens, tools: raw.tools, images: raw.images }
}

/** The models of a description, or undefined when the list is not one: at most `MAX_MODELS`, each with an id no other holds. */
export function modelsOf (value: unknown): readonly ModelEntry[] | undefined {
  if (!Array.isArray(value) || value.length > MAX_MODELS) return undefined
  const models = value.map(modelOf)
  if (models.some((model) => model === undefined)) return undefined
  const kept = models as ModelEntry[]
  return new Set(kept.map((model) => model.id)).size === kept.length ? kept : undefined
}

/** A description made of the known fields, or undefined when any is wrong. */
export function connectionOf (value: unknown): ModelConnection | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const raw = value as Record<string, unknown>
  const models = modelsOf(raw.models)
  const address = typeof raw.baseUrl === 'string' ? checkBaseUrl(raw.baseUrl) : undefined
  if (typeof raw.id !== 'string' || !CONNECTION_ID.test(raw.id) || !(CONNECTION_KINDS as readonly unknown[]).includes(raw.kind)) return undefined
  if (typeof raw.name !== 'string' || raw.name === '' || raw.name.length > MAX_NAME || !(BILLINGS as readonly unknown[]).includes(raw.billing)) return undefined
  if (models === undefined || address?.ok !== true || typeof raw.addedAt !== 'number' || !Number.isFinite(raw.addedAt)) return undefined
  const kind = raw.kind as ConnectionKind
  const fixed = KINDS[kind].address
  if (fixed !== undefined && address.url !== fixed) return undefined
  if (raw.billing !== billingFor(kind, address.local)) return undefined
  const refreshedAt = typeof raw.refreshedAt === 'number' && Number.isFinite(raw.refreshedAt) ? raw.refreshedAt : raw.addedAt
  return { id: raw.id, kind, name: raw.name, baseUrl: address.url, billing: raw.billing as Billing, models, addedAt: raw.addedAt, refreshedAt, ...storedChoiceOf(raw, MAX_MODEL_ID) }
}
