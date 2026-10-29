// The `orivon` key of an extension's manifest: the standard codes the extension asks to use, and nothing else. Pure, like
// ./extension-manifest.ts, which reads it. A key that asks for anything but codes is refused with the manifest, never trimmed
// to what is understood, because an extension that thinks it holds a permission Orivon ignored would fail in ways nobody can see.

import { isArray, isString, ownProperty } from './own-property.js'
import { parseStandardCode } from './standard-code.js'

/** The most codes one extension may ask for. */
export const MAX_REQUESTED_CODES = 16

export type OrivonKeyResult =
  | { readonly ok: true, readonly codes: readonly string[] }
  | { readonly ok: false, readonly reason: string }

const OTHER_PERMISSIONS_REFUSAL = 'Orivon permissions other than codes are not supported'

/** The codes the key asks for, sorted and unique, or the reason the manifest is refused. */
export function readOrivonKey (value: unknown): OrivonKeyResult {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { ok: false, reason: OTHER_PERMISSIONS_REFUSAL }
  if (Reflect.ownKeys(value).some((key) => key !== 'codes')) return { ok: false, reason: OTHER_PERMISSIONS_REFUSAL }
  const codes = ownProperty(value, 'codes', isArray)
  if (codes === undefined) return { ok: false, reason: OTHER_PERMISSIONS_REFUSAL }
  if (codes.length > MAX_REQUESTED_CODES) {
    return { ok: false, reason: `orivon.codes asks for ${String(codes.length)} codes, more than the ${String(MAX_REQUESTED_CODES)} an extension may ask for` }
  }
  const named = codes.filter(isString)
  if (named.length !== codes.length) return { ok: false, reason: 'orivon.codes must be a list of strings' }
  const refused = named.find((code) => parseStandardCode(code) === null)
  if (refused !== undefined) return { ok: false, reason: `orivon.codes names ${JSON.stringify(refused)}, which is not a standard code` }
  return { ok: true, codes: [...new Set(named)].sort() }
}
