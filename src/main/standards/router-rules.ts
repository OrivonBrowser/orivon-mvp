// What the standards router says and checks apart from routing: the one wording per error code, the codes a provider may forward, the
// functions whose answer must set exactly one field, and the namespace of a name. No Electron.
import { domainToASCII } from 'node:url'
import type { OrivonErrorCode } from '../../contracts/index.js'

/** The codes a provider's failure may be forwarded as; any other failure reads `unavailable`. */
export const FORWARDED: ReadonlySet<string> = new Set<OrivonErrorCode>(['unavailable', 'timeout', 'denied', 'limit', 'invalid', 'closed'])

/** One wording per code, so that what a page reads never names the provider that failed. */
const WORDS: Readonly<Record<string, string>> = {
  unavailable: 'no provider can answer this call now',
  timeout: 'the call took too long',
  denied: 'this call is not allowed',
  limit: 'too many calls',
  invalid: 'the answer does not have the declared shape',
  closed: 'the call is no longer wanted'
}

/** Functions whose answer must set exactly one of these fields: the shape language cannot say it. */
export const EXACTLY_ONE: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  ETH_NET_0_1: { call: ['data', 'revert', 'offchainLookup'] },
  GNOSIS_NET_0_1: { call: ['data', 'revert'] }
}

export const wordsFor = (code: OrivonErrorCode): string => WORDS[code] ?? WORDS.unavailable as string

/** The last label of a name in lower case with a dot before it, or null when the name has none (empty, only dots) or the label cannot be one. */
export function namespaceOf (name: string): string | null {
  const bare = name.endsWith('.') ? name.slice(0, -1) : name
  const label = domainToASCII(bare.slice(bare.lastIndexOf('.') + 1).toLowerCase())
  return /^[a-z0-9-]+$/.test(label) ? `.${label}` : null
}
