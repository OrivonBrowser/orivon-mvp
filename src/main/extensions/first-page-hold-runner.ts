// The holds of this browser (./first-page-hold.ts for a page's parts, ./list-fetch-hold.ts for the blocker's own
// fetches), armed from the profile's registry and the bundled list, and put ahead of the default session's requests.
// Tied to Electron.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, type OnBeforeRequestListenerDetails, type Session } from 'electron'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { createFirstPageHold, FIRST_PAGE_HOLD_LIMIT_MS } from './first-page-hold.js'
import { createListFetchHold, LIST_FETCH_LIMIT_MS, type ListFetchHold } from './list-fetch-hold.js'
import { parseShippedExtensions, type ShippedExtension } from './package-extensions.js'
import type { InstalledExtension } from './registry.js'
import { readRegistry } from './registry-runner.js'

export const firstPageHold = createFirstPageHold({ limitMs: FIRST_PAGE_HOLD_LIMIT_MS, warn: (message) => { console.warn(message) } })

/** A request a web page makes for one of its parts: not its document, and not an extension's own. Orivon's pages are in
 * a session of their own. The page's address is not asked: its first parts are requested while the tab still says the
 * address it showed before. */
function isPagePart (details: OnBeforeRequestListenerDetails): boolean {
  if (details.resourceType === 'mainFrame' || !/^(https?|wss?):/.test(details.url)) return false
  const contents = details.webContents
  if (contents === undefined || contents.isDestroyed()) return false
  return !contents.getURL().startsWith('chrome-extension:')
}

type Blocker = ShippedExtension & { readonly readyWhenListening: string }

function blockers (dir: string): Blocker[] {
  try {
    return parseShippedExtensions(readFileSync(join(dir, 'bundled-extensions.json'), 'utf8'), dir, () => {})
      .filter((extension): extension is Blocker => extension.readyWhenListening !== undefined)
  } catch {
    return []
  }
}

/** The folder `entry` loads the blocker `item` from: the application's own for a copy it carries, the profile's for the same file added by its package's site. Undefined when `entry` is not that blocker. */
function folderOf (item: Blocker, entry: InstalledExtension): string | undefined {
  if (entry.source.kind === 'bundled') return entry.source.folder === item.folder ? item.path : undefined
  if (entry.source.kind !== 'site') return undefined
  return entry.source.declarationId === item.declaration && entry.source.hash === item.sha256 ? entry.path : undefined
}

/** Told of every web page of `target` that loads whole. A page under any scheme counts, an integration's own among them; Orivon's pages, the new tab's in this session, do not. */
function listFetchHoldFor (target: Session): ListFetchHold {
  const hold = createListFetchHold(LIST_FETCH_LIMIT_MS)
  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() !== 'window') return
    contents.on('did-finish-load', () => { if (contents.session === target && !/^(about|data|chrome[a-z-]*|orivon[a-z-]*):/.test(contents.getURL())) hold.pageWhole() })
  })
  return hold
}

/** A fetch an extension in `blockers` makes of a server, from one of its own pages. */
function isOwnFetch (details: OnBeforeRequestListenerDetails, blockers: ReadonlySet<string>): boolean {
  const contents = details.webContents
  if (!/^https?:/.test(details.url) || contents === undefined || contents.isDestroyed()) return false
  const page = contents.getURL()
  return [...blockers].some((origin) => page.startsWith(origin))
}

/**
 * Before the first extension loads: arms the hold for each blocker the build lists that this start loads, one switched off
 * among them never. A new profile is given its blocker while the start runs, by the install of the package that carries it:
 * the answer is told of each extension about to be loaded, and arms the hold for a blocker among them.
 */
export function armFirstPageHold (target: Session, userDataPath: string, dir: string, newProfile: boolean): (entry: InstalledExtension) => void {
  const listed = blockers(dir)
  const expected = new Set<string>()
  const expect = (entry: InstalledExtension): void => {
    if (!entry.enabled) return
    for (const item of listed) {
      const folder = folderOf(item, entry)
      if (folder === undefined) continue
      expected.add(folder)
      firstPageHold.expect(folder, item.readyWhenListening)
    }
  }
  for (const entry of readRegistry(userDataPath)) expect(entry)
  if (listed.length === 0 || (expected.size === 0 && !newProfile)) return () => {}
  const loaded = new Set<string>()
  target.extensions.on('extension-loaded', (_event, extension) => {
    if (expected.has(extension.path)) loaded.add(`chrome-extension://${extension.id}/`)
    firstPageHold.loaded(extension.path, extension.id)
  })
  const lists = listFetchHoldFor(target)
  // An unload releases nothing: the first start reloads the blocker while it is still reading its lists.
  webRequestOwnerFor(target).holdBeforeRequest((details) => {
    if (isOwnFetch(details, loaded)) return lists.wait()
    return isPagePart(details) ? firstPageHold.wait() : undefined
  })
  return expect
}
