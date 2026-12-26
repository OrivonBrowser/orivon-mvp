// The extensions a Web3site carries. Their declaration names a `.crx` in the site's bundle and pins it by hash; the file is read
// from the bundle the loader fetched and verified, so no new network reach exists. What installs and updates the extension is the
// extension subsystem's (`../extensions/install-site-runner.ts`), reached through `SiteExtensions`, and what it asks is the
// extension install question, not the integration one. An extension has no row, record or bundle pin of its own under `<origin>#<id>` (only its `chrome-extension://` row), so
// this file is also where a site's extension is told from one the browser already holds, and where it is looked at again.
import { MAX_ASSET_BYTES } from '../../broker/policy/bundle-hash.js'
import type { Publisher } from '../../integrations/publisher.js'
import { judgePublisher } from '../../integrations/publisher.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import type { DialogCaller } from '../consent/request-grant.js'
import { buildInstallPlan } from './install-plan.js'
import type { InstallPlan, InstallPlanDeps, PlanItem } from './install-plan.js'
import { notRunnable } from './install-refusals.js'
import type { Refusal } from './install-refusals.js'
import type { FetchedBundle, IntegrationBundles } from './integration-bundles.js'
import type { UpdateOutcome } from './integration-updates.js'
import type { InstallRunDeps, InstallRunResult } from './install-runner.js'
import type { PublisherReader } from './publisher-reader.js'
import { alreadyAdded, bundleUnavailable, extensionNotAdded, fileMissing } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'

/** A `.crx` a declaration names, as read from the site's verified bundle. */
export interface CarriedFile {
  readonly origin: string
  readonly declarationId: string
  readonly crxPath: string
  /** The SHA-256 the declaration pins. */
  readonly hash: string
  readonly bytes: Uint8Array
  /** The judgement of the carrier, when it has one, for the copy these bytes are. */
  readonly score?: { readonly level: 1 | 2 | 3 | 4, readonly by: string, readonly carrier: string }
  /** Who publishes the site, read when the extension is added. */
  readonly publisher?: Publisher
  /** The origin whose version of this site's package this one takes the place of: the copy it carried moves here, keeping its data. */
  readonly movesFrom?: string
  /** Set only by the first-start install of the packages the build carries: what `../extensions/install-site-runner.ts`'s `SiteCrx.preinstall` says. */
  readonly preinstall?: { readonly holds: (name: string, origin: string) => boolean }
}

/** An installed extension that came from a site's declaration. */
export interface HeldCarried {
  /** The extension's id in the browser. */
  readonly id: string
  readonly name: string
  readonly origin: string
  readonly declarationId: string
  /** The hash of the file installed. */
  readonly hash: string
  /** A version the person declined, which is not asked about again. */
  readonly declinedHash?: string
  /** A file that was refused, which is not fetched again. */
  readonly refusedHash?: string
  /** Who published the site when the extension was added. */
  readonly publisher?: Publisher
}

/** The extensions installed from `origin`'s declarations, once each, in the order the browser lists them: what a person is offered to take away with the site. */
export function extensionsCarriedFrom (held: readonly HeldCarried[], origin: string): ReadonlyArray<{ readonly id: string, readonly name: string }> {
  return held.filter((each) => each.origin === origin).map(({ id, name }) => ({ id, name }))
}

export type CarriedInstall =
  | { readonly installed: true }
  | { readonly installed: false, readonly declined: boolean, readonly reason: string }

export type CarriedUpdate =
  | { readonly kind: 'absent' | 'current' | 'kept' | 'dismissed' }
  | { readonly kind: 'updated', readonly name: string, readonly from: string, readonly to: string, readonly asked: boolean }
  | { readonly kind: 'declined', readonly version: string }
  | { readonly kind: 'refused', readonly reason: string }

/** What the extension subsystem does for the extensions a site carries. */
export interface SiteExtensions {
  readonly installed: () => readonly HeldCarried[]
  readonly install: (file: CarriedFile, caller?: DialogCaller) => Promise<CarriedInstall>
  readonly update: (file: CarriedFile, caller?: DialogCaller) => Promise<CarriedUpdate>
  /** Notes that the site was looked at, and what the look found when there was something to say. */
  readonly checked: (id: string, result?: string, outcome?: { readonly refusedHash?: string, readonly current?: true }) => Promise<void>
}

/** A package made only of an extension, asked for by a page: the extension's own question is put in place of the page's sheet, and this is what the page's end of it is told with. */
export interface ExtensionsAsked {
  readonly package: string
  readonly title: string | undefined
  readonly hasGui: boolean
  readonly update: boolean
}

/** What a plan of extensions alone ends in; for a page's request (`page`), an Add or a Cancel says the extension's question was put. */
export function extensionsOnlyResult (plan: InstallPlan, extensions: CarriedResult, page: boolean): InstallRunResult {
  const asked = !page ? {} : { extensionsAsked: { package: plan.package?.name ?? '', title: plan.package?.record.title, hasGui: plan.package?.record.info?.gui !== undefined, update: plan.package?.replaces !== undefined } }
  if (extensions.outcome === 'installed') return { outcome: 'installed', ids: extensions.ids, bundleHash: undefined, ...asked }
  return extensions.outcome === 'cancelled' ? { ...extensions, ...asked } : extensions
}

export type CarriedResult =
  /** `notAdded`: why a further extension of the request was refused, for the person to be told. */
  | { readonly outcome: 'installed', readonly ids: readonly string[], readonly notAdded?: string }
  /** `declined`: the person turned the extension's question away. */
  | { readonly outcome: 'cancelled', readonly declined?: true }
  | { readonly outcome: 'refused', readonly refusals: readonly (Refusal | RunRefusal)[] }

/** The hash an extension's declaration pins. */
const pinOf = (item: PlanItem): string => item.declaration.type === 'extension' ? item.declaration.hash : ''

export const isCarried = (item: PlanItem): boolean => item.declaration.type === 'extension'

/** The carrier's judgement as the extension question words it: the level the providers give the site, by whom, only when both are known. */
function scoreOf (plan: InstallPlan): CarriedFile['score'] {
  const badge = plan.score.badge
  return badge === undefined || badge.level === null || badge.by === undefined ? undefined : { level: badge.level, by: badge.by, carrier: formatOriginForDisplay(plan.origin) }
}

/** The tab a question is drawn in, as the caller is handed it. */
export interface CarriedRequest {
  readonly hintedUrl: string
  readonly caller?: DialogCaller | undefined
  readonly signal?: AbortSignal | undefined
}

export interface CarriedInstallDeps {
  readonly bundles: Pick<IntegrationBundles, 'stage' | 'readFetched'>
  readonly siteExtensions?: SiteExtensions | undefined
  readonly publisher?: PublisherReader | undefined
}

/** The declaration of `item` as a file read from `bundle`, or why it cannot be. */
async function fileOf (deps: Pick<CarriedInstallDeps, 'bundles'>, plan: InstallPlan, item: PlanItem, bundle: FetchedBundle): Promise<{ readonly file: Omit<CarriedFile, 'publisher'> } | { readonly refusal: RunRefusal }> {
  const { declaration } = item
  if (declaration.type !== 'extension') return { refusal: fileMissing(plan.origin, item.id) }
  const bytes = await deps.bundles.readFetched(bundle, declaration.crx, MAX_ASSET_BYTES)
  if (bytes === undefined) return { refusal: fileMissing(plan.origin, declaration.crx) }
  const score = scoreOf(plan)
  return { file: { origin: plan.origin, declarationId: declaration.id, crxPath: declaration.crx, hash: declaration.hash, bytes, ...(score === undefined ? {} : { score }) } }
}

/**
 * Adds the extensions a plan lists, each under the extension install question and each held to the hash its declaration pins. One
 * the browser holds already from the same declaration is left out. What comes of the first that is refused or declined is the
 * result unless an earlier one was added.
 */
export async function installCarried (deps: CarriedInstallDeps, plan: InstallPlan, items: readonly PlanItem[], request: CarriedRequest): Promise<CarriedResult> {
  const extensions = deps.siteExtensions
  if (extensions === undefined) return { outcome: 'refused', refusals: [notRunnable('extension')] }
  const held = extensions.installed()
  const fresh = items.filter((item) => !held.some((each) => each.origin === plan.origin && each.declarationId === item.declaration.id))
  if (fresh.length === 0) return { outcome: 'refused', refusals: [alreadyAdded(items.map((item) => item.declaration.name).join(', '))] }
  const staged = await deps.bundles.stage(plan.read, request.hintedUrl, request.signal)
  if (!staged.ok) return { outcome: 'refused', refusals: [bundleUnavailable(plan.origin, staged.reason)] }
  try {
    const publisher = await publisherOf(deps, plan.origin, request.signal)
    const ids: string[] = []
    const ended = (more: CarriedResult): CarriedResult => ids.length > 0 ? { outcome: 'installed', ids, ...(more.outcome === 'refused' ? { notAdded: more.refusals.map((refusal) => refusal.words).join(' ') } : {}) } : more
    for (const item of fresh) {
      const read = await fileOf(deps, plan, item, staged)
      if ('refusal' in read) return ended({ outcome: 'refused', refusals: [read.refusal] })
      const movesFrom = plan.package?.replaces
      const added = await extensions.install({ ...read.file, ...(publisher === undefined ? {} : { publisher }), ...(movesFrom === undefined ? {} : { movesFrom }) }, request.caller)
      if (added.installed) ids.push(item.id)
      else return ended(added.declined ? { outcome: 'cancelled', declined: true } : { outcome: 'refused', refusals: [extensionNotAdded(added.reason)] })
    }
    return { outcome: 'installed', ids }
  } finally {
    await staged.discard()
  }
}

async function publisherOf (deps: Pick<CarriedInstallDeps, 'publisher'>, origin: string, signal: AbortSignal | undefined): Promise<Publisher | undefined> {
  try {
    const read = await deps.publisher?.(origin, signal)
    return read?.ok === true ? read.publisher : undefined
  } catch {
    return undefined
  }
}

// --- the look at a site's extensions ------------------------------------------------------------------------------------------

export interface CarriedUpdateDeps extends InstallPlanDeps {
  readonly bundles: Pick<IntegrationBundles, 'stage' | 'readFetched'>
  readonly siteExtensions: SiteExtensions
  readonly publisher: PublisherReader
  readonly ask: InstallRunDeps['ask']
  /** Whether `origin` is never looked at (`UpdateExtras.paused`). */
  readonly paused: (origin: string) => boolean
  /** The tab a question about `origin` is drawn in, when one is open. */
  readonly callerFor?: ((origin: string) => DialogCaller | undefined) | undefined
}

export interface CarriedUpdates {
  /** The origins that carry an installed extension, for the watch. */
  readonly origins: () => readonly string[]
  /** Looks at the extensions installed from `origin`: the publisher first, then the file the declaration pins now. */
  readonly check: (origin: string, caller?: DialogCaller, signal?: AbortSignal) => Promise<UpdateOutcome>
}

const BOUND_MS = 30_000

const HELD_BACK = 'Orivon could not record who publishes the site that carries it, so it does not take new versions of it.'

export function createCarriedUpdates (deps: CarriedUpdateDeps): CarriedUpdates {
  const checking = new Set<string>()
  const planDeps: InstallPlanDeps = { ...deps, skipRunnableGate: true }
  const heldAt = (origin: string): readonly HeldCarried[] => deps.siteExtensions.installed().filter((each) => each.origin === origin)

  /** The extensions of the site whose publisher is still the one recorded; the others are told why they wait. */
  async function trusted (origin: string, held: readonly HeldCarried[], signal: AbortSignal | undefined): Promise<readonly HeldCarried[]> {
    const read = await deps.publisher(origin, signal)
    const kept: HeldCarried[] = []
    for (const each of held) {
      const verdict = judgePublisher(each.publisher, read)
      // A look that could not read the owner moves nothing and records nothing: the next look reads it again.
      if (verdict === 'same') kept.push(each)
      else if (verdict !== 'unread') await deps.siteExtensions.checked(each.id, verdict === 'changed' ? `${origin} has a new publisher, so new versions of it are not taken. Remove it and add it again to follow the new publisher.` : HELD_BACK)
    }
    return kept
  }

  async function check (origin: string, caller?: DialogCaller, signal?: AbortSignal): Promise<UpdateOutcome> {
    if (deps.integrations.privateSession || checking.has(origin) || heldAt(origin).length === 0) return { outcome: 'none' }
    if (deps.paused(origin)) return { outcome: 'paused' }
    checking.add(origin)
    try {
      const planned = await buildInstallPlan(planDeps, { hintedUrl: origin, boundMs: BOUND_MS })
      if (!planned.ok || planned.plan.origin !== origin) return { outcome: 'none' }
      const { plan } = planned
      const due: { readonly held: HeldCarried, readonly item: PlanItem }[] = []
      for (const held of await trusted(origin, heldAt(origin), signal)) {
        const item = plan.items.find((candidate) => candidate.declaration.id === held.declarationId && candidate.declaration.type === 'extension')
        // A site that no longer declares an extension leaves it as it is: it keeps running the version it was added at.
        if (item === undefined || item.declaration.type !== 'extension') continue
        if (item.refusals.length > 0) {
          console.warn(`[integrations] ${origin} offers a version of ${held.name} that is not offered to the person: ${item.refusals.map((refusal) => refusal.words).join(' ')}`)
          continue
        }
        if (item.declaration.hash === held.hash) await deps.siteExtensions.checked(held.id, 'up to date', { current: true })
        else if (item.declaration.hash !== held.declinedHash && item.declaration.hash !== held.refusedHash) due.push({ held, item })
      }
      return due.length === 0 ? { outcome: 'none' } : await move(plan, due, origin, caller, signal)
    } finally {
      checking.delete(origin)
    }
  }

  async function move (plan: InstallPlan, due: readonly { readonly held: HeldCarried, readonly item: PlanItem }[], origin: string, given: DialogCaller | undefined, signal: AbortSignal | undefined): Promise<UpdateOutcome> {
    const caller = given ?? deps.callerFor?.(origin)
    const staged = await deps.bundles.stage(plan.read, origin, signal)
    if (!staged.ok) return { outcome: 'refused', words: [bundleUnavailable(origin, staged.reason).words] }
    try {
      const updated: string[] = []
      const words: string[] = []
      let kept = false
      for (const { held, item } of due) {
        const read = await fileOf(deps, plan, item, staged)
        if ('refusal' in read) {
          words.push(read.refusal.words)
          await deps.siteExtensions.checked(held.id, read.refusal.words, { refusedHash: pinOf(item) })
          continue
        }
        const result = await deps.siteExtensions.update({ ...read.file, ...(held.publisher === undefined ? {} : { publisher: held.publisher }) }, caller)
        if (result.kind === 'updated') {
          updated.push(item.id)
          if (!result.asked) await deps.ask(caller, { kind: 'notice', title: `${result.name} was updated`, message: `${formatOriginForDisplay(origin)} carries version ${result.to} of ${result.name}, which asks for no more than version ${result.from} did, so it is installed.`, buttons: ['OK'], cancelId: 0 }, signal).catch(() => undefined)
        } else if (result.kind === 'declined' || result.kind === 'kept') {
          kept = true
        } else if (result.kind === 'refused') {
          console.warn(`[integrations] ${held.name} was not updated from ${origin}: ${result.reason}`)
          words.push(result.reason)
          await deps.siteExtensions.checked(held.id, result.reason, { refusedHash: pinOf(item) })
        }
      }
      if (updated.length > 0) return { outcome: 'updated', ids: updated, bundleHash: undefined }
      if (words.length > 0) return { outcome: 'refused', words }
      return kept ? { outcome: 'kept' } : { outcome: 'none' }
    } finally {
      await staged.discard()
    }
  }

  return { origins: () => [...new Set(deps.siteExtensions.installed().map((each) => each.origin))], check }
}
