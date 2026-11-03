// The shape of a compatibility shim's control message, checked before anything is asked or called. A page names a JSON-RPC
// method and its parameters; the origin, the caller and every deadline are the browser's (see ./README.md section Design notes).

import { measureClonedBytes } from './use-validation.js'

/** One request of a shim (`compat.ethereum`, `compat.nostr`): the method the page called, and its parameters when it gave any. */
export interface CompatRequest {
  readonly method: string
  readonly params?: unknown
}

/**
 * What a shim is answered: the value, or the code and words of the error the page is thrown. Never an `OrivonError` of the control
 * channel: a shim's error codes are its own standard's (a number for EIP-1193, one of the browser's code words for NIP-07).
 */
export type CompatReply =
  | { readonly ok: true, readonly result: unknown }
  | { readonly ok: false, readonly code: number | string, readonly message: string }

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
