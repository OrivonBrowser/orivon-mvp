// The name a folder on the person's computer is served under while it is installed as an integration. `.invalid` is reserved by RFC 6761 and never
// resolves, so no site can be published there and no resolver can route it. It is kept apart from `orivon.invalid` (`reserved-origin.ts`), which the
// browser treats as its own built-in files: a folder is the developer's own code, never the browser's.

/** The name every unpacked origin lies under. */
export const UNPACKED_HOST = 'unpacked.invalid'

/** The longest a host label may be (RFC 1035), the hash digits a slug ends in, and what is left of the label for the folder's name once the hyphen before the hash is counted. */
const MAX_LABEL = 63
const HASH_CHARS = 8
const MAX_NAME = MAX_LABEL - HASH_CHARS - 1
const FALLBACK_NAME = 'folder'

const SLUG = new RegExp(`^[a-z0-9](?:[a-z0-9-]{0,${String(MAX_NAME - 2)}}[a-z0-9])?-[0-9a-f]{${String(HASH_CHARS)}}$`)

/** The folder's own name, lower-cased and cut to what a host label holds: runs of anything else become one hyphen, and none starts or ends the name. */
function nameOf (realPath: string): string {
  const base = realPath.split(/[\\/]+/).filter((part) => part !== '').pop() ?? ''
  const label = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, MAX_NAME).replace(/-+$/, '')
  return label === '' ? FALLBACK_NAME : label
}

/**
 * The label a folder is served under: its name, then the first eight hex digits of the sha256 of its real path (handed in, as hashing is the caller's).
 * Two folders of one name never share an origin, and a folder that moves is a new one, because what is installed from a place is not what is installed from another.
 */
export function slugOf (realPath: string, sha256hex: string): string {
  if (!/^[0-9a-fA-F]{64}$/.test(sha256hex)) throw new TypeError('the hash of a folder is sixty-four hex digits')
  return `${nameOf(realPath)}-${sha256hex.slice(0, HASH_CHARS).toLowerCase()}`
}

/** The origin a folder with this slug is served at. Throws for a text `slugOf` could not have made, so no other host is ever built under the name. */
export function unpackedOrigin (slug: string): string {
  if (!SLUG.test(slug)) throw new TypeError('not the slug of a folder')
  return `https://${slug}.${UNPACKED_HOST}`
}

/**
 * Whether `origin` lies under the unpacked name, at any depth: a refusal asks this, so every spelling of a name under it is caught, and the name alone is not a folder.
 * A trailing dot and letter case do not change the host.
 */
export function isUnpackedOrigin (origin: string): boolean {
  let host: string
  try {
    host = new URL(origin).hostname.toLowerCase().replace(/\.$/, '')
  } catch {
    return false
  }
  return host.endsWith(`.${UNPACKED_HOST}`)
}

/**
 * Whether `host` is exactly a host `unpackedOrigin` makes: one label of the shape `slugOf` writes (a folder's name and eight hex digits) under the unpacked name. The report
 * asks this to keep such a host whole, so a name that only lies under the unpacked name, or whose label is not a slug, is not one. A trailing dot and letter case do not change it.
 */
export function isUnpackedHost (host: string): boolean {
  const name = host.toLowerCase().replace(/\.$/, '')
  const suffix = `.${UNPACKED_HOST}`
  return name.endsWith(suffix) && SLUG.test(name.slice(0, -suffix.length))
}
