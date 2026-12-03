// What a new profile starts with: the bookmarks of its bar and the browser extensions it adds. This file
// only describes them and reads their files; the stores that keep them seed themselves from it.
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { BookmarkTreeInput } from '../browsing/bookmark-types.js'

export const DEFAULT_PROFILE_ENV = 'ORIVON_DEFAULT_PROFILE'

/** `off` skips every seed, so a profile starts blank; anything else, and no value, seeds. */
export function defaultProfileOn (env: NodeJS.ProcessEnv): boolean {
  return env[DEFAULT_PROFILE_ENV] !== 'off'
}

/** The files a run of the browser leaves in a profile: the history opened by every ordinary launch, the bookmarks and
 * the extensions registry. `settings.json` is not one: a folder holding only it was never run. */
export const PROFILE_FILES = ['history.db', 'bookmarks.json', join('extensions', 'registry.json')] as const

/** Whether the browser has never run on this profile folder. A file that exists counts however little it holds, so a
 * profile with no bookmarks or extensions, or with a damaged registry, is not new. */
export function isNewProfile (dir: string, exists: (path: string) => boolean = existsSync): boolean {
  return !PROFILE_FILES.some((file) => exists(join(dir, file)))
}

/** Where the default profile's files are: beside the app in a package, in the repository's `resources/` otherwise.
 * `moduleDir` is the folder of the bundled main process, `out/main/`, two levels under the repository root. */
export function defaultProfileDir (where: { packaged: boolean, resourcesPath: string, moduleDir: string }): string {
  return where.packaged ? join(where.resourcesPath, 'default-profile') : resolve(where.moduleDir, '../../resources/default-profile')
}

export interface DefaultBookmark {
  title: string
  url: string
  /** A file in `bookmark-icons/` of the default profile's folder. */
  icon: string
}

/** The bar of a new profile, in order. The store keeps each address as it keeps a starred page's: an `ipfs://` name
 * at the origin it is served at (`ipfs://vitalik.eth` is `https://vitalik.eth/`), which is the URL its tab shows. */
export const DEFAULT_BOOKMARKS: readonly DefaultBookmark[] = [
  { title: 'Uniswap', url: 'https://app.uniswap.org', icon: 'uniswap.png' },
  { title: 'James Carnley', url: 'ipfs://jamescarnley.eth/', icon: 'jamescarnley.png' },
  { title: 'ENS Interviews', url: 'ipfs://ensinterviews.eth/', icon: 'ensinterviews.png' },
  { title: 'Web3 Compass', url: 'https://web3compass.net', icon: 'web3compass.png' },
  { title: 'Vitalik Buterin', url: 'ipfs://vitalik.eth', icon: 'vitalik.png' }
]

/** An icon is stored as a `data:` URL, as every bookmark's is. A file that cannot be read gives no icon: the
 * bookmark still goes in, and the bar then asks for the site's own. */
async function iconOf (dir: string, file: string): Promise<string | null> {
  try {
    return `data:image/png;base64,${(await readFile(join(dir, 'bookmark-icons', file))).toString('base64')}`
  } catch {
    return null
  }
}

export async function defaultBookmarks (dir: string): Promise<BookmarkTreeInput[]> {
  return Promise.all(DEFAULT_BOOKMARKS.map(async (entry): Promise<BookmarkTreeInput> => ({
    kind: 'url', title: entry.title, url: entry.url, favicon: await iconOf(dir, entry.icon)
  })))
}

/** An extension a new profile adds: a declaration of a package that carries a browser extension in its own files, and whether its icon starts in the toolbar. The package says what the extension is and where its files are (`../extensions/package-extensions.ts`). */
export interface DefaultExtension {
  readonly package: string
  readonly declaration: string
  readonly pinned: boolean
}

/** The extensions a new profile adds, in order, from the text of `default-extensions.json`. An entry that names no package and declaration is passed to `report` and left out; so is text that is not a list. */
export function parseDefaultExtensions (text: string, report: (problem: string) => void): DefaultExtension[] {
  let listed: unknown
  try {
    listed = JSON.parse(text)
  } catch (error) {
    report(`the default extensions list cannot be read: ${error instanceof Error ? error.message : String(error)}`)
    return []
  }
  if (!Array.isArray(listed)) {
    report('the default extensions list is not an array')
    return []
  }
  const found: DefaultExtension[] = []
  for (const entry of listed as unknown[]) {
    const item = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>
    const carrier = item['package']
    const { declaration, pinned } = item
    if (typeof carrier !== 'string' || typeof declaration !== 'string') {
      report('a default extensions entry names no package and declaration')
      continue
    }
    found.push({ package: carrier, declaration, pinned: pinned === true })
  }
  return found
}

/** The extensions a new profile adds, read from `default-extensions.json` in the default profile's folder. A list that cannot be read is passed to `report` and gives none. Never throws. */
export async function defaultExtensions (dir: string, report: (problem: string) => void): Promise<DefaultExtension[]> {
  try {
    return parseDefaultExtensions(await readFile(join(dir, 'default-extensions.json'), 'utf8'), report)
  } catch (error) {
    report(`the default extensions list cannot be read: ${error instanceof Error ? error.message : String(error)}`)
    return []
  }
}
