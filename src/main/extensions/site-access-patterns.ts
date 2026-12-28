// The match-pattern arithmetic behind an extension's site-access list: what a person types as a site
// becomes one pattern, and a pattern an extension declares is cut down to the part a listed site covers.
// Pure: no electron, no I/O. The grammar is the one extension-host-patterns.ts matches with.
import { matchesHostPattern } from '../../broker/policy/extension-host-patterns.js'
import { isSuffixWildcard } from '../../broker/policy/extension-permission-words.js'
import type { ExtensionPrefs } from './extension-prefs.js'

/** How many sites one extension's list holds. */
export const MAX_SITES = 100

interface Parsed {
  readonly all: boolean
  readonly scheme: string
  readonly host: string
  readonly path: string
}

const PATTERN_SHAPE = /^(\*|[a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/]*)(\/.*)$/
const LABEL = /^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?$/
const MAX_INPUT_LENGTH = 2048

/** Every scheme `<all_urls>` covers, and the two a `*` scheme covers. */
const ALL_URL_SCHEMES: readonly string[] = ['http', 'https', 'ftp']
const WILDCARD_SCHEMES: readonly string[] = ['http', 'https']

function parse (pattern: string): Parsed | undefined {
  if (pattern === '<all_urls>') return { all: true, scheme: '*', host: '*', path: '/*' }
  const match = PATTERN_SHAPE.exec(pattern)
  if (match === null) return undefined
  return { all: false, scheme: (match[1] ?? '').toLowerCase(), host: (match[2] ?? '').toLowerCase(), path: match[3] ?? '' }
}

function schemesOf (pattern: Parsed): readonly string[] {
  if (pattern.all) return ALL_URL_SCHEMES
  return pattern.scheme === '*' ? WILDCARD_SCHEMES : [pattern.scheme]
}

function schemeIntersection (a: Parsed, b: Parsed): string | undefined {
  const inB = new Set(schemesOf(b))
  const shared = schemesOf(a).filter((scheme) => inB.has(scheme))
  if (shared.length === 0) return undefined
  return shared.length === 1 ? shared[0] : '*'
}

function wildcardSuffix (host: string): string | undefined {
  return host.startsWith('*.') ? host.slice(2) : undefined
}

function isWithin (host: string, suffix: string): boolean {
  return host === suffix || host.endsWith(`.${suffix}`)
}

function hostIntersection (a: string, b: string): string | undefined {
  if (a === '*') return b
  if (b === '*') return a
  const suffixA = wildcardSuffix(a)
  const suffixB = wildcardSuffix(b)
  if (suffixA === undefined && suffixB === undefined) return a === b ? a : undefined
  if (suffixA !== undefined && suffixB !== undefined) {
    if (isWithin(suffixA, suffixB)) return a
    return isWithin(suffixB, suffixA) ? b : undefined
  }
  const [wild, exact] = suffixA === undefined ? [suffixB as string, a] : [suffixA, b]
  return isWithin(exact, wild) ? exact : undefined
}

function isPrefixGlob (path: string): boolean {
  return path.endsWith('*') && !path.slice(0, -1).includes('*')
}

/** True when every path `inner` matches, `outer` matches too, as far as a plain prefix glob can show. */
function pathCovers (outer: string, inner: string): boolean {
  return outer === inner || (isPrefixGlob(outer) && inner.startsWith(outer.slice(0, -1)))
}

/** Whether the path glob `glob` matches the plain path `path`, through the matcher the host-access checks use. */
function globMatches (glob: string, path: string): boolean {
  return matchesHostPattern(`https://site.test${glob}`, `https://site.test${path}`)
}

/** The narrower of two path globs when one covers the other, or the exact path one of them is. A pair with
 * inner wildcards and no cover between them has no single-glob intersection, so it leaves nothing: the
 * extension then holds less than the person allowed, never more. */
function pathIntersection (a: string, b: string): string | undefined {
  if (pathCovers(a, b)) return b
  if (pathCovers(b, a)) return a
  if (!a.includes('*') && globMatches(b, a)) return a
  if (!b.includes('*') && globMatches(a, b)) return b
  return undefined
}

/** The one pattern matching exactly the URLs both match, or undefined when there are none or no single pattern says it. */
export function intersectPatterns (a: string, b: string): string | undefined {
  const left = parse(a)
  const right = parse(b)
  if (left === undefined || right === undefined) return undefined
  if (left.all && right.all) return '<all_urls>'
  const scheme = schemeIntersection(left, right)
  const host = hostIntersection(left.host, right.host)
  const path = pathIntersection(left.path, right.path)
  if (scheme === undefined || host === undefined || path === undefined) return undefined
  return `${scheme}://${host}${path}`
}

/** What `patterns` leave once cut down to the listed `sites`: each pattern's intersection with each site, once. */
export function limitPatterns (patterns: readonly string[], sites: readonly string[]): string[] {
  const limited = new Set<string>()
  for (const pattern of patterns) {
    for (const site of sites) {
      const shared = intersectPatterns(pattern, site)
      if (shared !== undefined) limited.add(shared)
    }
  }
  return [...limited]
}

function validHost (host: string): boolean {
  const name = host.startsWith('*.') ? host.slice(2) : host
  if (isSuffixWildcard(host)) return false
  return name !== '' && name.length <= 253 && name.split('.').every((label) => label.length <= 63 && LABEL.test(label))
}

/**
 * A site as a person types it, as the one match pattern it means: a host name (`example.com`, one site; `*.example.com`
 * or `[*.]example.com`, the site and its subdomains), a pasted address (its site, whatever page it names), or a
 * pattern. Only http and https sites are listed. Anything wider than one named site (a wildcard over a top-level name such as `*.com` included), a port, an address that is not
 * a host name, or a scheme an extension may not reach is refused.
 */
export function normalizeSite (input: string): string | undefined {
  const text = input.trim()
  if (text === '' || text.length > MAX_INPUT_LENGTH || /\s/.test(text)) return undefined
  const full = /^([a-zA-Z*][a-zA-Z0-9+.-]*):\/\/([^/]*)(\/.*)?$/.exec(text)
  let scheme = '*'
  let host: string
  let path: string
  if (full !== null) {
    scheme = (full[1] ?? '').toLowerCase()
    host = (full[2] ?? '').toLowerCase()
    path = full[3] ?? ''
  } else {
    const bare = text.replace(/^\[\*\.\]/, '*.')
    const slash = bare.indexOf('/')
    host = (slash < 0 ? bare : bare.slice(0, slash)).toLowerCase()
    path = slash < 0 ? '' : bare.slice(slash)
  }
  if (scheme !== '*' && scheme !== 'http' && scheme !== 'https') return undefined
  if (!validHost(host)) return undefined
  return `${scheme}://${host}${path.includes('*') ? path : '/*'}`
}

/** A listed site in the words the details page shows: `example.com`, `example.com and its subdomains`, or the address when it names a scheme or a path. */
export function siteLabel (pattern: string): string {
  const parsed = parse(pattern)
  if (parsed === undefined) return pattern
  const suffix = wildcardSuffix(parsed.host)
  const name = suffix === undefined ? parsed.host : `${suffix} and its subdomains`
  const where = parsed.path === '/*' ? '' : parsed.path
  return parsed.scheme === '*' ? `${name}${where}` : `${parsed.scheme}://${name}${where}`
}

/**
 * The sites an extension is limited to, or undefined when it is not limited. "On click" is not offered, since the
 * library cannot grant a clicked tab's site, so a stored "click" limits like the list: it can only narrow what an
 * extension reaches, never widen it. A stored entry that is no site is dropped, which can only narrow it further.
 */
export function siteLimitOf (siteAccess: ExtensionPrefs['siteAccess']): readonly string[] | undefined {
  if (siteAccess.mode === 'all') return undefined
  const sites = new Set<string>()
  for (const stored of siteAccess.sites) {
    const site = normalizeSite(stored)
    if (site !== undefined && sites.size < MAX_SITES) sites.add(site)
  }
  return [...sites]
}
