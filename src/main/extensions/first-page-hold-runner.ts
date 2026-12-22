// The holds of this browser (./first-page-hold.ts for a page's parts, ./list-fetch-hold.ts for the blocker's own
// fetches), armed from the profile's registry and the bundled list, and put ahead of the default session's requests.
// Tied to Electron.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, type OnBeforeRequestListenerDetails, type Session } from 'electron'
import { parseBundledExtensions, type BundledExtension } from '../default-profile/default-profile.js'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { createFirstPageHold, FIRST_PAGE_HOLD_LIMIT_MS } from './first-page-hold.js'
import { createListFetchHold, LIST_FETCH_LIMIT_MS, type ListFetchHold } from './list-fetch-hold.js'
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

function listed (dir: string): BundledExtension[] {
  try {
    return parseBundledExtensions(readFileSync(join(dir, 'bundled-extensions.json'), 'utf8'), dir, () => {})
  } catch {
    return []
  }
}

/** Told of every web page of `target` that loads whole. */
function listFetchHoldFor (target: Session): ListFetchHold {
  const hold = createListFetchHold(LIST_FETCH_LIMIT_MS)
  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() !== 'window') return
    contents.on('did-finish-load', () => { if (contents.session === target && /^(https?|ipfs|ipns|bzz|web3):/.test(contents.getURL())) hold.pageWhole() })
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

/** Before the first extension loads: arms the hold for each bundled blocker this start loads, one switched off among them never. */
export function armFirstPageHold (target: Session, userDataPath: string, dir: string, seeds: boolean): void {
  const bundled = listed(dir).filter((extension) => extension.readyWhenListening !== undefined)
  const registry = readRegistry(userDataPath)
  const expected = bundled.filter((extension) => seeds || registry.some((entry) => entry.enabled && entry.source.kind === 'bundled' && entry.source.folder === extension.folder))
  if (expected.length === 0) return
  for (const extension of expected) firstPageHold.expect(extension.path, extension.readyWhenListening ?? '')
  const blockers = new Set<string>()
  target.extensions.on('extension-loaded', (_event, extension) => {
    if (expected.some((item) => item.path === extension.path)) blockers.add(`chrome-extension://${extension.id}/`)
    firstPageHold.loaded(extension.path, extension.id)
  })
  const lists = listFetchHoldFor(target)
  // An unload releases nothing: the first start reloads the blocker while it is still reading its lists.
  webRequestOwnerFor(target).holdBeforeRequest((details) => {
    if (isOwnFetch(details, blockers)) return lists.wait()
    return isPagePart(details) ? firstPageHold.wait() : undefined
  })
}
