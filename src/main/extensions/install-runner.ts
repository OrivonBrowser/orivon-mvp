// Installs an extension from an unpacked folder, a `.crx` file or a `.zip`
// file: reads its manifest, shows the install prompt, writes the loaded
// copy, loads it into the session, and records it in the registry. I/O
// (`-runner.ts`, src/main/README.md's suffix rule) -- the prompt itself is
// injected (`InstallPrompt`), so this file is testable with a fake one,
// matching `src/main/install/app-install.ts`'s own split from its real
// dialog. Web Store installs and updates are install-store-runner.ts;
// uninstall and enable/disable are install-lifecycle.ts.

import { existsSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import type { Session } from 'electron'
import { loadableManifest, readExtensionManifest } from '../../broker/policy/extension-manifest.js'
import {
  describeExtensionInstall,
  type ExtensionInstallDescription, type ExtensionInstallScore, type ExtensionInstallSource
} from '../../broker/policy/extension-install-description.js'
import { isString, ownProperty } from '../../broker/policy/own-property.js'
import { verifyCrx3 } from './crx.js'
import { peekManifest, readManifestObject, unpackZip, writeFolderCopy, writeManifestOver } from './unpack-runner.js'
import { parseManifestJson } from './manifest-json.js'
import {
  canonicalizeManifestKey, isProfileFolder, readRegistry, resolveInstallKey, slotOfFileEntry, withRegistryLock, writeRegistry
} from './registry-runner.js'
import { bundledManifestText, type BundledRecord } from './bundled-folder.js'
import type { BundledCarrier, ExtensionSource, ExtensionUpdater, InstalledExtension } from './registry.js'
import { clearPendingDnrInstall, registerPendingDnrInstall } from './extensions-dnr.js'
import { clearPendingInstalled, registerPendingInstalled } from './runtime-installed.js'
import { effectiveManifest, manifestText } from './effective-manifest.js'
import { reconcileGrants } from './granted-reconcile.js'
import type { ExtensionPrefsStore } from './extension-prefs.js'
import { readBaseManifestText, restoreBaseManifest, writeBaseManifest } from './effective-manifest-runner.js'
import { refusePrivateInstall } from './install-private.js'
import type { ExtensionCodeGrants } from './extension-code-grants.js'
import type { ExtensionEntries } from './extension-entries.js'
import { forgetExtension, recordExtension } from './extension-records.js'
import { takeEnabledRulesetOverride, writeEnabledRulesetOverride } from './dnr/dnr-runner.js'
import { generateId } from '../../../vendor/electron-chrome-web-store/src/browser/id.js'

// resolveSlotKey moved to registry-runner.ts (key.pub is persisted
// bookkeeping under <userData>/extensions/, the same concern registry.json
// itself is) -- re-exported here since e2e fixtures and test/
// extensions-fixtures.ts import it from this file's own public surface.
export { resolveSlotKey } from './registry-runner.js'

/** `where.contents` is the page the person asked from, when one did: the question is drawn in its tab. Without it the question goes to the tab in front. */
export type InstallWhere = { readonly contents?: object | undefined }
/** `'dismissed'`: the question ended with no button pressed (its tab closed, a way out), which is neither a yes nor a no. */
export type InstallPrompt = (description: ExtensionInstallDescription, where?: InstallWhere) => Promise<boolean | 'dismissed'>

export interface InstallContext {
  readonly userDataPath: string
  readonly session: Session
  readonly prompt: InstallPrompt
  /** What the person chose per extension; with it, a new version loads with those choices already applied. */
  readonly prefs?: ExtensionPrefsStore
  /** This runtime is private: every install route refuses (install-private.ts). */
  readonly privateSession?: boolean
  /** Empties the loaded extension's chrome.storage in `target` (the default session when none is named); an uninstall runs it first (extension-data.ts). */
  readonly clearExtensionStorage?: (id: string, target?: Session) => Promise<void>
  /** The profile sessions the extension may be loaded in as well, whose copy of its data goes with it. */
  readonly profileSessions?: () => readonly Session[]
  /** Whether an extension installed now gets a toolbar button (the `extensions.pinInstalled` setting); unset: no. */
  readonly pinInstalled?: () => boolean
  /** Closes every side panel the extension has open, so none writes storage back; an uninstall runs it before `clearExtensionStorage`. */
  readonly closeSidePanels?: (id: string) => Promise<void>
  /** The standards the extension asks for in `orivon.codes`: worded in the install question, granted with it, forgotten with the extension. Unset, none is granted. */
  readonly codeGrants?: ExtensionCodeGrants
  /** The row each installed extension has in the registry of integrations: added with the install, switched with the extension, removed with it. Unset, none is kept. */
  readonly entries?: ExtensionEntries
  /** Told of an extension about to be loaded, before the registry holds it: its folder is known from here on. */
  readonly loading?: (entry: InstalledExtension) => void
}

export type InstallOutcome =
  | { readonly installed: true, readonly entry: InstalledExtension }
  | { readonly installed: false, readonly reason: string }

/** The reason an outcome carries when the person pressed Cancel, which a caller tells from a refusal. */
export const DECLINED_REASON = 'declined by the person'

/** The reason an outcome carries when the question ended with no press, which a caller asks again at its next look. */
export const DISMISSED_REASON = 'the question was closed before it was answered'

function extensionsRoot (userDataPath: string): string {
  return join(userDataPath, 'extensions')
}

function slotHash (input: Buffer): string {
  return `u-${createHash('sha256').update(input).digest('hex').slice(0, 16)}`
}

/**
 * True when `child` resolves to a path strictly inside `parent` -- the same
 * shape `unpack-runner.ts`'s `checkZipEntryPath` applies to a zip entry
 * name, applied here to the slot and version-numbered directories
 * `finishInstall` is about to write into. This check is independent of
 * `readExtensionManifest`'s own `version` grammar (`extension-manifest.ts`):
 * that grammar already refuses a `version` shaped like a path, but this
 * function is the layer that holds even if a future caller, or a bug in
 * that grammar, ever let one through.
 */
export function isStrictlyInsideDirectory (parent: string, child: string): boolean {
  const resolvedParent = resolve(parent)
  const resolvedChild = resolve(child)
  return resolvedChild !== resolvedParent && resolvedChild.startsWith(resolvedParent + sep)
}

/** The slot of the existing `source.kind === 'file'` registry entry whose
 * id matches `rawManifest`'s own (canonicalized) `key` -- `undefined` when
 * `rawManifest` carries no key, the key does not parse, or no such entry
 * exists. */
function slotForZipUpdate (userDataPath: string, rawManifest: Record<string, unknown>): string | undefined {
  const manifestKey = ownProperty(rawManifest, 'key', isString)
  if (manifestKey === undefined) return undefined
  const canonical = canonicalizeManifestKey(manifestKey)
  if (canonical === undefined) return undefined
  return slotOfFileEntry(userDataPath, generateId(canonical))
}

export interface PendingInstall {
  readonly rawManifest: Record<string, unknown>
  readonly source: ExtensionSource
  readonly updater: ExtensionUpdater
  readonly slot: string
  /** A `.crx`'s developer public key (crx.ts's own doc) -- `undefined` for
   * a folder or `.zip` install, which carries no signature at all. */
  readonly developerPublicKey?: Buffer
  /** Skips this function's own prompt below: the caller already showed one
   * (the store page's own `beforeInstall` hook, for a fresh store install;
   * nothing at all, for a silent background update this function is about
   * to refuse anyway if it widens what is granted) -- installFromStoreCrx's
   * own doc says which of its callers sets this and which does not. */
  readonly preApproved?: boolean
  /** Pins (or not) a fresh install, in place of the `pinInstalled` setting: the choice of the one who bundled it. */
  readonly pin?: boolean
  /** The name and description the person reads, when the manifest's own are message references: resolved from the package's catalogue. */
  readonly words?: { readonly name?: string, readonly description?: string }
  /** The judgement of the copy a site carries, bound to the site's name and the file's hash; absent, the question says the copy is not judged. */
  readonly score?: ExtensionInstallScore
  /** The name of the site that carries the copy, as the question words it; the question names it whether or not the copy was judged. */
  readonly carrier?: string
  /** Loads the extension from this folder, where it is, and writes no copy: one that ships unpacked with Orivon. Its
   * `manifest.json` must already be the one this install would write, and nothing here ever deletes the folder. */
  readonly inPlace?: string
  /** Writes the loaded copy at `targetDir`, with `manifestJson` (already
   * carrying its resolved `key`) in place of `manifest.json` -- everything
   * install-runner.ts's caller-specific step (folder copy, or the
   * already-downloaded archive) needed to know. */
  readonly write: (targetDir: string, manifestJson: string) => void
}

/** Whether `existing` lives in the slot `slot` (folder `slotDir`): a copy under it, or an extension that ships with Orivon,
 * whose own folder is elsewhere and whose slot is its id. */
function inSlot (existing: InstalledExtension, slotDir: string, slot: string): boolean {
  return existing.path.startsWith(`${slotDir}${sep}`) || (existing.source.kind === 'bundled' && existing.id === slot)
}

/**
 * A package with no developer signature (a `.zip`) may update the slot of an
 * earlier `.zip`, never one whose installed copy came from a signed `.crx`:
 * a `.zip` can carry that extension's public key, so what it proves is
 * nothing, and the replacement would inherit the signed copy's grants, pin
 * and storage. A copy from the store is a different slot, which the one-id,
 * one-slot refusal below keeps apart.
 */
function refuseUnsignedOverSigned (ctx: InstallContext, pending: PendingInstall): InstallOutcome | undefined {
  if (pending.developerPublicKey !== undefined || pending.source.kind !== 'file') return undefined
  const slotDir = join(extensionsRoot(ctx.userDataPath), pending.slot)
  const signed = readRegistry(ctx.userDataPath).find((existing) => inSlot(existing, slotDir, pending.slot) &&
    (existing.source.kind === 'bundled' || (existing.source.kind === 'file' && existing.source.fileName.toLowerCase().endsWith('.crx'))))
  if (signed === undefined) return undefined
  return { installed: false, reason: `install refused: this file has no signature and would replace "${signed.name}", which was installed from a signed .crx` }
}

export async function finishInstall (ctx: InstallContext, pending: PendingInstall, where?: InstallWhere): Promise<InstallOutcome> {
  const refused = refusePrivateInstall(ctx)
  if (refused !== undefined) return refused
  const unsignedOverSigned = refuseUnsignedOverSigned(ctx, pending)
  if (unsignedOverSigned !== undefined) return unsignedOverSigned
  const manifestResult = readExtensionManifest(pending.rawManifest)
  if (!manifestResult.ok) return { installed: false, reason: `manifest refused: ${manifestResult.reason}` }
  const { facts } = manifestResult

  const promptSource: ExtensionInstallSource = pending.source.kind === 'bundled' ? (pending.carrier === undefined ? 'file' : 'site') : pending.source.kind
  const description = describeExtensionInstall(facts, promptSource, {
    uses: ctx.codeGrants?.rowsFor(facts.requestedCodes) ?? [],
    ...(pending.score === undefined ? {} : { score: pending.score }),
    ...(pending.carrier === undefined ? {} : { carrier: pending.carrier }),
    ...(pending.words?.name === undefined ? {} : { name: pending.words.name }),
    ...(pending.words?.description === undefined ? {} : { description: pending.words.description })
  })
  const answer = pending.preApproved === true ? true : await ctx.prompt(description, where)
  if (answer === 'dismissed') return { installed: false, reason: DISMISSED_REASON }
  if (!answer) return { installed: false, reason: DECLINED_REASON }

  const { manifest, stripped } = loadableManifest(pending.rawManifest)
  const manifestKey = ownProperty(pending.rawManifest, 'key', isString)
  const keyResult = resolveInstallKey(ctx.userDataPath, pending.slot, pending.developerPublicKey, manifestKey)
  if (!keyResult.ok) return { installed: false, reason: `install refused: ${keyResult.reason}` }
  const key = keyResult.key
  manifest.key = key
  const id = generateId(key)

  // Matched by SLOT, the directory the versions of one install live under
  // (README.md's Design notes); the key resolved above makes `id` stable
  // per slot as well.
  const slotDir = join(extensionsRoot(ctx.userDataPath), pending.slot)
  if (!isStrictlyInsideDirectory(extensionsRoot(ctx.userDataPath), slotDir)) {
    return { installed: false, reason: 'install refused: slot resolves outside the extensions directory' }
  }
  const registry = readRegistry(ctx.userDataPath)
  const previousInSlot = registry.filter((existing) => inSlot(existing, slotDir, pending.slot))

  // An id belongs to at most one slot. resolveInstallKey above already stops
  // a signed .crx's manifest `key` from smuggling another extension's id
  // into this slot, but a folder or `.zip` install still trusts its own
  // manifest `key` outright -- refused here, before anything is written, so
  // the registry never ends up with two entries sharing one id.
  const usedInAnotherSlot = registry.some((existing) => existing.id === id && !previousInSlot.includes(existing))
  if (usedInAnotherSlot) return { installed: false, reason: 'another installed extension already uses this id' }

  const targetDir = pending.inPlace ?? join(extensionsRoot(ctx.userDataPath), pending.slot, facts.version)
  // Independent of readExtensionManifest's own version grammar
  // (extension-manifest.ts) -- see isStrictlyInsideDirectory's own doc.
  if (pending.inPlace === undefined && !isStrictlyInsideDirectory(slotDir, targetDir)) {
    return { installed: false, reason: 'install refused: version resolves outside its own slot directory' }
  }

  // The old version, if this slot's id is currently loaded, is removed
  // BEFORE anything on disk changes -- Electron never holds two loaded
  // extensions under the same id at once, and a same-version reinstall
  // below must free the old folder (locked while loaded, especially on
  // Windows) before it can be moved aside. A load failure later on is
  // recovered by reloading the same previous version back, so a person
  // never ends up with neither.
  // Electron answers null for an id it does not hold; the tests' fake answers undefined.
  const loadedNow = ctx.session.extensions.getExtension(id)
  const wasLoaded = loadedNow != null
  if (wasLoaded) ctx.session.extensions.removeExtension(id)
  // A changed manifest `key` gives this slot a new id: the copy running under the old one is unloaded too.
  const renamed = previousInSlot.filter((existing) => existing.id !== id)
  const stopped = renamed.filter((existing) => ctx.session.extensions.getExtension(existing.id) != null)
  for (const existing of stopped) ctx.session.extensions.removeExtension(existing.id)

  // A same-version reinstall (Developer mode's Reload with no version bump,
  // or a same-version store reinstall) targets its own previous folder:
  // moved aside first, so `pending.write`'s own tmp-dir-then-rename never
  // lands on a non-empty targetDir (unpack-runner.ts's own doc: it "must not
  // already exist").
  // The installed manifest, kept apart from the loaded copy (which carries the person's choices).
  const previousBase = readBaseManifestText(slotDir)
  const baseText = manifestText(manifest)
  if (ctx.prefs !== undefined) reconcileGrants(ctx.prefs, id, manifest)
  const loadedText = ctx.prefs === undefined ? baseText : manifestText(effectiveManifest(manifest, ctx.prefs.get(id)))

  // Set when the update drops the enabled-ruleset choice below, for a failed load to put back.
  let droppedRulesetChoice: string[] | null = null

  const asideDir = pending.inPlace === undefined && existsSync(targetDir) ? `${targetDir}.old-${randomBytes(6).toString('hex')}` : undefined
  if (asideDir !== undefined) renameSync(targetDir, asideDir)

  /** Undoes the move above: whatever `targetDir` holds now (nothing, or a
   * partially or fully written new copy) is discarded, the old folder comes
   * back, and -- if it was loaded before this call started -- it is loaded
   * again, so a failed reinstall never leaves the slot with neither copy.
   * A FRESH install (no previous version in this slot, `asideDir`
   * undefined) has no old folder to restore, but its own just-written
   * `targetDir` is still removed here -- otherwise a write that succeeded
   * followed by a load (or anything after the write) that failed left that
   * folder behind for the next boot to find, unregistered and never
   * cleaned up. */
  async function restoreAsideOnFailure (): Promise<void> {
    if (pending.inPlace === undefined) restoreBaseManifest(slotDir, previousBase)
    if (droppedRulesetChoice !== null) writeEnabledRulesetOverride(slotDir, droppedRulesetChoice)
    if (asideDir === undefined) {
      for (const existing of stopped) await ctx.session.extensions.loadExtension(existing.path, { allowFileAccess: false })
      // The folder of an extension that ships with Orivon is the application's, never this install's to remove.
      if (pending.inPlace === undefined) rmSync(targetDir, { recursive: true, force: true })
      const previous = previousInSlot[0]
      if (wasLoaded && previous !== undefined) {
        await ctx.session.extensions.loadExtension(previous.path, { allowFileAccess: false })
      }
      return
    }
    rmSync(targetDir, { recursive: true, force: true })
    renameSync(asideDir, targetDir)
    for (const existing of stopped) await ctx.session.extensions.loadExtension(existing.path, { allowFileAccess: false })
    if (wasLoaded) await ctx.session.extensions.loadExtension(targetDir, { allowFileAccess: false })
  }

  try {
    if (pending.inPlace === undefined) writeBaseManifest(slotDir, baseText)
    pending.write(targetDir, loadedText)
  } catch (error) {
    await restoreAsideOnFailure()
    throw error
  }

  const now = Date.now()
  const replaced = previousInSlot.find((existing) => existing.id === id)
  // An update or reinstall keeps the person's choice: a disabled extension is written and registered, never loaded.
  const enabled = (replaced ?? previousInSlot[0])?.enabled ?? true
  const entry: InstalledExtension = {
    id,
    name: facts.name,
    version: facts.version,
    enabled,
    installedAt: replaced?.installedAt ?? now,
    updatedAt: now,
    source: pending.source,
    updater: pending.updater,
    path: targetDir,
    stripped,
    // The card keeps the judgement given for this copy, even when an update asked no question; another judgement, or none, replaces it.
    ...(pending.score === undefined ? {} : { judgement: { level: pending.score.level, by: pending.score.by } })
  }

  // A new version starts from the rulesets its manifest enables; the dynamic rules stay.
  if (enabled && replaced !== undefined && replaced.version !== facts.version) droppedRulesetChoice = takeEnabledRulesetOverride(slotDir)

  // A fresh install with no pin of the person's own is pinned, or not, by the setting as it is now, before the
  // load so the toolbar never shows an icon that goes. A failed load puts it back to unchosen below.
  const recordedPin = ctx.prefs !== undefined && previousInSlot.length === 0 && ctx.prefs.get(id).pinned === null
  if (recordedPin) ctx.prefs?.update(id, { pinned: pending.pin ?? ctx.pinInstalled?.() ?? false })
  const forgetPin = (): void => { if (recordedPin) ctx.prefs?.update(id, { pinned: null }) }

  if (enabled) {
    // Handed to the declarativeNetRequest service BEFORE loadExtension: the
    // registry write below only lands after the load resolves, so its own
    // 'extension-loaded' listener would otherwise find no entry (a fresh install)
    // or the previous one (an update). extensions-dnr.ts has the full account.
    registerPendingDnrInstall(entry)
    ctx.loading?.(entry)
    // Parked before the load because the extension's worker starts during it and asks once.
    registerPendingInstalled(id, replaced === undefined ? { reason: 'install' } : { reason: 'update', previousVersion: replaced.version })

    let loaded: Awaited<ReturnType<Session['extensions']['loadExtension']>>
    try {
      loaded = await ctx.session.extensions.loadExtension(targetDir, { allowFileAccess: false })
    } catch (error) {
      // Left in place, the pending entry would be taken for the previous
      // version that restoreAsideOnFailure may reload under this same id.
      clearPendingDnrInstall(id)
      clearPendingInstalled(id)
      forgetPin()
      await restoreAsideOnFailure()
      throw error
    }

    // Belt and suspenders on top of resolveInstallKey's own canonicalization:
    // Electron derives its own id from the manifest `key` this function just
    // wrote, independently of the `id` this function computed for its own
    // slot/registry bookkeeping above. The two must agree, or the copy just
    // loaded is rolled back the same way a failed load is -- an id that
    // slipped past canonicalization some other way must never be registered
    // under a name it does not actually run as.
    if (loaded.id !== id) {
      clearPendingDnrInstall(id)
      clearPendingInstalled(id)
      ctx.session.extensions.removeExtension(loaded.id)
      forgetPin()
      // Loading under an installed extension's id replaced it in the session: load that one back.
      const displaced = readRegistry(ctx.userDataPath).find((existing) => existing.id === loaded.id && existing.enabled)
      if (displaced !== undefined) {
        await ctx.session.extensions.loadExtension(displaced.path, { allowFileAccess: false })
          .catch((error: unknown) => { console.error('[extensions] could not reload the extension a refused install displaced', displaced.id, error) })
      }
      await restoreAsideOnFailure()
      return { installed: false, reason: 'install refused: the loaded extension\'s id does not match its resolved key' }
    }
  }

  // Re-reads the registry inside the lock rather than reusing the `registry`
  // read at the top of this function -- concurrent installs, uninstalls and
  // updater checks (registry-runner.ts's own doc on `withRegistryLock`)
  // resolve to at most one holder at a time, so this call's own change never
  // overwrites one that landed on the registry while `pending.write` and
  // `loadExtension` above were running.
  await withRegistryLock(ctx.userDataPath, (freshRegistry) => {
    const stillPreviousInSlot = freshRegistry.filter((existing) => inSlot(existing, slotDir, pending.slot))
    const kept = freshRegistry.filter((existing) => !stillPreviousInSlot.includes(existing))
    writeRegistry(ctx.userDataPath, [...kept, entry])
  })

  // Only after the new version has actually loaded and been registered
  // (README.md's Design notes): a failure above already restored the old
  // folder and returned early, leaving every OLD folder and registry entry
  // untouched.
  for (const previous of previousInSlot) {
    if (previous.path !== entry.path && isProfileFolder(ctx.userDataPath, previous.path)) rmSync(previous.path, { recursive: true, force: true })
  }
  if (asideDir !== undefined) rmSync(asideDir, { recursive: true, force: true })
  for (const existing of renamed) await forgetExtension(ctx, existing.id)
  await recordExtension(ctx, entry, facts.name, facts.requestedCodes, pending.preApproved !== true || previousInSlot.length === 0)
  return { installed: true, entry }
}

/** Installs an unpacked extension from a folder the person picked. */
export async function installFromFolder (ctx: InstallContext, dir: string, where?: InstallWhere): Promise<InstallOutcome> {
  const refused = refusePrivateInstall(ctx)
  if (refused !== undefined) return refused
  const rawManifest = readManifestObject(parseManifestJson(readFileSync(join(dir, 'manifest.json'), 'utf8'), 'manifest.json'), dir)
  return await finishInstall(ctx, {
    rawManifest,
    source: { kind: 'unpacked', from: dir },
    updater: { kind: 'none', reason: 'unpacked extensions have no update mechanism' },
    slot: slotHash(Buffer.from(dir)),
    write: (targetDir, manifestJson) => { writeFolderCopy(dir, targetDir, manifestJson) }
  }, where)
}

/**
 * Installs from a `.crx` or `.zip` file the person picked. A `.crx` is
 * verified with `requirePublisherProof: false` -- a local file need not
 * have come from the Chrome Web Store, so only the developer proof
 * (crx.ts's own doc) is required. A `.zip` carries no signature at all: its
 * slot is derived from the file's own bytes, never from a claimed identity.
 */
export async function installFromFile (ctx: InstallContext, filePath: string, where?: InstallWhere, options: { readonly score?: CarriedScore } = {}): Promise<InstallOutcome> {
  return await installPackedFile(ctx, filePath, where, {}, options.score)
}

/** The judgement a site carries for its extension, for the one file whose SHA-256 (lowercase hex) is `fileSha256`. */
export interface CarriedScore extends ExtensionInstallScore {
  readonly fileSha256: string
}

/** The judgement as the question words it, only when it was given for these bytes: the score of one copy is never shown over another. */
export function scoreForFile (carried: CarriedScore | undefined, bytes: Uint8Array): ExtensionInstallScore | undefined {
  if (carried === undefined || carried.fileSha256 !== createHash('sha256').update(bytes).digest('hex')) return undefined
  return { level: carried.level, by: carried.by, carrier: carried.carrier }
}

/**
 * Installs an extension that ships unpacked with Orivon (bundled-folder.ts), loaded from its folder in the application where it is, so no
 * file of it is written; the folder must hold the manifest an install of its record would write. `carriedBy` is the package of the build that
 * carries it, recorded as its source; `pinned` puts its icon in the toolbar. With no `ask` there is no question (the person chose Orivon,
 * not this extension); with `ask` it is asked first, naming `ask.carrier`, in the tab `ask.where` names: the person pressed Add.
 */
export async function installBundled (ctx: InstallContext, bundled: { readonly folder: string, readonly path: string, readonly record: BundledRecord, readonly carriedBy?: BundledCarrier },
  options: { readonly pinned: boolean, readonly ask?: { readonly carrier: string, readonly where?: InstallWhere } }): Promise<InstallOutcome> {
  const refused = refusePrivateInstall(ctx)
  if (refused !== undefined) return refused
  const manifestKey = ownProperty(bundled.record.manifest, 'key', isString)
  const canonical = manifestKey === undefined ? undefined : canonicalizeManifestKey(manifestKey)
  if (canonical === undefined) return { installed: false, reason: 'the bundled extension carries no usable key' }
  const expected = bundledManifestText(bundled.record)
  return await finishInstall(ctx, {
    rawManifest: bundled.record.manifest,
    source: { kind: 'bundled', folder: bundled.folder, ...(bundled.carriedBy === undefined ? {} : bundled.carriedBy) },
    updater: { kind: 'none', reason: 'comes with Orivon' },
    slot: generateId(canonical),
    ...(options.ask === undefined ? { preApproved: true } : { carrier: options.ask.carrier }),
    pin: options.pinned,
    inPlace: bundled.path,
    write: (targetDir) => {
      if (expected === undefined || readFileSync(join(targetDir, 'manifest.json'), 'utf8') !== expected) {
        throw new Error(`the manifest.json in ${targetDir} is not the one its record gives (node scripts/build/fetch-bundled-extensions.mjs rebuilds it)`)
      }
    }
  }, options.ask?.where)
}

async function installPackedFile (ctx: InstallContext, filePath: string, where: InstallWhere | undefined, extra: Pick<PendingInstall, 'preApproved' | 'pin'>, carried?: CarriedScore): Promise<InstallOutcome> {
  const refused = refusePrivateInstall(ctx)
  if (refused !== undefined) return refused
  const bytes = Buffer.from(readFileSync(filePath))
  const isCrx = extname(filePath).toLowerCase() === '.crx'

  const crx = isCrx ? verifyCrx3(bytes, { requirePublisherProof: false }) : undefined
  const archive = crx?.archive ?? bytes
  const rawManifest = peekManifest(archive)
  // A keyed `.zip` lands in the SAME slot as an already-installed `.zip`/
  // `.crx` whose id (from its own canonicalized manifest key) matches --
  // an update, the same way a `.crx` with the same developer key always
  // has (registry.ts's own doc on `describeUpdater`'s wording for a `.zip`
  // entry). A key-less `.zip`, or one whose key resolves to no existing
  // `file` entry, keeps the previous behaviour: slotted by its own bytes,
  // so two different key-less `.zip`s never collide.
  const slot = crx?.id ?? slotForZipUpdate(ctx.userDataPath, rawManifest) ?? slotHash(bytes)

  const score = scoreForFile(carried, bytes)
  return await finishInstall(ctx, {
    rawManifest,
    source: { kind: 'file', fileName: filePath },
    updater: { kind: 'none', reason: 'installed from a local file' },
    slot,
    ...extra,
    ...(score === undefined ? {} : { score }),
    ...(crx === undefined ? {} : { developerPublicKey: crx.developerPublicKey }),
    write: (targetDir, manifestJson) => {
      unpackZip(archive, targetDir)
      writeManifestOver(targetDir, manifestJson)
    }
  }, where)
}

