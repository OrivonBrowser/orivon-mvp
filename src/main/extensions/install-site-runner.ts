// Installs and updates an extension a Web3site carries: the `.crx` the site's declaration names, read from the site's verified
// bundle by the caller, so nothing here touches a network. The declaration pins the file by SHA-256; the file is held to it
// before it is read as a package, and a new file arrives only under a new pinned hash. The rest is the install every other
// source ends in (`finishInstall`), with the developer's proof alone required, as for a local file.
import { createHash } from 'node:crypto'
import { dirname } from 'node:path'
import { compareVersions } from '../../broker/policy/update.js'
import { readExtensionManifest, updateRequiresConsent } from '../../broker/policy/extension-manifest.js'
import type { ExtensionInstallScore } from '../../broker/policy/extension-install-description.js'
import type { Publisher } from '../../integrations/publisher.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import { verifyCrx3 } from './crx.js'
import type { VerifiedCrx3 } from './crx.js'
import { readBaseManifestText } from './effective-manifest-runner.js'
import { readExtensionFacts } from './extensions-view-runner.js'
import { PRIVATE_INSTALL_REASON, refusePrivateInstall } from './install-private.js'
import { DECLINED_REASON, DISMISSED_REASON, finishInstall, scoreForFile } from './install-runner.js'
import type { InstallContext, InstallWhere, PendingInstall } from './install-runner.js'
import { describeWhatIsNew, withRemoved } from './install-store-runner.js'
import { patchSiteUpdater, readRegistry } from './registry-runner.js'
import type { InstalledExtension } from './registry.js'
import { isMessageReference, peekManifest, peekMessage, unpackZip, writeManifestOver } from './unpack-runner.js'

/** The file a site's declaration names, as read from the site's verified bundle. */
export interface SiteCrx {
  /** The canonical origin of the site that carries it. */
  readonly origin: string
  /** The declaration's id, which names the extension within the site. */
  readonly declarationId: string
  /** The path the declaration names in the site's bundle. */
  readonly crxPath: string
  /** The SHA-256 (lower-case hex) the declaration pins. */
  readonly hash: string
  readonly bytes: Uint8Array
  /** The carrier's judgement, shown with the question for these bytes only. */
  readonly score?: ExtensionInstallScore
  /** Who publishes the site now, recorded at the add as the baseline every later version is compared with. Absent: none is recorded and no later version is taken. */
  readonly publisher?: Publisher
  /** The origin whose version of this package this site takes the place of: the copy it carried is moved here as an update of it, keeping its id and data. */
  readonly movesFrom?: string
  /**
   * Set only by the first-start install of the packages this build carries (`../preinstalled/start.ts`), never by a request: the question is answered as Add answers it and is not
   * drawn, the copy is pinned to the toolbar as the default profile pinned one, and a copy the browser carried unpacked from before (`source.kind === 'bundled'`, from the same file, under a
   * package name `holds` says this site holds) is taken over by the site's copy: it keeps its id, its choices and its data, and no second copy is made.
   */
  readonly preinstall?: { readonly holds: (name: string, origin: string) => boolean }
}

export type SiteInstallOutcome =
  | { readonly installed: true, readonly entry: InstalledExtension }
  /** `declined`: the person pressed Cancel, or the question was closed unanswered; neither is a refusal. */
  | { readonly installed: false, readonly reason: string, readonly declined: boolean }

export type SiteUpdateOutcome =
  /** No extension installed came from this declaration. */
  | { readonly kind: 'absent' }
  /** The declared hash is the one installed. */
  | { readonly kind: 'current' }
  /** The version is the person's to decide and they declined it earlier. */
  | { readonly kind: 'kept' }
  /** `name` is the one the person reads: the manifest's, with a message reference resolved. */
  | { readonly kind: 'updated', readonly entry: InstalledExtension, readonly name: string, readonly from: string, readonly to: string, readonly asked: boolean }
  /** The person pressed Cancel on the question this version asked. */
  | { readonly kind: 'declined', readonly version: string }
  /** The question ended with no press (its tab closed): nothing is recorded, and the next look asks again. */
  | { readonly kind: 'dismissed' }
  | { readonly kind: 'refused', readonly reason: string }

const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

const refusal = (reason: string): { readonly ok: false, readonly reason: string } => ({ ok: false, reason: `install refused: ${reason}` })

type Read =
  | { readonly ok: true, readonly crx: VerifiedCrx3, readonly rawManifest: Record<string, unknown> }
  | { readonly ok: false, readonly reason: string }

/** The package inside `site.bytes`, once the bytes are the file the declaration pins and carry the developer's proof. */
function readCarried (site: SiteCrx): Read {
  if (sha256Of(site.bytes) !== site.hash) return refusal(`${site.crxPath} is not the file ${site.origin} pinned: its hash is different`)
  try {
    const crx = verifyCrx3(Buffer.from(site.bytes), { requirePublisherProof: false })
    return { ok: true, crx, rawManifest: peekManifest(crx.archive) }
  } catch (error) {
    return refusal(`${site.crxPath} is not a package Orivon can read: ${error instanceof Error ? error.message : String(error)}`)
  }
}

const carriedFrom = (site: SiteCrx) => (entry: InstalledExtension): boolean =>
  entry.source.kind === 'site' && entry.source.origin === site.origin && entry.source.declarationId === site.declarationId

function pendingOf (site: SiteCrx, read: Extract<Read, { ok: true }>, preApproved: boolean, result: string, publisher: Publisher | undefined, pin?: boolean): PendingInstall {
  const score = scoreForFile(site.score === undefined ? undefined : { ...site.score, fileSha256: site.hash }, site.bytes)
  const name = typeof read.rawManifest['name'] === 'string' ? read.rawManifest['name'] : ''
  const description = typeof read.rawManifest['description'] === 'string' ? read.rawManifest['description'] : ''
  const words = {
    ...(isMessageReference(name) ? { name: peekMessage(read.crx.archive, read.rawManifest, name) } : {}),
    ...(isMessageReference(description) ? { description: peekMessage(read.crx.archive, read.rawManifest, description) } : {})
  }
  return {
    words,
    rawManifest: read.rawManifest,
    source: { kind: 'site', origin: site.origin, declarationId: site.declarationId, crxPath: site.crxPath, hash: site.hash },
    updater: { kind: 'site', lastCheckedAt: Date.now(), lastResult: result, ...(publisher === undefined ? {} : { publisher }) },
    slot: read.crx.id,
    developerPublicKey: read.crx.developerPublicKey,
    preApproved,
    carrier: formatOriginForDisplay(site.origin),
    ...(pin === undefined ? {} : { pin }),
    ...(score === undefined ? {} : { score }),
    write: (targetDir, manifestJson) => {
      unpackZip(read.crx.archive, targetDir)
      writeManifestOver(targetDir, manifestJson)
    }
  }
}

/** Whether `held` is the copy the browser carried unpacked from the very file `site` pins, under a package name the first-start install says `site` holds. */
const takenOver = (held: InstalledExtension, site: SiteCrx): boolean =>
  site.preinstall !== undefined && held.source.kind === 'bundled' && held.source.package !== undefined && held.source.declaration === site.declarationId && held.source.hash === site.hash &&
  site.preinstall.holds(held.source.package, site.origin)

/** Whether `held` is the copy the version this one replaces carried under the same declaration. */
const movesOn = (held: InstalledExtension, site: SiteCrx): boolean =>
  held.source.kind === 'site' && held.source.origin === site.movesFrom && held.source.declarationId === site.declarationId

/**
 * Adds the extension a site carries, asking the person the install question first. The bytes must be the file the declaration
 * pins, and an extension already installed (from anywhere) is never replaced: its updates stay with whoever delivers them. The one
 * exception is the first-start install taking over the copy the browser carried unpacked (`SiteCrx.preinstall`): the same file, in the same
 * slot, so its choices, grants and data stay with it, with no question and nothing newly allowed.
 */
export async function installFromSite (ctx: InstallContext, site: SiteCrx, where?: InstallWhere): Promise<SiteInstallOutcome> {
  const refused = (reason: string): SiteInstallOutcome => ({ installed: false, reason, declined: false })
  if (refusePrivateInstall(ctx) !== undefined) return refused(PRIVATE_INSTALL_REASON)
  const read = readCarried(site)
  if (!read.ok) return refused(read.reason)
  const held = readRegistry(ctx.userDataPath).find((entry) => entry.id === read.crx.id)
  if (held !== undefined && movesOn(held, site)) {
    const moved = await applyFile(ctx, held, site, read, where)
    return moved.kind === 'updated'
      ? { installed: true, entry: moved.entry }
      : { installed: false, declined: moved.kind === 'declined' || moved.kind === 'dismissed', reason: moved.kind === 'refused' ? moved.reason : DECLINED_REASON }
  }
  const adopts = held !== undefined && takenOver(held, site)
  if (held !== undefined && !adopts) {
    return refused(`install refused: ${held.name} is installed already. Remove it before adding the copy ${site.origin} carries.`)
  }
  const asked: InstallContext = site.preinstall === undefined ? ctx : { ...ctx, prompt: async () => true }
  const outcome = await finishInstall(asked, pendingOf(site, read, adopts, adopts ? 'taken over from the copy carried unpacked' : 'installed', site.publisher, site.preinstall === undefined ? undefined : true), where)
  return outcome.installed ? outcome : { installed: false, reason: outcome.reason, declined: outcome.reason === DECLINED_REASON || outcome.reason === DISMISSED_REASON }
}

/** Notes that the site was looked at, with what the look found when it found something to say. */
export async function recordSiteCheck (ctx: Pick<InstallContext, 'userDataPath'>, id: string, result?: string, outcome: SiteCheckOutcome = {}): Promise<void> {
  await patchSiteUpdater(ctx.userDataPath, id, {
    lastCheckedAt: Date.now(),
    ...(result === undefined ? {} : { lastResult: result }),
    ...(outcome.refusedHash === undefined ? {} : { refusedHash: outcome.refusedHash }),
    // The site is back at the installed file: what was held against a different one no longer applies.
    ...(outcome.current === true ? { declinedHash: null, refusedHash: null } : {})
  })
}

export interface SiteCheckOutcome {
  /** The hash of a file that was refused, so the next look does not fetch it again. */
  readonly refusedHash?: string
  /** The site pins the file that is installed. */
  readonly current?: true
}


/**
 * Moves the extension a declaration installed to the file the declaration pins now. A version that asks for no more than the
 * installed one does is installed with no question; one that widens what it may do (`updateRequiresConsent`) asks the install
 * question again, and a no keeps the old version and is not asked about that hash again. The file must be the pinned bytes,
 * the same developer's, and not older than what is installed.
 */
export async function updateFromSite (ctx: InstallContext, site: SiteCrx, where?: InstallWhere): Promise<SiteUpdateOutcome> {
  if (refusePrivateInstall(ctx) !== undefined) return { kind: 'refused', reason: PRIVATE_INSTALL_REASON }
  const entry = readRegistry(ctx.userDataPath).find(carriedFrom(site))
  if (entry === undefined || entry.source.kind !== 'site') return { kind: 'absent' }
  if (entry.source.hash === site.hash) {
    await recordSiteCheck(ctx, entry.id, 'up to date', { current: true })
    return { kind: 'current' }
  }
  if (entry.updater.kind === 'site' && entry.updater.declinedHash === site.hash) return { kind: 'kept' }
  const read = readCarried(site)
  if (!read.ok) return { kind: 'refused', reason: read.reason }
  return await applyFile(ctx, entry, site, read, where)
}

/** Moves `entry` to the file `read`: asked only when it may do more than the installed version. */
async function applyFile (ctx: InstallContext, entry: InstalledExtension, site: SiteCrx, read: Extract<Read, { ok: true }>, where?: InstallWhere): Promise<Extract<SiteUpdateOutcome, { kind: 'updated' | 'declined' | 'dismissed' | 'refused' }>> {
  if (read.crx.id !== entry.id) return { kind: 'refused', reason: `install refused: ${site.crxPath} is another extension than ${entry.name}, so it is not an update of it` }
  const next = readExtensionManifest(read.rawManifest)
  if (!next.ok) return { kind: 'refused', reason: `manifest refused: ${next.reason}` }
  if (compareVersions(next.facts.version, entry.version) === -1) return { kind: 'refused', reason: `install refused: ${site.crxPath} is an older version than the ${entry.version} installed` }
  const baseText = readBaseManifestText(dirname(entry.path))
  const approved = baseText === undefined ? undefined : readExtensionManifest(JSON.parse(baseText))
  // The kept manifest lacks the permissions removed from the loaded copy, which the person approved too.
  const before = approved?.ok === true ? withRemoved(approved.facts, entry.stripped.permissions) : undefined
  const widens = before === undefined || updateRequiresConsent(before, next.facts)
  // A copy that moves to another site is compared with who publishes that site from now on.
  const publisher = movesOn(entry, site) ? site.publisher : entry.updater.kind === 'site' ? entry.updater.publisher : undefined
  const outcome = await finishInstall(ctx, pendingOf(site, read, !widens, `updated to ${next.facts.version}`, publisher), where)
  if (outcome.installed) {
    const { resolvedName } = await readExtensionFacts(outcome.entry)
    return { kind: 'updated', entry: outcome.entry, name: resolvedName === '' ? outcome.entry.name : resolvedName, from: entry.version, to: next.facts.version, asked: widens }
  }
  if (outcome.reason === DISMISSED_REASON) return { kind: 'dismissed' }
  if (outcome.reason !== DECLINED_REASON) return { kind: 'refused', reason: outcome.reason }
  const added = before === undefined ? 'more access' : describeWhatIsNew(before, next.facts, ctx)
  await patchSiteUpdater(ctx.userDataPath, entry.id, { lastCheckedAt: Date.now(), lastResult: `version ${next.facts.version} needs your approval: ${added}`, declinedHash: site.hash })
  return { kind: 'declined', version: next.facts.version }
}
