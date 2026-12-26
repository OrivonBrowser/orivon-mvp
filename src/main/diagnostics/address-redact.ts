// What a report's log says of an address: the scheme and the kind of site, never the site's name, its path, query or fragment,
// which name the page a person was on and can hold a token; and what the log itself says of a page that failed to load. Pure.
import { INTERNAL_SCHEME } from '../pages/internal-pages.js'
import { SHELL_SCHEME } from '../shell/shell-session.js'
import { MASK } from '../../protocols/servers/endpoint-mask.js'
import { isUnpackedHost } from '../../integrations/unpacked-origin.js'

/** What an address is called by: at most 32 characters, so a long run of letters and dots cannot make a search quadratic. */
const SCHEME = '[A-Za-z][A-Za-z0-9+.-]{0,31}'
/**
 * What follows `scheme://`, up to a space or a quote. An apostrophe is legal in a path and in credentials, so there it ends the
 * address only when nothing but punctuation follows it, as a closing quote's does; a host has none, so one after it always does (`https://a.example's page`).
 */
const LEGAL = '(?:[^\\s\'"<>`]|\'(?!(?:[,;:.!)\\]}]{0,8}(?:[\\s"<>`]|$)|,\')))'
const BODY = `(?=[^\\s'"<>\`])(?:[^\\s"<>\`/?#]*@)?[^\\s'"<>\`/?#]*(?:[/?#]${LEGAL}*)?`
const ADDRESS = new RegExp(`(?<![A-Za-z0-9+.-])(${SCHEME})://(${BODY})`, 'g')

const CLOSER_OF: Readonly<Record<string, string>> = { ')': '(', ']': '[', '}': '{' }

/** The pages Orivon draws itself: their host names are page names, never a site the person visited. */
const OWN_SCHEMES: ReadonlySet<string> = new Set([INTERNAL_SCHEME, SHELL_SCHEME])

/** A name this computer answers for, kept whole with its port: which local service failed is what a report is read for. */
const LOOPBACK = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i
const ADDRESS_LITERAL = /^(?:\d{1,3}(?:\.\d{1,3}){3}|\[.*\])$/
/** What may stand as the last label of a host and be kept: short and made of a name's characters, so `.eth` and `.com` stay and a content identifier or a key does not. A domain found for a proxy stays whatever its length (`isFoundHost`). */
const KIND_LABEL = /^[A-Za-z][A-Za-z0-9-]{0,23}$/

/** The declaration id a log line writes after an integration's origin (`integration:<origin>#<id>`), the shape the broker's principal allows. */
const ENTRY = /^#[a-z0-9][a-z0-9._-]{0,63}$/

const count = (text: string, char: string): number => text.split(char).length - 1

/** The sentence's punctuation, or a bracket that closes none opened inside the address, at the end of what the pattern took: `(https://a.example/x)` ends before its `)`, and `http://[::1]` keeps its `]`. */
function trailing (body: string): string {
  let end = body.length
  while (end > 0) {
    const last = body.charAt(end - 1)
    const opener = CLOSER_OF[last]
    const closesNothing = opener !== undefined && count(body.slice(0, end), last) > count(body.slice(0, end), opener)
    if (!',.;:!?'.includes(last) && !closesNothing) break
    end--
  }
  return body.slice(end)
}

/** The host and port of an authority, without the credentials. */
function hostAndPort (authority: string): { host: string, port: string } {
  const hostPort = authority.slice(authority.lastIndexOf('@') + 1)
  const bracketed = /^(\[[^\]]*\])(?::(\d*))?$/.exec(hostPort)
  if (bracketed !== null) return { host: bracketed[1] ?? '', port: bracketed[2] ?? '' }
  const colon = hostPort.lastIndexOf(':')
  return colon !== -1 && /^\d*$/.test(hostPort.slice(colon + 1)) ? { host: hostPort.slice(0, colon), port: hostPort.slice(colon + 1) } : { host: hostPort, port: '' }
}

/**
 * What stands for the site: nothing for a file, whose host is a share's server or the `~` a home directory became; this computer's own host as it is, one of Orivon's own pages by its name,
 * the host a folder is served at while a developer has it loaded as an integration (`https://<folder name>-<eight digits>.unpacked.invalid`), which names a folder on this computer and no site
 * anyone visited, and is the name the Unpacked card shows, so a line of a report can be matched to the folder it is about (the path after it is cut as any is; the one thing kept after it is the
 * `#<id>` of an integration's principal, which the developer wrote in the folder's manifest, so a line says which of the folder's integrations it is about: `keptEntry`),
 * otherwise `••••` with the last label of the name (`••••.eth`), or `••••` alone for an address, a single label such as a content identifier, and a last label that is no kind. A name under a
 * domain found for a proxy keeps that domain, which the report's own lines already name, even when it is longer than a kind of site is: the hidden part is the name before it, which can be a key.
 */
function shownSite (scheme: string, authority: string, isFoundHost: (host: string) => boolean): string {
  if (scheme.toLowerCase() === 'file') return ''
  const { host, port } = hostAndPort(authority)
  if (host === '') return ''
  if (LOOPBACK.test(host)) return port === '' ? host : `${host}:${port}`
  if (OWN_SCHEMES.has(scheme.toLowerCase())) return host
  if (scheme.toLowerCase() === 'https' && isUnpackedHost(host)) return host.toLowerCase().replace(/\.$/, '')
  if (ADDRESS_LITERAL.test(host)) return MASK
  const labels = host.split('.')
  const last = labels.at(-1) ?? ''
  if (labels.length > 1 && KIND_LABEL.test(last)) return `${MASK}.${last}`
  const named = host.replace(/\.$/, '').split('.')
  return named.length > 1 && isFoundHost(host) ? `${MASK}.${named.at(-1) ?? ''}` : MASK
}

/** The `#<id>` that follows the host of a folder loaded as an integration, when that is all that follows it: the entry of the folder's manifest a line is about. Nothing else of what follows a host is kept. */
function keptEntry (scheme: string, authority: string, rest: string): string {
  return scheme.toLowerCase() === 'https' && ENTRY.test(rest) && isUnpackedHost(hostAndPort(authority).host) ? rest : ''
}

/** The host a system error names after its code, written without a scheme: `getaddrinfo ENOTFOUND bank.example`, `connect ECONNREFUSED 203.0.113.9:443`, and a DNS query's (`queryTxt ENODATA _dnslink.bank.example`, which Node's resolver throws for a DNSLink look). The next word must read as a host or an address (a dot, a colon or a bracket in it), so `read ECONNRESET at` loses nothing. */
const SYSTEM_ERROR_HOST = /\b(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENODATA|ESERVFAIL|EREFUSED|ETIMEOUT)(\s+)((?=[^\s'"<>`,;]*[.:[])[^\s'"<>`,;]+)/g

/**
 * `text` with every `scheme://` address cut to its scheme and the kind of its site: `https://example.org/a?b=1` is
 * `https://••••.org/••••`, an address under a domain found for a proxy is `http://••••.tunnelled/••••`, and a file address, which has no site, is
 * `file:///••••`. Credentials, port, path, query and fragment are gone, except a loopback address's host and port. An address
 * with nothing after its site is cut the same way, and one already cut is left as it is, so a second pass changes nothing. A
 * name or path that is not written as an address is not found, but for the host a system error names after its code (`getaddrinfo ENOTFOUND bank.example`), which is cut as an address's is: a bare host
 * anywhere else in a line cannot be told from a file name.
 */
export function redactAddresses (text: string, isFoundHost: (host: string) => boolean = () => false): string {
  return cutErrorHosts(text.replace(ADDRESS, (_whole: string, scheme: string, body: string) => {
    const tail = trailing(body)
    const address = body.slice(0, body.length - tail.length)
    const end = address.search(/[/?#]/)
    const rest = end === -1 ? '' : address.slice(end)
    const authority = end === -1 ? address : address.slice(0, end)
    const site = shownSite(scheme, authority, isFoundHost)
    const entry = keptEntry(scheme, authority, rest)
    return `${scheme}://${site}${entry !== '' ? entry : rest === '' || rest === '/' ? rest : `/${MASK}`}${tail}`
  }), isFoundHost)
}

/** `text` with the host a system error names after its code cut as an address's is: the kind of site, or nothing for an address, and this computer's own host kept with its port. */
function cutErrorHosts (text: string, isFoundHost: (host: string) => boolean): string {
  return text.replace(SYSTEM_ERROR_HOST, (_whole: string, code: string, space: string, body: string) => {
    const tail = trailing(body)
    return `${code}${space}${shownSite('net', body.slice(0, body.length - tail.length), isFoundHost)}${tail}`
  })
}

/** Where a load's failure names its address: Electron's own line, a rejected load's message, and that error object's `url`. */
const FAILED_LOAD = new RegExp(`(Failed to load URL: |loading '|\\burl: ')(${SCHEME}://${BODY})`, 'g')

/** `scheme://host[:port]` of an address: never a path, query, fragment or user name. */
function siteOnly (address: string): string {
  try {
    const { protocol, host } = new URL(address)
    return `${protocol}//${host}`
  } catch {
    return '(unreadable address)'
  }
}

/** `text` with the address of a page that failed to load cut to its site, or to nothing in a private session: the log stays on this computer for two runs. */
export function cutFailedLoads (text: string, isPrivate: boolean): string {
  return text.replace(FAILED_LOAD, (_whole: string, lead: string, address: string) => `${lead}${isPrivate ? '(private window)' : siteOnly(address)}`)
}
