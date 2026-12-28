// What an extension leaves behind besides its own folder: its web storage (localStorage, IndexedDB,
// caches, service worker) and the stores behind chrome.storage. Removing the extension empties both,
// as Chrome does, so installing it again starts clean.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Session } from 'electron'
import type { InstallContext } from './install-runner.js'

const EXTENSION_ID = /^[a-p]{32}$/

/** The folders under a session's own that hold an extension's `chrome.storage`: they are emptied through the extension's own origin, or removed from disk when nothing can reach them. */
const SETTINGS_FOLDERS = ['Local Extension Settings', 'Sync Extension Settings']

/** Runs while the loaded copies are still loaded. `installedPath` is the extension's own folder, whose key gives a stand-in its id. */
export async function deleteExtensionData (ctx: InstallContext, id: string, installedPath?: string): Promise<void> {
  if (!EXTENSION_ID.test(id)) return
  const origin = `chrome-extension://${id}`
  const sessions = [ctx.session, ...(ctx.profileSessions?.() ?? [])]
  for (const target of sessions) {
    // Switched off, or a profile with no website open: nothing of it is loaded here.
    const loaded = target.extensions.getExtension(id) != null
    let emptied = loaded
    try {
      if (loaded) await ctx.clearExtensionStorage?.(id, target)
      else emptied = await clearThroughStandIn(ctx, target, id, installedPath)
    } catch {
      // No chrome.storage to empty (no `storage` permission), or its page would not open or finish: the files go below.
      emptied = false
    }
    try {
      await target.clearStorageData({ origin })
    } catch (error) {
      console.error(`[extensions] could not clear the web storage of ${id}:`, error)
    }
    if (!emptied) removeSettingsFolders(target, id)
  }
}

/**
 * Chromium keeps the store of an extension switched off earlier in this run open, so deleting its files would not empty it.
 * A blank extension with the same key has the same id and origin: it empties the store and runs none of the extension's code.
 * False when this session holds no settings of it, or no stand-in could be loaded.
 */
async function clearThroughStandIn (ctx: InstallContext, target: Session, id: string, installedPath: string | undefined): Promise<boolean> {
  const root = target.getStoragePath()
  if (installedPath === undefined || ctx.clearExtensionStorage === undefined || root === null) return false
  if (!SETTINGS_FOLDERS.some((folder) => existsSync(join(root, folder, id)))) return false
  const { key } = JSON.parse(readFileSync(join(installedPath, 'manifest.json'), 'utf8')) as { key?: unknown }
  if (typeof key !== 'string') return false
  const dir = mkdtempSync(join(tmpdir(), 'orivon-extension-clear-'))
  try {
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: 'Clearing storage', version: '1', key, permissions: ['storage'] }))
    const standIn = await target.extensions.loadExtension(dir, { allowFileAccess: false })
    try {
      if (standIn.id !== id) return false
      await ctx.clearExtensionStorage(id, target)
      return true
    } finally {
      target.extensions.removeExtension(standIn.id)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

function removeSettingsFolders (target: Session, id: string): void {
  try {
    const root = target.getStoragePath()
    if (root === null) return
    for (const folder of SETTINGS_FOLDERS) rmSync(join(root, folder, id), { recursive: true, force: true })
  } catch (error) {
    console.error(`[extensions] could not remove the settings of ${id} from a profile:`, error)
  }
}
