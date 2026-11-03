// The shape of a compatibility shim's control message, checked before anything is asked or called. A page names a JSON-RPC
// method and its parameters; the origin, the caller and every deadline are the browser's (see ./README.md section Design notes).

import { measureClonedBytes } from './use-validation.js'

/** One request of a shim (`compat.ethereum`): the method the dApp called, and its parameters when it gave any. */
export interface CompatRequest {
  readonly method: string
  readonly params?: unknown
}

/**
 * One request of `window.webln`: a payment to start, or a long poll on one this page started. The invoice is capped at the longest one
 * main reads (`MAX_INVOICE_CHARS` in src/payments/lightning/bolt11.ts; the transport must not import the planner), so a longer string is
 * refused here and never reaches a decoder.
 */
export type WeblnRequest =
  | { readonly method: 'sendPayment', readonly params: { readonly invoice: string } }
  | { readonly method: 'status', readonly params: { readonly id: string, readonly since?: 'asking' | 'paying' } }

/** What a shim is answered: the value, or the code and words of the error the dApp is thrown. Never an `OrivonError`: a shim's error codes are its own standard's. */
export type CompatReply =
  | { readonly ok: true, readonly result: unknown }
  | { readonly ok: false, readonly code: number, readonly message: string }

const MAX_METHOD = 64
/** More than the largest honest request: 64 KiB of calldata is 128 Ki hexadecimal characters, and typed data is capped at 64 Ki. */
const MAX_PARAMS_BYTES = 262_144

export function isCompatRequest (payload: unknown): payload is CompatRequest {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return false
  if (!Reflect.ownKeys(payload).every((key) => key === 'method' || key === 'params')) return false
  const { method, params } = payload as { method?: unknown, params?: unknown }
  if (typeof method !== 'string' || method.length === 0 || method.length > MAX_METHOD) return false
  if (params === undefined) return true
  return typeof params === 'object' && params !== null && measureClonedBytes(params, MAX_PARAMS_BYTES) !== null
}

const MAX_INVOICE = 4096
const MAX_PAYMENT_ID = 128

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const hasOnly = (value: object, allowed: readonly string[]): boolean => Reflect.ownKeys(value).every((key) => typeof key === 'string' && allowed.includes(key))

export function isWeblnRequest (payload: unknown): payload is WeblnRequest {
  if (!isRecord(payload) || !hasOnly(payload, ['method', 'params'])) return false
  const { method, params } = payload
  if (!isRecord(params)) return false
  if (method === 'sendPayment') {
    return hasOnly(params, ['invoice']) && typeof params['invoice'] === 'string' && params['invoice'].length >= 1 && params['invoice'].length <= MAX_INVOICE
  }
  if (method === 'status') {
    const { id, since } = params
    return hasOnly(params, ['id', 'since']) && typeof id === 'string' && id.length >= 1 && id.length <= MAX_PAYMENT_ID && (since === undefined || since === 'asking' || since === 'paying')
  }
  return false
}
