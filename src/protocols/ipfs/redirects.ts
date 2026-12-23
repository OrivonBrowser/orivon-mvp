// The `_redirects` file of a site with an origin of its own (specs.ipfs.tech, Web Redirects File): parsed as its
// reference parser reads it (ipfs/go-ipfs-redirects-file), and matched against a path the site does not have.
// Pure: unixfs.ts reads the file and opens what a rule names.

/** The most bytes the file may hold; a larger one is an error, never a truncated read. */
export const MAX_REDIRECTS_BYTES = 64 * 1024

/** The longest destination a rule may build: a file of `:splat`s must not grow a long path into hundreds of megabytes. */
const MAX_TARGET = 16 * 1024

export const REDIRECTS_FILE = '_redirects'

const STATUSES = new Set([200, 301, 302, 303, 307, 308, 404, 410, 451])

/** A `to` that is a full address may only be one of these. */
const ADDRESS = /^(?:https?|ipfs|ipns):/i

export interface RedirectRule {
  readonly from: string
  readonly to: string
  readonly status: number
}

/** A rule that matched, with its placeholders filled in: `to` is percent-encoded where a value was put. */
export interface RedirectMatch {
  readonly to: string
  readonly status: number
}

/** Why the file, or a matched rule, cannot be used: the person is shown it with a 500, as the specification asks. */
export class RedirectsError extends Error {
  override readonly name = 'RedirectsError'
}

/** The pattern's segments and whether a final `*` takes the rest. One trailing slash is not part of a pattern. */
function patternOf (from: string): { segments: string[], splat: boolean } {
  const segments = from.replace(/\/$/, '').split('/')
  const splat = segments.at(-1) === '*'
  return { segments: splat ? segments.slice(0, -1) : segments, splat }
}

function parseLine (line: string): RedirectRule {
  const fields = line.split(/\s+/)
  if (fields.length < 2) throw new RedirectsError("missing 'to' path")
  if (fields.length > 3) throw new RedirectsError("a rule is written 'from to [status]'")
  const [from = '', to = '', status] = fields
  if (!from.startsWith('/')) throw new RedirectsError("'from' must begin with '/'")
  const stars = from.split('*').length - 1
  if (stars > 1) throw new RedirectsError("'from' can have at most one asterisk")
  if (stars === 1 && !from.endsWith('*')) throw new RedirectsError("'from' must end with its asterisk")
  const names = patternOf(from).segments.filter((segment) => segment.startsWith(':'))
  if (new Set(names).size !== names.length) throw new RedirectsError("'from' names one placeholder twice")
  if (!to.startsWith('/') && !(ADDRESS.test(to) && URL.canParse(to))) throw new RedirectsError("'to' must be a path, or an http, https, ipfs or ipns address")
  if (status === undefined) return { from, to, status: 301 }
  if (status.endsWith('!')) throw new RedirectsError('forced redirects are not supported')
  if (!/^\d{3}$/.test(status) || !STATUSES.has(Number(status))) throw new RedirectsError(`status ${status.slice(0, 16)} is not supported`)
  return { from, to, status: Number(status) }
}

/** Throws a RedirectsError naming the first line that does not read. */
export function parseRedirects (bytes: Uint8Array): RedirectRule[] {
  if (bytes.length > MAX_REDIRECTS_BYTES) throw new RedirectsError(`the file is larger than ${String(MAX_REDIRECTS_BYTES)} bytes`)
  const rules: RedirectRule[] = []
  for (const [index, raw] of new TextDecoder().decode(bytes).split('\n').entries()) {
    const line = raw.trim()
    if (line === '' || line.startsWith('#')) continue
    try {
      rules.push(parseLine(line))
    } catch (error) {
      throw new RedirectsError(`line ${String(index + 1)}: ${(error as Error).message}`)
    }
  }
  return rules
}

/** The first rule, in the file's order, that matches `path` (decoded, beginning with `/`). */
export function matchRedirect (rules: readonly RedirectRule[], path: string): RedirectMatch | undefined {
  const asked = path.replace(/\/$/, '').split('/')
  for (const rule of rules) {
    const { segments, splat } = patternOf(rule.from)
    if (splat ? asked.length <= segments.length : asked.length !== segments.length) continue
    const values = new Map<string, string>()
    const matches = segments.every((segment, i) => {
      if (!segment.startsWith(':')) return segment === asked[i]
      values.set(segment.slice(1), encodeURIComponent(asked[i] ?? ''))
      return true
    })
    if (!matches) continue
    if (splat && !values.has('splat')) values.set('splat', asked.slice(segments.length).map(encodeURIComponent).join('/'))
    const to = fill(rule.to, values)
    if (to.length > MAX_TARGET) throw new RedirectsError("a rule's 'to' is too long")
    return { to, status: rule.status }
  }
  return undefined
}

/** One pass, the longest name first, so a value is never read as a placeholder and `:a` never eats part of `:ab`. */
function fill (to: string, values: ReadonlyMap<string, string>): string {
  const names = [...values.keys()].filter((name) => name !== '').sort((a, b) => b.length - a.length)
  if (names.length === 0) return to
  const escaped = names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  let length = to.length
  return to.replace(new RegExp(`:(${escaped.join('|')})`, 'g'), (_whole, name: string) => {
    const value = values.get(name) ?? ''
    // Stops growing here; the caller refuses what is over.
    length += value.length
    return length > MAX_TARGET * 2 ? '' : value
  })
}

/**
 * The `Location` of a redirect. A `to` that is a path stays on this origin whatever was asked for: a value that
 * would make it begin `//`, which a browser reads as another host, loses the extra slashes. Only a `to` written as
 * a full address leaves the site.
 */
export function redirectLocation (to: string): string {
  try {
    if (!to.startsWith('/')) return new URL(to).href
    const url = new URL(to.replace(/^[/\\]+/, '/'), 'https://site.invalid')
    return `${url.pathname.replace(/^\/{2,}/, '/')}${url.search}${url.hash}`
  } catch {
    throw new RedirectsError("a rule's 'to' does not read as an address")
  }
}
