// The one hold of this browser (./first-page-hold.ts), armed from the profile's registry and the bundled list, and put
// ahead of the default session's requests. Tied to Electron.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { OnBeforeRequestListenerDetails, Session } from 'electron'
import { parseBundledExtensions, type BundledExtension } from '../default-profile/default-profile.js'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { createFirstPageHold, FIRST_PAGE_HOLD_LIMIT_MS } from './first-page-hold.js'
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

/** Before the first extension loads: arms the hold for each bundled blocker this start loads, one switched off among them never. */
export function armFirstPageHold (target: Session, userDataPath: string, dir: string, seeds: boolean): void {
  const bundled = listed(dir).filter((extension) => extension.readyWhenListening !== undefined)
  const registry = readRegistry(userDataPath)
  const expected = bundled.filter((extension) => seeds || registry.some((entry) => entry.enabled && entry.source.kind === 'bundled' && entry.source.folder === extension.folder))
  if (expected.length === 0) return
  for (const extension of expected) firstPageHold.expect(extension.path, extension.readyWhenListening ?? '')
  target.extensions.on('extension-loaded', (_event, extension) => { firstPageHold.loaded(extension.path, extension.id) })
  // An unload releases nothing: the first start reloads the blocker while it is still reading its lists.
  webRequestOwnerFor(target).holdBeforeRequest((details) => isPagePart(details) ? firstPageHold.wait() : undefined)
}
