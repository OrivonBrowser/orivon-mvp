// What answers a proxy that asks for a sign-in: its challenge read (RFC 9110 section 11), and the header one `CONNECT` then carries,
// Basic (RFC 7617) or Digest (RFC 7616). Pure; durable.

import { createHash, randomBytes } from 'node:crypto'

/** The hashes a Digest challenge may name, as `node:crypto` calls them. */
const HASHES: ReadonlyMap<string, string> = new Map([['md5', 'md5'], ['sha-256', 'sha256']])
/** The kinds a browser prefers to the two answered here: Windows' own, and Kerberos. */
const STRONGER = ['negotiate', 'ntlm']
const CONTROL = /[\u0000-\u001f\u007f]/
const PRINTABLE = /^[ -~]*$/

export interface DigestTerms {
  readonly nonce: string
  readonly opaque?: string
  /** As the proxy wrote it, or absent: MD5. */
  readonly algorithm?: string
  readonly qop: boolean
  /** The last nonce had only grown old: the username and password were not judged. */
  readonly stale: boolean
}

export interface ProxyChallenge {
  readonly kind: 'basic' | 'digest'
  readonly realm: string
  /** The proxy offers a kind a browser takes before this one. */
  readonly stronger: boolean
  readonly digest?: DigestTerms
}

interface Offer { readonly scheme: string, readonly params: Map<string, string> }

const TOKEN = "[!#$%&'*+.^_`|~0-9A-Za-z-]+"

/** The challenges of one `Proxy-Authenticate` line, several of which may be joined by commas. What cannot be read ends it. */
function offersOf (value: string): Offer[] {
  const part = new RegExp(`[\\s,]*(${TOKEN})(?:\\s*=\\s*(?:"((?:[^"\\\\]|\\\\.)*)"|([^\\s",]*))|(?=[\\s,]|$))`, 'y')
  const offers: Offer[] = []
  for (let match = part.exec(value); match !== null; match = part.exec(value)) {
    const [, name = '', quoted, plain] = match
    if (quoted === undefined && plain === undefined) offers.push({ scheme: name.toLowerCase(), params: new Map() })
    else offers.at(-1)?.params.set(name.toLowerCase(), quoted?.replace(/\\(.)/g, '$1') ?? plain ?? '')
  }
  return offers
}

function digestOf (params: ReadonlyMap<string, string>): DigestTerms | undefined {
  const nonce = params.get('nonce')
  const algorithm = params.get('algorithm')
  const qop = params.get('qop')?.toLowerCase().split(/[\s,]+/)
  if (nonce === undefined || !HASHES.has((algorithm ?? 'md5').toLowerCase().replace(/-sess$/, ''))) return undefined
  if (qop !== undefined && !qop.includes('auth')) return undefined
  const opaque = params.get('opaque')
  return { nonce, qop: qop !== undefined, stale: params.get('stale')?.toLowerCase() === 'true', ...(opaque === undefined ? {} : { opaque }), ...(algorithm === undefined ? {} : { algorithm }) }
}

/**
 * The challenge to answer among a proxy's `Proxy-Authenticate` lines, the strongest it offers of Digest and Basic; undefined
 * when it offers neither, or a Digest nothing here can compute: Basic is never the way out of one.
 */
export function readProxyChallenge (values: readonly string[]): ProxyChallenge | undefined {
  const offers = values.flatMap(offersOf).filter(({ params }) => ![...params.values()].some((value) => CONTROL.test(value)))
  const stronger = offers.some(({ scheme }) => STRONGER.includes(scheme))
  const digests = offers.filter(({ scheme }) => scheme === 'digest')
  for (const { params } of digests) {
    // A realm is hashed as the bytes the proxy wrote, which only plain ASCII keeps.
    const digest = PRINTABLE.test(params.get('realm') ?? '') ? digestOf(params) : undefined
    if (digest !== undefined) return { kind: 'digest', realm: params.get('realm') ?? '', stronger, digest }
  }
  const basic = offers.find(({ scheme }) => scheme === 'basic')
  return basic === undefined || digests.length > 0 ? undefined : { kind: 'basic', realm: basic.params.get('realm') ?? '', stronger }
}

const quote = (text: string): string => `"${text.replace(/["\\]/g, '\\$&')}"`

/**
 * The `Proxy-Authorization` value that answers `challenge` for a `CONNECT` to `authority`, the `count`th made with its nonce;
 * undefined for a username no header can hold.
 */
export function proxyAuthorization (challenge: ProxyChallenge, login: { readonly username: string, readonly password: string }, authority: string, count = 1, cnonce = randomBytes(16).toString('hex')): string | undefined {
  const { username, password } = login
  const { realm, digest } = challenge
  if (digest === undefined) return `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`
  if (CONTROL.test(username)) return undefined
  const named = (digest.algorithm ?? 'md5').toLowerCase()
  const hash = (text: string): string => createHash(HASHES.get(named.replace(/-sess$/, '')) ?? 'md5').update(text, 'utf8').digest('hex')
  const nc = count.toString(16).padStart(8, '0')
  const user = hash(`${username}:${realm}:${password}`)
  const a1 = named.endsWith('-sess') ? hash(`${user}:${digest.nonce}:${cnonce}`) : user
  const a2 = hash(`CONNECT:${authority}`)
  const response = hash(digest.qop ? `${a1}:${digest.nonce}:${nc}:${cnonce}:auth:${a2}` : `${a1}:${digest.nonce}:${a2}`)
  return `Digest ${[
    `username=${quote(username)}`, `realm=${quote(realm)}`, `nonce=${quote(digest.nonce)}`, `uri=${quote(authority)}`,
    ...(digest.algorithm === undefined ? [] : [`algorithm=${digest.algorithm}`]), `response="${response}"`,
    ...(digest.qop ? ['qop=auth', `nc=${nc}`] : []), ...(digest.qop || named.endsWith('-sess') ? [`cnonce="${cnonce}"`] : []),
    ...(digest.opaque === undefined ? [] : [`opaque=${quote(digest.opaque)}`])
  ].join(', ')}`
}

/** The schemes of a proxy's challenge that authenticate a connection, not a client: once the connection is made the proxy has no memory of who signed in. */
const PER_CONNECTION_SCHEME = /(?:^|,)\s*(?:negotiate|ntlm)(?=[\s,]|$)/i
const QUOTED_STRING = /"(?:[^"\\]|\\.)*"/g

/**
 * Whether a proxy's 407 asks for a sign-in that only the connection it came on can answer (NTLM or Negotiate, whatever else the proxy offers beside them: Chromium takes the strongest).
 * `challenges` are the values of the `Proxy-Authenticate` headers it carried. A realm is skipped, so a word inside one names no scheme.
 */
export function answersPerConnection (challenges: readonly string[]): boolean {
  return challenges.some((challenge) => PER_CONNECTION_SCHEME.test(challenge.replace(QUOTED_STRING, '""')))
}
