// A connection: one way the person reaches a language model, as the browser describes it. The description holds no secret (the credential
// vault does) and no vendor's wire format: a kind says which adapter speaks to the service, and everything else is plain words and numbers.
import { randomBytes } from 'node:crypto'
import { isLocalLiteral } from '../../../protocols/verifier-host/light-client/endpoint-mask.js'
import { PLAN_ADDRESS, PLAN_KIND } from './plan-connection.js'
import type { Billing, ModelEntry } from './model-types.js'

/** The kinds this build speaks. Each is an adapter in `pi-bridge.ts`. */
export const CONNECTION_KINDS = ['openai-compatible', PLAN_KIND] as const
export type ConnectionKind = typeof CONNECTION_KINDS[number]

export const MAX_CONNECTIONS = 16
export const MAX_MODELS = 64
export const MAX_NAME = 80
const BILLINGS: readonly Billing[] = ['subscription', 'per-request', 'none']
const CONNECTION_ID = /^model-[a-f0-9]{12}$/

export interface ModelConnection {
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
}

/** What the person gives to make a connection. */
export type NewConnection = Omit<ModelConnection, 'id' | 'addedAt'>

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
  if (typeof raw.id !== 'string' || raw.id === '' || raw.id.length > 128 || typeof raw.name !== 'string' || raw.name === '' || raw.name.length > 128) return undefined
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
  // The plan is reached at its route alone and is paid for by the plan: a description that says otherwise is not one this build keeps.
  if (raw.kind === PLAN_KIND && (address.url !== PLAN_ADDRESS || raw.billing !== 'subscription')) return undefined
  return { id: raw.id, kind: raw.kind as ConnectionKind, name: raw.name, baseUrl: address.url, billing: raw.billing as Billing, models, addedAt: raw.addedAt }
}
