// Installs and updates an extension from the Chrome Web Store: CRX bytes
// checked for both proofs, held back when an update asks for more than the
// person approved, then handed to `finishInstall` like every other install.

import { join } from 'node:path'
import { readExtensionManifest, updateRequiresConsent, type ExtensionManifestFacts } from '../../broker/policy/extension-manifest.js'
import { describeExtensionInstall, installRowWords } from '../../broker/policy/extension-install-description.js'
import { verifyCrx3 } from './crx.js'
import { peekLocaleCatalogs, peekManifest, unpackZip, writeManifestOver } from './unpack-runner.js'
import { resolveLocaleMessage } from './extensions-view.js'
import { patchStoreUpdater, readRegistry } from './registry-runner.js'
import { readBaseManifestText } from './effective-manifest-runner.js'
import { finishInstall, type InstallContext, type InstallOutcome } from './install-runner.js'
import { downloadCrxBytes } from '../../../vendor/electron-chrome-web-store/src/browser/installer.js'
import { compareVersions } from '../../../vendor/electron-chrome-web-store/src/browser/utils.js'
import { refusePrivateInstall } from './install-private.js'
import { storeCrxDownloadUrl, storeTestPublisherKeyHash } from './store-download-seam.js'

/** The rows `describeExtensionInstall(next, 'store')` words that
 * `describeExtensionInstall(previous, 'store')` does not -- reuses the install
 * prompt's own wording rather than inventing a second way to describe a
 * permission, so a held-back update's registered reason and a store
 * install's prompt never disagree about what a given permission means. */
export function describeWhatIsNew (previous: ExtensionManifestFacts, next: ExtensionManifestFacts, ctx: InstallContext): string {
  const wordsOf = (facts: ExtensionManifestFacts): readonly string[] => installRowWords(describeExtensionInstall(facts, 'store', { uses: ctx.codeGrants?.rowsFor(facts.requestedCodes) ?? [] }).rows)
  const before = new Set(wordsOf(previous))
  const added = wordsOf(next).filter((line) => !before.has(line))
  return added.length > 0 ? added.join('; ') : 'more access'
}

/** `facts` of the manifest kept of an installed copy, with the required permissions removed from that copy (`InstalledExtension.stripped`). */
export function withRemoved (facts: ExtensionManifestFacts, removed: readonly string[]): ExtensionManifestFacts {
  return { ...facts, apiPermissions: [...new Set([...facts.apiPermissions, ...removed])] }
}

/** Whether the download calls itself by the name the question showed: the same text, or a message one of its languages spells that way. */
function isNamedAs (archive: Buffer, name: string, shown: string): boolean {
  return name === shown || peekLocaleCatalogs(archive).some((catalog) => resolveLocaleMessage(name, catalog) === shown)
}

export interface InstallFromStoreOptions {
  /** Skip this function's own install prompt -- see PendingInstall's own doc
   * on `preApproved` for who may set this and why. */
  readonly skipPrompt?: boolean
  /** The CRX's own download URL, recorded as `updater.pendingUpdate` when
   * this call holds an update back for consent, so `updateFromStore` can
   * re-fetch the exact bytes without another Omaha check. */
  readonly downloadUrl?: string
  /** The version the update check named for this download: the download must be it. */
  readonly announcedVersion?: string
  /** The name the install question showed, when it was not the one in the approved manifest (a reference its pages resolve). */
  readonly shownName?: string
  /** Test-only seam, threaded straight to crx.ts's `verifyCrx3` -- see its
   * own doc. Falls back to store-download-seam.ts's env-driven override
   * (e2e builds only), then to crx.ts's real Chrome Web Store key hash. */
  readonly publisherKeyHash?: Buffer
}

/**
 * Installs or updates a Chrome Web Store extension from already-downloaded
 * CRX bytes: `verifyCrx3` with `requirePublisherProof: true` (every store CRX
 * needs both the developer's proof and the store's own), refuses when the
 * CRX's own id differs from `expectedId`,
 * and -- when `approvedManifest` names what is currently installed -- holds
 * the update back instead of installing it if it asks for more than that
 * (T19's subset rule, `updateRequiresConsent`): nothing is written, and the
 * registry's `updater.lastResult` records why, in the person's own words,
 * so the extensions page can show it without a further check.
 *
 * `approvedManifest` is the manifest the person approved: the store page's
 * own `beforeInstall` prompt showed it before download, so a store install
 * and a silent background update both pass `options.skipPrompt: true` with
 * it (showing this function's own prompt too would be a second dialog for
 * one decision), and a background update is held back, not prompted, if it
 * widens anything. The "Update" button (`updateFromStore` below) passes no
 * `approvedManifest`, so nothing is held back, and no `skipPrompt`, so the
 * ordinary store install prompt, built from the update's own permissions,
 * shows before it lands. Whether the registry already holds the id, not
 * whether a manifest came along, decides if the outcome reads `installed`
 * or `updated`.
 */
export async function installFromStoreCrx (
  ctx: InstallContext,
  crxBytes: Buffer,
  expectedId: string,
  approvedManifest?: string,
  options: InstallFromStoreOptions = {}
): Promise<InstallOutcome> {
  const refused = refusePrivateInstall(ctx)
  if (refused !== undefined) return refused
  const publisherKeyHash = options.publisherKeyHash ?? storeTestPublisherKeyHash()
  const crx = verifyCrx3(crxBytes, { requirePublisherProof: true, ...(publisherKeyHash === undefined ? {} : { publisherKeyHash }) })
  if (crx.id !== expectedId) {
    throw new Error(`downloaded CRX id ${crx.id} does not match the requested extension ${expectedId}`)
  }
  const rawManifest = peekManifest(crx.archive)

  // A release signed by the same keys as the one installed may still be an older one.
  const offered = readExtensionManifest(rawManifest)
  const current = readBaseManifestText(join(ctx.userDataPath, 'extensions', expectedId))
  const held = current === undefined ? undefined : readExtensionManifest(JSON.parse(current))
  if (offered.ok && options.announcedVersion !== undefined && offered.facts.version !== options.announcedVersion) {
    return { installed: false, reason: 'the download is not the version the update check named' }
  }
  if (offered.ok && held?.ok === true && compareVersions(offered.facts.version, held.facts.version) < 0) {
    return { installed: false, reason: `the download is version ${offered.facts.version}, older than the installed ${held.facts.version}` }
  }

  // No prompt here means the person approved a manifest elsewhere (the store page, or the
  // version already installed); without it, or with one that does not parse, refuse.
  if (options.skipPrompt === true && approvedManifest === undefined) {
    return { installed: false, reason: 'a store install arrived without the manifest the person approved' }
  }
  if (approvedManifest !== undefined) {
    // What the person approved is the installed manifest, not the loaded copy their own choices (granted optional permissions, site access) changed.
    const installed = current
    const approved = readExtensionManifest(JSON.parse(installed ?? approvedManifest))
    const next = readExtensionManifest(rawManifest)
    if (!approved.ok || !next.ok) return { installed: false, reason: 'the approved or downloaded manifest could not be read' }
    // A first install was asked about from the store page's own copy of the manifest: the download must be what it named.
    if (installed === undefined && !isNamedAs(crx.archive, next.facts.name, options.shownName ?? approved.facts.name)) {
      return { installed: false, reason: 'the downloaded extension is not the one you were asked about' }
    }
    // The kept manifest lacks the permissions removed from the loaded copy, which the person approved too.
    const stripped = readRegistry(ctx.userDataPath).find((entry) => entry.id === expectedId)?.stripped.permissions ?? []
    const before = withRemoved(approved.facts, stripped)
    if (updateRequiresConsent(before, next.facts)) {
      const reason = `needs your approval: ${describeWhatIsNew(before, next.facts, ctx)}`
      await patchStoreUpdater(ctx.userDataPath, expectedId, {
        lastCheckedAt: Date.now(),
        lastResult: reason,
        ...(options.downloadUrl === undefined ? {} : { pendingUpdate: { url: options.downloadUrl, version: next.facts.version } })
      })
      return { installed: false, reason }
    }
  }

  return await finishInstall(ctx, {
    rawManifest,
    source: { kind: 'store', storeId: expectedId },
    updater: { kind: 'store', lastCheckedAt: Date.now(), lastResult: readRegistry(ctx.userDataPath).some((entry) => entry.id === expectedId) ? 'updated' : 'installed' },
    slot: expectedId,
    developerPublicKey: crx.developerPublicKey,
    preApproved: options.skipPrompt === true,
    write: (targetDir, manifestJson) => { unpackZip(crx.archive, targetDir); writeManifestOver(targetDir, manifestJson) }
  })
}

/**
 * The e2e-only entry point `test/extensions/e2e-extensions-store.test.ts` drives
 * (through `store-test-hook.ts`'s dev-only `globalThis` hook -- no
 * `chrome.webstorePrivate` page exists in that suite to trigger the real
 * flow from) and the seam that lets it point at a fixture server instead of
 * the real store: `storeCrxDownloadUrl` returns the real store's URL unless
 * store-download-seam.ts's env-driven override is compiled in and set.
 */
export async function installFromStore (ctx: InstallContext, expectedId: string): Promise<InstallOutcome> {
  const refused = refusePrivateInstall(ctx)
  if (refused !== undefined) return refused
  const { bytes } = await downloadCrxBytes(storeCrxDownloadUrl(expectedId))
  return await installFromStoreCrx(ctx, bytes, expectedId)
}

/**
 * The "Update" button's own action: re-downloads exactly the update a held-
 * back check found (`entry.updater.pendingUpdate`, set by
 * `installFromStoreCrx` above) and installs it with no `approvedManifest`,
 * so nothing is held back a second time -- the person clicking this button
 * IS the consent -- and no `skipPrompt`, so the ordinary store install
 * prompt still shows, built from the update's own permissions, before it
 * lands.
 */
export async function updateFromStore (ctx: InstallContext, id: string): Promise<InstallOutcome> {
  const refused = refusePrivateInstall(ctx)
  if (refused !== undefined) return refused
  const entry = readRegistry(ctx.userDataPath).find((candidate) => candidate.id === id)
  const pending = entry?.updater.kind === 'store' ? entry.updater.pendingUpdate : undefined
  if (pending === undefined) return { installed: false, reason: 'no update is pending' }
  const { bytes } = await downloadCrxBytes(pending.url)
  return await installFromStoreCrx(ctx, bytes, id, undefined, { announcedVersion: pending.version })
}
