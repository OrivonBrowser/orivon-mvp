// The web3:// URL of ERC-6860: parsing it, writing it back, and resolving a relative reference against it, which is how a next-chunk
// header names the chunk that follows. Pure, and it never asks the network anything.

import { invalid, parseAuthority, type Host } from './host.js'
import { LIMITS } from './limits.js'

export interface Web3Url {
  readonly hostKind: Host['hostKind']
  /** An address in lower case, or a name in lower case. */
  readonly host: string
  /** Always Ethereum mainnet. */
  readonly chain: 1
  readonly chainGiven: boolean
  readonly userinfo: string | null
  /** Empty or starting with `/`, as written (percent-encoding kept). */
  readonly path: string
  /** What follows `?`, as written, null when there is no `?`. */
  readonly query: string | null
  /** What follows `#`; it is never sent to the contract. */
  readonly fragment: string | null
}

/** The scheme before the first colon, lower-cased, or null for a relative reference. */
export function schemeOf (text: string): string | null {
  const found = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(text)
  return found === null ? null : (found[1] ?? '').toLowerCase()
}

/** Parses an absolute web3:// (or w3://) URL. */
export function parseWeb3Url (text: string): Web3Url {
  if (typeof text !== 'string' || text === '') throw invalid('empty')
  if (text.length > LIMITS.urlLength) throw invalid('too-long', { limit: LIMITS.urlLength })
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code > 0x7f) throw invalid('non-ascii', { at: i })
    if (code <= 0x20 || code === 0x7f) throw invalid('control-or-space', { at: i })
  }
  const opening = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//.exec(text)
  const scheme = opening === null ? schemeOf(text) : (opening[1] ?? '').toLowerCase()
  if (opening === null || (scheme !== 'web3' && scheme !== 'w3')) throw invalid('scheme', { scheme })
  let rest = text.slice(opening[0].length)
  const hash = rest.indexOf('#')
  const fragment = hash < 0 ? null : rest.slice(hash + 1)
  if (hash >= 0) rest = rest.slice(0, hash)
  const mark = rest.indexOf('?')
  const query = mark < 0 ? null : rest.slice(mark + 1)
  if (mark >= 0) rest = rest.slice(0, mark)
  const slash = rest.indexOf('/')
  const authority = parseAuthority(slash < 0 ? rest : rest.slice(0, slash))
  return { ...authority.host, chain: 1, chainGiven: authority.chainGiven, userinfo: authority.userinfo, path: slash < 0 ? '' : rest.slice(slash), query, fragment }
}

/** The URL as text: scheme `web3`, host in lower case, `:1` only when it was written, path and query as they were. `fragment: false` leaves the fragment out. */
export function formatWeb3Url (url: Pick<Web3Url, 'host' | 'chainGiven' | 'userinfo' | 'path' | 'query' | 'fragment'>, options: { readonly fragment?: boolean } = {}): string {
  const fragment = options.fragment !== false && url.fragment !== null ? `#${url.fragment}` : ''
  return `web3://${url.userinfo === null ? '' : `${url.userinfo}@`}${url.host}${url.chainGiven ? ':1' : ''}${url.path}${url.query === null ? '' : `?${url.query}`}${fragment}`
}

/** RFC 3986 section 5.2.4. */
function removeDotSegments (path: string): string {
  let input = path
  const output: string[] = []
  while (input.length > 0) {
    if (input.startsWith('../')) input = input.slice(3)
    else if (input.startsWith('./')) input = input.slice(2)
    else if (input.startsWith('/./')) input = input.slice(2)
    else if (input === '/.') input = '/'
    else if (input.startsWith('/../')) {
      input = input.slice(3)
      output.pop()
    } else if (input === '/..') {
      input = '/'
      output.pop()
    } else if (input === '.' || input === '..') input = ''
    else {
      const next = input.indexOf('/', 1)
      const segment = next < 0 ? input : input.slice(0, next)
      output.push(segment)
      input = input.slice(segment.length)
    }
  }
  return output.join('')
}

/**
 * RFC 3986 section 5.2 for web3: URLs, without trusting the WHATWG `URL` with a scheme it does not know. A reference that names
 * another scheme is refused (`invalid-url`, reason `scheme`). Percent-encoded dots are not dot segments, because a contract
 * receives the bytes as written. The result is the absolute URL, with the reference's fragment.
 */
export function resolveReference (base: string | Web3Url, reference: string): string {
  const from = typeof base === 'string' ? parseWeb3Url(base) : base
  const scheme = schemeOf(reference)
  if (scheme !== null) return formatWeb3Url(parseWeb3Url(reference))
  if (reference.startsWith('//')) return formatWeb3Url(parseWeb3Url(`web3:${reference}`))
  const hash = reference.indexOf('#')
  const fragment = hash < 0 ? null : reference.slice(hash + 1)
  const beforeFragment = hash < 0 ? reference : reference.slice(0, hash)
  const mark = beforeFragment.indexOf('?')
  const refPath = mark < 0 ? beforeFragment : beforeFragment.slice(0, mark)
  const refQuery = mark < 0 ? null : beforeFragment.slice(mark + 1)
  let path = from.path
  let query = from.query
  if (refPath !== '') {
    query = refQuery
    if (refPath.startsWith('/')) path = removeDotSegments(refPath)
    else {
      const merged = from.path === '' ? `/${refPath}` : `${from.path.slice(0, from.path.lastIndexOf('/') + 1)}${refPath}`
      path = removeDotSegments(merged)
    }
  } else if (refQuery !== null) query = refQuery
  const text = formatWeb3Url({ ...from, path, query, fragment })
  parseWeb3Url(text)
  return text
}
