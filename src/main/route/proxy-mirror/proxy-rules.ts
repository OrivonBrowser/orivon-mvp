// Chromium's manual proxy rules (the string `setProxy` takes as `proxyRules`) turned into the answer each kind of URL gets, written
// as a proxy script's own answers. Each rule below was measured on Chromium 152 through `session.resolveProxy` of a session set to
// `fixed_servers`; README.md's Design notes list what was found. A rule this reads any other way than Chromium does is a rule it
// refuses (`undefined`), never one it guesses at, since the copy it feeds is checked against Chromium's own answers only on a few hosts.
// Pure.

/** The answers by the kind of URL, each a proxy script's answer string. */
export interface SchemeAnswers {
  readonly http: string
  readonly https: string
  readonly ws: string
  readonly wss: string
  readonly ftp: string
  /** Any other scheme. */
  readonly other: string
}

type ProxyList = readonly string[]

/** The schemes a proxy server's address may name, with the answer word each is and its default port. `socks` alone is SOCKS5 in an address, and SOCKS4 only as the key `socks=` with no scheme of its own. */
const PROXY_SCHEMES: Readonly<Record<string, readonly [word: string, port: number]>> = {
  http: ['PROXY', 80],
  https: ['HTTPS', 443],
  socks4: ['SOCKS', 1080],
  socks5: ['SOCKS5', 1080],
  socks: ['SOCKS5', 1080]
}
const HOST = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const PORT = /^\d{1,5}$/

/** The bracketed IPv6 literal `text` names, in the form Chromium prints it (lower case, compressed), or undefined. */
function bracketedHost (text: string): string | undefined {
  try {
    const parsed = new URL(`http://${text}/`)
    return parsed.hostname.startsWith('[') ? parsed.hostname : undefined
  } catch {
    return undefined
  }
}

/** One proxy server as an answer, or undefined for an address Chromium reads differently or not at all. */
function serverAnswer (element: string, defaultScheme: 'http' | 'socks4'): string | undefined {
  let scheme: string = defaultScheme
  let rest = element
  const at = element.indexOf('://')
  if (at !== -1) {
    scheme = element.slice(0, at).toLowerCase()
    rest = element.slice(at + 3)
    if (scheme === 'direct') return rest === '' ? 'DIRECT' : undefined
  }
  const kind = Object.hasOwn(PROXY_SCHEMES, scheme) ? PROXY_SCHEMES[scheme] : undefined
  if (kind === undefined) return undefined
  let host: string
  let portText: string | undefined
  if (rest.startsWith('[')) {
    const close = rest.indexOf(']')
    const literal = close === -1 ? undefined : bracketedHost(rest.slice(0, close + 1))
    const after = close === -1 ? '' : rest.slice(close + 1)
    if (literal === undefined || (after !== '' && !after.startsWith(':'))) return undefined
    host = literal
    portText = after === '' ? undefined : after.slice(1)
  } else {
    const colon = rest.indexOf(':')
    host = (colon === -1 ? rest : rest.slice(0, colon)).toLowerCase()
    portText = colon === -1 ? undefined : rest.slice(colon + 1)
    if (!HOST.test(host)) return undefined
  }
  if (portText !== undefined && !PORT.test(portText)) return undefined
  const port = portText === undefined ? kind[1] : Number(portText)
  if (port < 1 || port > 65535) return undefined
  return `${kind[0]} ${host}:${String(port)}`
}

/** The list a comma-separated `text` is, or undefined when any element is one this does not read exactly as Chromium does. */
function listOf (text: string, defaultScheme: 'http' | 'socks4'): ProxyList | undefined {
  const answers: string[] = []
  for (const piece of text.split(',')) {
    const element = piece.trim()
    if (element === '') continue
    const answer = serverAnswer(element, defaultScheme)
    if (answer === undefined) return undefined
    answers.push(answer)
  }
  return answers.length === 0 ? undefined : answers
}

/**
 * The answers Chromium gives for `rules`: one list for every scheme, or lists by scheme (`http=`, `https=`, `ftp=`, and `socks=` for the
 * schemes with none of their own); a scheme with no list goes direct. A page's WebSocket takes the `socks=` list, else the `https=` list,
 * else the `http=` list. Empty tokens are skipped, keys are case-sensitive, a plain list after a keyed one is ignored, and a plain list ends
 * the string.
 */
export function proxyAnswers (rules: string): SchemeAnswers | undefined {
  const lists: Record<string, ProxyList> = {}
  let single: ProxyList | undefined
  let keyed = false
  for (const token of rules.split(';')) {
    const parts = token.split('=').filter((part) => part !== '')
    if (parts.length === 0) continue
    if (parts.length > 2) return undefined
    if (parts.length === 1) {
      if (keyed) continue
      single = listOf(parts[0] as string, 'http')
      if (single === undefined) return undefined
      break
    }
    keyed = true
    const key = (parts[0] as string).trim()
    const value = parts[1] as string
    if (key !== 'http' && key !== 'https' && key !== 'ftp' && key !== 'socks') continue
    const added = listOf(value, key === 'socks' ? 'socks4' : 'http')
    if (added === undefined) return undefined
    lists[key] = [...lists[key] ?? [], ...added]
  }
  const join = (list: ProxyList | undefined): string => list === undefined || list.length === 0 ? 'DIRECT' : list.join('; ')
  if (single !== undefined) {
    const all = join(single)
    return { http: all, https: all, ws: all, wss: all, ftp: all, other: all }
  }
  const pick = (...keys: string[]): string => join(keys.map((key) => lists[key]).find((list) => list !== undefined && list.length > 0))
  return {
    http: pick('http', 'socks'),
    https: pick('https', 'socks'),
    ws: pick('socks', 'https', 'http'),
    wss: pick('socks', 'https', 'http'),
    ftp: pick('ftp', 'socks'),
    other: pick('socks')
  }
}
