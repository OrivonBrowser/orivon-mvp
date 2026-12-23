// `net.listenSecure`'s payload: `listen`'s `port` and `scope` plus the TLS
// options of Node's `tls.createServer` the broker honours (contracts'
// SecureListenOptions), checked at the trust boundary with the caps and the
// rule ./secure-connect-params.ts keeps for `connectSecure`: a refusal names
// the option and the rule it broke, NEVER the value, since the values are a
// private key and its passphrase (security-model.md T11d).

import type { SecureListenOptions } from '../../contracts/index.js'
import { isBindScope, isIpFamily } from '../policy/bind-scope.js'
import { caProblem, SHARED_TLS_OPTIONS, sharedTlsOptionProblem, unknownOptionProblem } from './secure-connect-params.js'
import type { Problem } from './secure-connect-params.js'

/** The caps a listener tightens; every other one is `SECURE_CONNECT_LIMITS`'s. */
export const SECURE_LISTEN_LIMITS = {
  /** Every `ca` string together: these are the roots a client's certificate must chain to, which a handful of CAs fill. */
  caTotalChars: 64 * 1024
} as const

export type SecureListenParse =
  | { readonly ok: true, readonly params: SecureListenOptions }
  | { readonly ok: false, readonly problem: string }

type Mutable<T> = { -readonly [K in keyof T]: T[K] }

function optionProblem (key: string, value: unknown): Problem {
  if (key === 'ca') return caProblem(value, SECURE_LISTEN_LIMITS.caTotalChars)
  if (SHARED_TLS_OPTIONS.has(key)) return sharedTlsOptionProblem(key, value)
  switch (key) {
    case 'port': return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 65535 ? undefined : 'port must be an integer from 0 to 65535'
    case 'scope': return isBindScope(value) ? undefined : "scope must be 'local' or 'network'"
    case 'family': return isIpFamily(value) ? undefined : "family must be 'ipv4', 'ipv6' or 'both'"
    case 'address': return typeof value === 'string' ? undefined : 'address must be a string'
    case 'requestCert': return typeof value === 'boolean' ? undefined : 'requestCert must be a boolean'
    default: return unknownOptionProblem(key)
  }
}

/** What the options as a whole must hold: a certificate and its key, or one PKCS#12 bundle, and never both forms. */
function credentialsProblem (params: Partial<SecureListenOptions>): Problem {
  if (params.pfx !== undefined) {
    return params.cert === undefined && params.key === undefined ? undefined : 'pfx is the alternative to cert and key, not an addition to them'
  }
  return params.cert !== undefined && params.key !== undefined ? undefined : 'cert and key, or pfx, are required'
}

/**
 * Validates `payload` and rebuilds it from the known keys only, omitting any
 * set to `undefined` (exactOptionalPropertyTypes: an explicit `undefined` is
 * not an absent key, and the broker treats "present" as "the app chose").
 */
export function parseSecureListenParams (payload: unknown): SecureListenParse {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return { ok: false, problem: 'expected an object of listener options' }
  }
  const source = payload as Record<string, unknown>
  if (source.port === undefined) return { ok: false, problem: 'port is required' }
  const params: Partial<Mutable<SecureListenOptions>> = {}
  for (const key of Object.keys(source)) {
    const value = source[key]
    if (value === undefined && (key === 'port' || key === 'scope' || key === 'family' || key === 'address' || key === 'requestCert' || SHARED_TLS_OPTIONS.has(key))) continue
    const problem = optionProblem(key, value)
    if (problem !== undefined) return { ok: false, problem }
    ;(params as Record<string, unknown>)[key] = value
  }
  const problem = credentialsProblem(params)
  return problem === undefined ? { ok: true, params: params as SecureListenOptions } : { ok: false, problem }
}
