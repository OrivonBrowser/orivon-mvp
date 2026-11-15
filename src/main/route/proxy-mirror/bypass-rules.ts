// Chromium's proxy bypass list (the string `setProxy` takes as `proxyBypassRules`) read into the closed set of rules a composed script
// tests a URL against, so that the script sends the same hosts direct that a `fixed_servers` session does. Each rule was measured on
// Chromium 152 through `session.resolveProxy`; README.md's Design notes list what was found. An entry this reads any other way than
// Chromium does is an entry it refuses (`undefined`), and one Chromium measurably ignores is skipped. The implicit bypass of loopback
// and link-local hosts needs no rule: Chromium applies it before it asks a script. Pure.

/**
 * What one entry bypasses. `local`: a host with no dot that is not an address (`<local>`). `host`: a pattern matched against the host in full,
 * `*` for any run of characters and `?` for none or one, with the scheme and the effective port when the entry gives them. `block`: an address
 * block, as 16 bytes (an IPv4 address is read as its IPv4-mapped IPv6 form) and a prefix of that many bits.
 */
export type BypassRule =
  | { readonly kind: 'local' }
  | { readonly kind: 'host', readonly scheme: string | undefined, readonly pattern: string, readonly port: number | undefined }
  | { readonly kind: 'block', readonly bytes: readonly number[], readonly prefix: number }

/** The schemes whose URLs a script is asked about, and so the only ones an entry can tell apart. */
const SCHEMES = ['http', 'https', 'ws', 'wss', 'ftp']
/** What an entry may be written with once its scheme and port are off: a host pattern, or an address with its prefix. */
const ENTRY_CHARACTERS = /^[A-Za-z0-9._*?:/[\]-]+$/
const PATTERN = /^[a-z0-9._*?-]+$/
const DIGITS = /^\d+$/
/** The most wildcards one pattern may hold, so that matching it stays cheap. */
const MOST_WILDCARDS = 8

/** The four bytes of a dotted IPv4 address written as Chromium prints one (no leading zeros), or undefined. */
function ipv4Bytes (text: string): number[] | undefined {
  const parts = text.split('.')
  if (parts.length !== 4) return undefined
  const bytes: number[] = []
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part) || Number(part) > 255) return undefined
    bytes.push(Number(part))
  }
  return bytes
}

/** The 16 bytes of an IPv6 address as Chromium reads it, from the compressed form a URL prints it in. */
function ipv6Bytes (text: string): number[] | undefined {
  let canonical: string
  try {
    canonical = new URL(`http://[${text}]/`).hostname.slice(1, -1)
  } catch {
    return undefined
  }
  const [head = '', tail, ...rest] = canonical.split('::')
  if (rest.length > 0) return undefined
  const groups = (side: string): string[] => side === '' ? [] : side.split(':')
  const first = groups(head)
  const last = tail === undefined ? [] : groups(tail)
  const missing = 8 - first.length - last.length
  if ((tail === undefined && missing !== 0) || missing < 0) return undefined
  const all = [...first, ...new Array<string>(tail === undefined ? 0 : missing).fill('0'), ...last]
  const bytes: number[] = []
  for (const group of all) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return undefined
    const value = parseInt(group, 16)
    bytes.push(value >> 8, value & 255)
  }
  return bytes
}

/** The block `entry` (`10.0.0.0/8`, `2001:db8::/32`) names, or undefined when Chromium would not read it as one. */
function blockOf (entry: string): Extract<BypassRule, { kind: 'block' }> | undefined {
  const slash = entry.indexOf('/')
  const address = entry.slice(0, slash)
  const length = entry.slice(slash + 1)
  if (!DIGITS.test(length) || length.length > 3) return undefined
  const bits = Number(length)
  const v4 = ipv4Bytes(address)
  if (v4 !== undefined) return bits > 32 ? undefined : { kind: 'block', bytes: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255, ...v4], prefix: bits + 96 }
  if (!address.includes(':') || address.includes('[')) return undefined
  const v6 = ipv6Bytes(address)
  return v6 === undefined || bits > 128 ? undefined : { kind: 'block', bytes: v6, prefix: bits }
}

/** Whether the last label of a pattern with no wildcard reads as a number, which Chromium turns into an address first. */
function numericLastLabel (pattern: string): boolean {
  const last = pattern.slice(pattern.lastIndexOf('.') + 1)
  return /^\d+$/.test(last) || /^0x[0-9a-f]*$/.test(last)
}

/** `skip`: an entry that Chromium reads as no rule, or as one that matches no host: an address with colons and no brackets (`::1`, the GNOME default, and `*::1`, which KDE's reader makes of it) is the second. */
type Parsed = BypassRule | 'skip' | undefined

function parseEntry (raw: string): Parsed {
  const entry = raw.trim()
  if (entry === '') return 'skip'
  if (entry.toLowerCase() === '<local>') return { kind: 'local' }
  let scheme: string | undefined
  let rest = entry
  const marker = entry.indexOf('://')
  if (marker !== -1) {
    scheme = entry.slice(0, marker).toLowerCase()
    rest = entry.slice(marker + 3)
    if (!SCHEMES.includes(scheme)) return undefined
  }
  if (!ENTRY_CHARACTERS.test(rest)) return undefined
  if (rest.includes('/')) return scheme === undefined ? blockOf(rest) ?? 'skip' : undefined
  let host: string
  let portText: string | undefined
  if (rest.startsWith('[')) {
    const close = rest.indexOf(']')
    const after = close === -1 ? '' : rest.slice(close + 1)
    const literal = close === -1 ? undefined : ipv6Bytes(rest.slice(1, close))
    if (literal === undefined || (after !== '' && !after.startsWith(':'))) return undefined
    host = `[${new URL(`http://${rest.slice(0, close + 1)}/`).hostname.slice(1, -1)}]`
    portText = after === '' ? undefined : after.slice(1)
  } else {
    const colons = rest.split(':').length - 1
    // KDE writes a bare address behind the `*` of its suffix match (`*::1`); Chromium reads that, like the bare address itself, as a rule that matches no host.
    if (colons > 1) return scheme === undefined && ipv6Bytes(rest.startsWith('*') ? rest.slice(1) : rest) !== undefined ? 'skip' : undefined
    const colon = rest.indexOf(':')
    host = (colon === -1 ? rest : rest.slice(0, colon)).toLowerCase()
    portText = colon === -1 ? undefined : rest.slice(colon + 1)
    if (!PATTERN.test(host)) return undefined
    if (host.startsWith('.')) host = `*${host}`
    host = host.replace(/\*{2,}/g, '*')
    const wildcards = host.split(/[*?]/).length - 1
    if (wildcards > MOST_WILDCARDS) return undefined
    if (wildcards === 0 && numericLastLabel(host) && ipv4Bytes(host) === undefined) return undefined
  }
  let port: number | undefined
  if (portText !== undefined) {
    if (portText === '') return 'skip'
    if (!DIGITS.test(portText) || portText.length > 5) return undefined
    port = Number(portText)
    if (port < 1 || port > 65535) return 'skip'
  }
  return { kind: 'host', scheme, pattern: host, port }
}

/**
 * The rules of `entries`, each cut at `,` and `;` as Chromium cuts a list, or undefined when any is one this does not read exactly as
 * Chromium does. `<-loopback>`, which makes Chromium send loopback and link-local hosts to the proxy, is one: a script is never asked
 * about those hosts.
 */
export function parseBypassRules (entries: readonly string[]): readonly BypassRule[] | undefined {
  const rules: BypassRule[] = []
  for (const text of entries.flatMap((entry) => entry.split(/[,;]/))) {
    const parsed = parseEntry(text)
    if (parsed === undefined) return undefined
    if (parsed !== 'skip') rules.push(parsed)
  }
  return rules
}
