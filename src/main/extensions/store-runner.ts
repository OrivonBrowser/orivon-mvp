// Wires the vendored Chrome Web Store integration (electron-chrome-web-
// store) into Orivon: registers its store-page preload on the default
// session, shows the install prompt from the store page's own manifest
// before any download, and routes every install, update and uninstall it
// drives through the install-runner.ts family's own functions -- Orivon writes every
// loaded extension copy itself; the library never touches the filesystem or
// calls `loadExtension` once the host below is installed (UPSTREAM.md
// patch 4).
import { net, webContents } from 'electron'
import type { Session } from 'electron'
import {
  installChromeWebStore, updateExtensions
} from '../../../vendor/electron-chrome-web-store/src/browser/index.js'
import { setFetch } from '../../../vendor/electron-chrome-web-store/src/browser/utils.js'
import { ownFetch } from '../route/own-requests.js'
import type { UpdateCheckResult, VerifyCrx, WebStoreHost } from '../../../vendor/electron-chrome-web-store/src/browser/types.js'
import { readExtensionManifest } from '../../broker/policy/extension-manifest.js'
import { describeExtensionInstall, type ExtensionInstallDescription } from '../../broker/policy/extension-install-description.js'
import { verifyCrx3 } from './crx.js'
import { patchStoreUpdater, readRegistry } from './registry-runner.js'
import type { InstallContext, InstallOutcome } from './install-runner.js'
import { installFromStore, installFromStoreCrx, updateFromStore } from './install-store-runner.js'
import { uninstall } from './install-lifecycle.js'
import { storeCrxOverrideUrl } from './store-download-seam.js'

export interface StoreApi {
  readonly installFromStore: (id: string) => Promise<InstallOutcome>
  readonly checkForUpdates: () => Promise<void>
  readonly updateFromStore: (id: string) => Promise<InstallOutcome>
}

/** The library's requests (update check, CRX download, icon) are Orivon's own: they take the browser's
 * route (`ownFetch`), carry no cookies, and reach web addresses only (`net.fetch` would also read a file). */
const webFetch = ownFetch(async (url, init) => {
  if (!/^https?:/i.test(url)) throw new Error('the store asks web addresses only')
  return await net.fetch(url, { ...init, credentials: 'omit' })
})
/** The store's page may hand its icon as a `data:` address: the picture itself, read with no request. */
const storeFetch: typeof webFetch = async (url, init) => await (/^data:/i.test(url) ? fetch(url) : webFetch(url, init))

/** Every download this library makes, host or no host, is checked against
 * this -- see installer.ts's own doc on why `host.installCrx` still gets a
 * second, stricter check (`requirePublisherProof: true`) on top of this
 * one's plain developer-proof check. */
const verifyCrx: VerifyCrx = (crx, expectedId) => {
  const result = verifyCrx3(crx, { requirePublisherProof: false })
  if (result.id !== expectedId) {
    throw new Error(`downloaded CRX id ${result.id} does not match the requested extension ${expectedId}`)
  }
}

/**
 * The vendored library's own write path (`WebStoreHost`): every actual
 * install and uninstall still goes through the install-runner.ts family's own
 * functions (this file's own header). `installCrx` throws when
 * `installFromStoreCrx` refuses the install (a download that asks for more
 * than what was approved, or no approved manifest at all) -- the library's
 * `beginInstall` (vendor/.../src/browser/api.ts) catches exactly this and
 * turns it into an `INSTALL_ERROR` result the store page shows as a failed
 * install; without the throw, a refused install silently reports success.
 *
 * `installCrx` also refuses outright when `expectedId` already names an
 * entry that is not `updater.kind === 'store'`: this is the ONE place every
 * download this library makes lands (a fresh store install, the "Update"
 * button, and the vendored updater's own background/on-focus checks, which
 * decide "store extension" from the loaded manifest's own `key` and
 * `update_url` alone -- UPSTREAM.md patch 4's own doc), so it is the one
 * place that can refuse a download from silently taking over a `.crx`
 * installed from a local file into the very same slot (same id) and
 * flipping its `source`/`updater` to store. A fresh store install (no entry
 * yet for `expectedId`) is unaffected.
 *
 * `uninstall` acts only on a `source.kind === 'store'` entry -- a folder or
 * file install is never removable through `chrome.management.uninstall`,
 * which this file's `beginInstall` sibling and the store page can both
 * reach -- and only once the person confirms, through the same
 * `ctx.prompt` seam an install itself uses (install-runner.ts's own
 * `InstallPrompt`), so a real removal always shows something on screen.
 *
 * `shownNames` holds, by extension id, the name the install question showed
 * where the store page's manifest carries only a message reference: the
 * download is held to that name too.
 */
export function buildWebStoreHost (ctx: InstallContext, shownNames: ReadonlyMap<string, string> = new Map()): WebStoreHost {
  return {
    crxUrl: storeCrxOverrideUrl,
    installCrx: async (crx, expectedId, approvedManifest, downloadUrl, announcedVersion) => {
      const existing = readRegistry(ctx.userDataPath).find((entry) => entry.id === expectedId)
      if (existing !== undefined && existing.updater.kind !== 'store') {
        throw new Error(`${expectedId} is not managed by the Chrome Web Store; refusing to install over it`)
      }
      const shownName = shownNames.get(expectedId)
      const outcome = await installFromStoreCrx(ctx, crx, expectedId, approvedManifest, {
        skipPrompt: true,
        ...(downloadUrl === undefined ? {} : { downloadUrl }),
        ...(announcedVersion === undefined ? {} : { announcedVersion }),
        ...(shownName === undefined ? {} : { shownName })
      })
      if (!outcome.installed) throw new Error(outcome.reason)
    },
    uninstall: async (id) => {
      const entry = readRegistry(ctx.userDataPath).find((candidate) => candidate.id === id)
      if (entry === undefined || entry.source.kind !== 'store') return false
      const description: ExtensionInstallDescription = {
        title: 'Remove extension',
        message: `Remove ${entry.name}?`,
        detail: '',
        warning: false,
        accept: 'Remove'
      }
      const confirmed = await ctx.prompt(description)
      if (confirmed !== true) return false
      await uninstall(ctx, id)
      return true
    }
  }
}

/** A manifest name that is a reference into the extension's own message catalogue (`__MSG_extName__`), which only its pages resolve. */
const isMessageReference = (name: string): boolean => /^__MSG_[A-Za-z0-9_@]+__$/.test(name)

/** Notes an update check's outcome on its entry. A lost note is harmless, and this runs with
 * nobody waiting on it, so a failed registry write is logged: left as a rejection it would be
 * unhandled, and the main process exits on those. */
export function recordUpdateCheck (userDataPath: string, result: UpdateCheckResult): void {
  const lastResult = result.error !== undefined
    ? `check failed: ${result.error}`
    : result.to !== undefined ? `update to ${result.to} available` : 'up to date'
  patchStoreUpdater(userDataPath, result.extensionId, { lastCheckedAt: result.checkedAt, lastResult })
    .catch((error: unknown) => { console.error(`[extensions] could not note the update check of ${result.extensionId}:`, error) })
}

const ELSEWHERE_REASON = 'Orivon installs extensions only from an ordinary tab. This tab uses a tunnel or a session of its own: open the page without it to install.'

/** The store page in a session other than the default one: its overrides and status answers, and no install. */
export async function fitStoreSession (ctx: InstallContext, target: Session, preloadPath: string): Promise<void> {
  await installChromeWebStore({
    session: target,
    loadExtensions: false,
    autoUpdate: false,
    installRefusal: ELSEWHERE_REASON,
    preloadPath,
    verifyCrx,
    beforeInstall: async () => ({ action: 'deny' }),
    host: { ...buildWebStoreHost(ctx), installCrx: async () => { throw new Error(ELSEWHERE_REASON) } }
  })
}

/** `state.session` is the default session for both the store's own IPC and
 * every extension Orivon loads, so an update check's
 * `session.extensions.getAllExtensions()` already sees what Orivon
 * installed with no bookkeeping of its own.
 *
 * A private runtime starts it too, with every install blocked before any question and no
 * updater: a store tab there must still get the preload's overrides, because the native
 * `chrome.webstorePrivate` its page would otherwise reach crashes the main process. */
export async function startWebStore (ctx: InstallContext, preloadPath: string): Promise<StoreApi> {
  setFetch(storeFetch)
  const shownNames = new Map<string, string>()
  const host = buildWebStoreHost(ctx, shownNames)

  const onUpdateCheck = (result: UpdateCheckResult): void => { recordUpdateCheck(ctx.userDataPath, result) }

  await installChromeWebStore({
    session: ctx.session,
    loadExtensions: false,
    autoUpdate: !ctx.privateSession,
    // Nothing is installable here: the library then refuses before it fetches the page's icon from the main process.
    ...(ctx.privateSession ? { allowlist: [] } : {}),
    preloadPath,
    verifyCrx,
    beforeInstall: async ({ id, manifest, localizedName, frame }) => {
      if (ctx.privateSession) return { action: 'deny' }
      const parsed = readExtensionManifest(manifest)
      if (!parsed.ok) return { action: 'deny' }
      // The store page's own tab shows the question; a frame that is already gone leaves the tab in front.
      const shownName = isMessageReference(parsed.facts.name) && localizedName !== '' ? localizedName : undefined
      const words = describeExtensionInstall(parsed.facts, 'store', {
        uses: ctx.codeGrants?.rowsFor(parsed.facts.requestedCodes) ?? [],
        ...(shownName === undefined ? {} : { name: shownName })
      })
      // The name and words come from the page, so the question also gives the id the download is checked against.
      const detail = [words.detail, `Extension ID ${id}`].filter((part) => part !== '').join('\n\n')
      const allowed = await ctx.prompt({ ...words, detail }, { contents: webContents.fromFrame(frame) })
      if (allowed !== true) return { action: 'deny' }
      if (shownName === undefined) shownNames.delete(id)
      else shownNames.set(id, shownName)
      return { action: 'allow' }
    },
    onUpdateCheck,
    host
  })

  return {
    installFromStore: async (id) => await installFromStore(ctx, id),
    checkForUpdates: async () => { await updateExtensions(ctx.session, verifyCrx, onUpdateCheck, host) },
    updateFromStore: async (id) => await updateFromStore(ctx, id)
  }
}
