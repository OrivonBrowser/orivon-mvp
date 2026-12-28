// Reads a Sign-In with Ethereum message (EIP-4361). A text that follows the message grammar line for line is a
// sign-in; any other text is an ordinary message, never a half-read sign-in.
import { chainName } from './eth-known.js'
import { clip, drawnLength, LONG_TEXT, MAX_DRAWN, quoted } from './eth-facts.js'
import type { EthReading, FactRow } from './eth-facts.js'

export interface SignIn {
  readonly scheme: string | null
  readonly domain: string
  readonly address: string
  readonly statement: string | null
  readonly uri: string
  readonly chainId: bigint
  readonly expirationTime: string | null
  readonly notBefore: string | null
  readonly requestId: string | null
  readonly resources: readonly string[]
}

/** A first line a site's verifier could take for a sign-in's, however the rest of the message reads. */
const LOOSE_HEADER = /^\s*(?:([A-Za-z][A-Za-z0-9+.-]*):\/\/)?(\S+)\s+wants you to sign in with your Ethereum account:/i
const HEADER = /^(?:([A-Za-z][A-Za-z0-9+.-]*):\/\/)?([^\s/?#]+) wants you to sign in with your Ethereum account:$/
const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const CHAIN_ID = /^[1-9][0-9]{0,19}$/
const NONCE = /^[A-Za-z0-9]{8,}$/
const TIME = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]{5,}(?:Z|[+-][0-9]{2}:[0-9]{2})$/i
export const MAX_RESOURCES = 64

/** The most of each part of a sign-in the sheet draws, each `MAX_DRAWN`: past it a part is cut with the cut shown and the request is rated at the top. */
export const SIGN_IN_BOUNDS = { site: MAX_DRAWN, statement: MAX_DRAWN, uri: MAX_DRAWN, requestId: MAX_DRAWN, resource: MAX_DRAWN } as const

export const LONG_STATEMENT = LONG_TEXT

export const WARN_TOO_LONG = 'Part of it is too long to show in full'
const WARN_OTHER_SITE = 'The address it is for is not on the site it names'
const WARN_PERMISSIONS = 'It also gives the site permissions to act for you'
const WARN_LONG_STATEMENT = (drawn: number): string => `The statement is ${drawn.toString()} characters: read it to the end`
const NOT_A_URL = /[\s\p{Cc}\\]/u
const HAS_AUTHORITY = /^[A-Za-z][A-Za-z0-9+.-]*:\/\//

/** The site a first line in the form of a sign-in's names, or null when the message does not open that way. */
export function signInHeader (text: string): { readonly scheme: string | null, readonly domain: string } | null {
  const header = LOOSE_HEADER.exec(text)
  return header === null ? null : { scheme: header[1] ?? null, domain: header[2] as string }
}

/** The sign-in `text` holds, or null when it is not exactly one. */
export function parseSignIn (text: string): SignIn | null {
  const lines = text.split('\n')
  const header = HEADER.exec(lines[0] ?? '')
  const address = lines[1] ?? ''
  if (header === null || !ADDRESS.test(address) || lines[2] !== '') return null
  const hasStatement = lines[3] !== ''
  if (hasStatement && lines[4] !== '') return null
  const statement = hasStatement ? lines[3] ?? '' : null
  const rest = lines.slice(hasStatement ? 5 : 4)
  const take = (name: string): string | null => {
    const line = rest[0]
    if (line === undefined || !line.startsWith(`${name}: `)) return null
    rest.shift()
    return line.slice(name.length + 2)
  }
  const uri = take('URI')
  const version = take('Version')
  const chain = take('Chain ID')
  const nonce = take('Nonce')
  const issued = take('Issued At')
  if (uri === null || uri === '' || version !== '1' || chain === null || !CHAIN_ID.test(chain) || nonce === null || !NONCE.test(nonce) || issued === null || !TIME.test(issued)) return null
  const expiry = take('Expiration Time')
  if (expiry !== null && !TIME.test(expiry)) return null
  const notBefore = take('Not Before')
  if (notBefore !== null && !TIME.test(notBefore)) return null
  const requestId = take('Request ID')
  const resources: string[] = []
  if (rest[0] === 'Resources:') {
    rest.shift()
    while (rest[0]?.startsWith('- ') === true && resources.length <= MAX_RESOURCES) resources.push((rest.shift() as string).slice(2))
  }
  if (rest.length > 0 || resources.length > MAX_RESOURCES) return null
  return { scheme: header[1] ?? null, domain: header[2] as string, address, statement, uri, chainId: BigInt(chain), expirationTime: expiry, notBefore, requestId, resources }
}

/**
 * Whether the address a signature is for is on the site the message names: an http or https address with the same host and port, and the scheme
 * the message writes when it writes one. A `did:`, `urn:` or `ipfs:` address is on no site, and neither is one a browser and a server would read
 * as two different hosts (white space, a control character, a backslash, or no `//` after the scheme).
 */
export function signInUriIsOnDomain (signIn: SignIn): boolean {
  if (NOT_A_URL.test(signIn.uri) || !HAS_AUTHORITY.test(signIn.uri)) return false
  let url: URL
  try {
    url = new URL(signIn.uri)
  } catch {
    return false
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  if (signIn.scheme !== null && url.protocol !== `${signIn.scheme.toLowerCase()}:`) return false
  return url.host === signIn.domain.toLowerCase()
}

/**
 * The facts of a sign-in: every part of the message that is signed, each whole to its bound. The short parts come first, so a long statement cannot
 * push the address or the account below them. The domain is the one the message names; whether it is the asking site's is for the caller to say.
 */
export function signInReading (signIn: SignIn): EthReading {
  const shown = { cut: false }
  const whole = (text: string, max: number): string => {
    const clipped = clip(text, max, true)
    if (clipped.cut) shown.cut = true
    return `"${clipped.text}"`
  }
  const where = `${signIn.scheme === null ? '' : `${signIn.scheme}://`}${signIn.domain}`
  const rows: FactRow[] = [{ label: 'Site', value: whole(where, SIGN_IN_BOUNDS.site) }, { label: 'Account', value: signIn.address }, { label: 'Network', value: chainName(signIn.chainId) }]
  rows.push({ label: 'URI', value: whole(signIn.uri, SIGN_IN_BOUNDS.uri) })
  if (signIn.expirationTime !== null) rows.push({ label: 'Expires', value: signIn.expirationTime })
  if (signIn.notBefore !== null) rows.push({ label: 'Valid from', value: signIn.notBefore })
  if (signIn.requestId !== null) rows.push({ label: 'Request ID', value: whole(signIn.requestId, SIGN_IN_BOUNDS.requestId) })
  let drawn = 0
  if (signIn.statement !== null) {
    const value = whole(signIn.statement, SIGN_IN_BOUNDS.statement)
    rows.push({ label: 'Statement', value })
    drawn = drawnLength(value.slice(1, -1))
  }
  signIn.resources.forEach((resource, at) => {
    rows.push({ label: signIn.resources.length === 1 ? 'Resource' : `Resource ${(at + 1).toString()}`, value: whole(resource, SIGN_IN_BOUNDS.resource) })
  })
  const warnings: string[] = []
  const long = drawn > LONG_STATEMENT
  if (shown.cut) warnings.push(WARN_TOO_LONG)
  else if (long) warnings.push(WARN_LONG_STATEMENT(drawn))
  if (!signInUriIsOnDomain(signIn)) warnings.push(WARN_OTHER_SITE)
  if (signIn.resources.some((resource) => resource.toLowerCase().startsWith('urn:recap:'))) warnings.push(WARN_PERMISSIONS)
  return {
    kind: 'sign-in', headline: `Sign in to ${quoted(where, 60)}`, rows, warnings, signInDomain: signIn.domain,
    ...(shown.cut ? { severe: true as const } : {}),
    ...(long ? { longText: true as const } : {}),
    ...(signIn.chainId <= BigInt(Number.MAX_SAFE_INTEGER) ? { chainId: Number(signIn.chainId) } : {})
  }
}
