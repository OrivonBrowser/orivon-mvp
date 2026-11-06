// The shell's own pages (Settings, History, ...): which there are, and how a
// URL names one. Pure: no Electron, no Node.

export const INTERNAL_SCHEME = 'orivon'

/** The session internal pages run in: named without `persist:`, so it lives in memory. */
export const INTERNAL_PARTITION = 'orivon-internal'

export const INTERNAL_PAGES = [
  'about',
  'bookmarks',
  'downloads',
  'history',
  'import',
  'private',
  'profiles',
  'reader',
  'report',
  'settings',
  'tasks',
  'wallet'
] as const
export type InternalPageId = (typeof INTERNAL_PAGES)[number]

export function isInternalPageId (value: unknown): value is InternalPageId {
  return typeof value === 'string' && (INTERNAL_PAGES as readonly string[]).includes(value)
}

export interface InternalAddress {
  readonly page: InternalPageId
  /** Path, query and hash after the page name, `/` when there are none. */
  readonly path: string
}

const INTEGRATIONS_PATH = '/integrations'
const EXTENSIONS_PATH = `${INTEGRATIONS_PATH}/type/extension`

/** The place `rest` names under `base`; a bare `/` is the place `base` itself. */
const under = (base: string, rest: string): string => `${base}${rest === '/' ? '' : rest}`

/** Where a name that is a place inside a page lives: `orivon://integrations/<rest>` is the Integrations section of Settings, and `orivon://extensions/<rest>` the Extensions view in it. */
export const MOVED_PAGES: Readonly<Record<string, { readonly page: InternalPageId, readonly path: string }>> = {
  extensions: { page: 'settings', path: EXTENSIONS_PATH },
  integrations: { page: 'settings', path: INTEGRATIONS_PATH }
}

/** The path inside Settings of the Extensions view, or of the place under it that `rest` names (`/details?id=<id>`, `/shortcuts`). */
export function extensionsPath (rest = '/'): string {
  return under(EXTENSIONS_PATH, rest)
}

/** `orivon://<name>/<rest>` for a name in `MOVED_PAGES`, answered as the place it moved to; null for any other name. */
export function movedAddress (name: string, rest: string): InternalAddress | null {
  const moved = Object.hasOwn(MOVED_PAGES, name) ? MOVED_PAGES[name] : undefined
  return moved === undefined ? null : { page: moved.page, path: under(moved.path, rest) }
}

/** Reads `orivon://<page>[/path]`, however the person capitalised or spaced
 * it; a page that moved (`MOVED_PAGES`) is answered as the place it moved to.
 * Anything else is null: another scheme, a page that does not exist, or
 * an address with a user, a password or a port, which no internal page has. */
export function parseInternalUrl (input: string): InternalAddress | null {
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    return null
  }
  if (url.protocol !== `${INTERNAL_SCHEME}:`) return null
  if (url.username !== '' || url.password !== '' || url.port !== '') return null
  const name = url.hostname.toLowerCase()
  // Not a scheme the URL parser treats as special, so a bare address has no path at all.
  const rest = `${url.pathname === '' ? '/' : url.pathname}${url.search}${url.hash}`
  if (!isInternalPageId(name)) return movedAddress(name, rest)
  return { page: name, path: rest }
}

/** The URL of a page, and of a place inside it. */
export function internalUrl (page: InternalPageId, path = '/'): string {
  return `${INTERNAL_SCHEME}://${page}${path.startsWith('/') ? path : `/${path}`}`
}
