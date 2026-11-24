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
  'package-gui',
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

/** The pages served under another place's name: `orivon://integrations/GUI/<name>` is the page of a package, while every other path of `integrations` is Settings (`MOVED_PAGES`). */
const PAGE_HOSTS: Readonly<Partial<Record<InternalPageId, string>>> = { 'package-gui': 'integrations' }
const GUI_HOST = 'integrations'
const GUI_ROOT = '/GUI'
/** One place under `/GUI`: the name of a package, as the address wrote it. Whether it is a package name is the page's to say. */
const GUI_PATH = /^\/gui\/([^/]{1,512})\/?$/i
const GUI_PAGE = /^\/gui(\/.*)?$/i

/** The packages whose page is one the browser already has: their `orivon://integrations/GUI/<name>` opens that page in its place. */
export const BUILTIN_GUI_PLACES: Readonly<Record<string, InternalAddress>> = {
  'orivon.wallet': { page: 'wallet', path: '/' },
  'orivon.agent': { page: 'settings', path: '/integrations/type/ai-agent' },
  'orivon.ublock': { page: 'settings', path: '/integrations/type/extension/details?id=fkgkibajhfbepljeaefdnfnegdcjomkh' }
}

/** The host an address of `page` carries: the page's own name unless it is served under another place's. */
export function hostOf (page: string): string {
  return Object.hasOwn(PAGE_HOSTS, page) ? PAGE_HOSTS[page as InternalPageId] ?? page : page
}

/** Whether a page is served at `host`: a page that has its name, or the place that serves another page. Assets are served under each. */
export function isPageHost (host: string): boolean {
  return (isInternalPageId(host) && !Object.hasOwn(PAGE_HOSTS, host)) || Object.values(PAGE_HOSTS).includes(host)
}

/** The page an address of `host` and `pathname` is served as, or undefined when none is: `/GUI` and what is under it at `integrations`, any path at the page of that name. */
export function pageAt (host: string, pathname: string): InternalPageId | undefined {
  if (host === GUI_HOST) return GUI_PAGE.test(pathname) ? 'package-gui' : undefined
  return isInternalPageId(host) && !Object.hasOwn(PAGE_HOSTS, host) ? host : undefined
}

/** The package name the address of the package page carries, as the address wrote it, or undefined for any other address. Whether it is a package name is the reader's to say. */
export function guiNameOf (address: string): string | undefined {
  try {
    const shown = new URL(address)
    const name = shown.protocol === `${INTERNAL_SCHEME}:` && shown.hostname === GUI_HOST ? GUI_PATH.exec(shown.pathname)?.[1] : undefined
    return name === undefined ? undefined : decodeURIComponent(name)
  } catch {
    return undefined
  }
}

/** The place `/GUI/<name>` names: the page that already shows a built-in package, else the package page. Null for any other path. */
function guiAddress (pathname: string): InternalAddress | null {
  const name = GUI_PATH.exec(pathname)?.[1]
  if (name === undefined) return null
  return Object.hasOwn(BUILTIN_GUI_PLACES, name) ? BUILTIN_GUI_PLACES[name] ?? null : { page: 'package-gui', path: `${GUI_ROOT}/${name}` }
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

/** The path inside Settings of the page of one integration, by its registry id (`<origin>#<id>`). */
export function integrationEntryPath (id: string): string {
  return `${INTEGRATIONS_PATH}/entry/${encodeURIComponent(id)}`
}

/**
 * `orivon://<name>/<rest>` for a name in `MOVED_PAGES`, answered as the place it moved to; null for any other name. `/GUI/<name>` of `integrations` is the exception, answered here so that every caller
 * (the address bar, a link a page carries, an `orvint://` address) gets the package's page and never Settings: it is the page of the package, or the page a built-in package already has.
 */
export function movedAddress (name: string, rest: string): InternalAddress | null {
  const gui = name === GUI_HOST ? guiAddress(rest.split(/[?#]/u, 1)[0] ?? '') : null
  if (gui !== null) return gui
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
  if (!isInternalPageId(name) || Object.hasOwn(PAGE_HOSTS, name)) return movedAddress(name, rest)
  return { page: name, path: rest }
}

/** The URL of a page, and of a place inside it. A page served under another place's name has only its own place: any other path is its root. */
export function internalUrl (page: InternalPageId, path = '/'): string {
  const rooted = path.startsWith('/') ? path : `/${path}`
  const own = !Object.hasOwn(PAGE_HOSTS, page) || GUI_PAGE.test(rooted)
  return `${INTERNAL_SCHEME}://${hostOf(page)}${own ? rooted : `${GUI_ROOT}/`}`
}

/** Where `page` at `path` really is: a place a name stands for (a built-in package's page) answered as that place, else as asked. */
export function canonicalAddress (page: InternalPageId, path = '/'): InternalAddress {
  return parseInternalUrl(internalUrl(page, path)) ?? { page, path }
}
