// What happens to an installed app whose name moved (ADR-0056). The loader found the new manifest
// (`update-available`); this file judges the offer verified or not, asks the person, and on a yes
// has the loader fetch exactly the offered root, then installs it and reloads the origin's tabs.
// The old version keeps running until then, and the tabs are covered from the yes until the new page is ready. Electron-free: the questions, the tabs and the score
// provider come in through `AppUpdatesDeps`, the same split ../consent/update-outcomes.ts uses.

import { originFromUrl } from '../../broker/policy/origin.js'
import { contentCid } from '../../broker/policy/pin.js'
import type { ContentAddress, PinRecord } from '../../broker/policy/pin.js'
import { compareVersions } from '../../broker/policy/update.js'
import type { LoadResult, LoadUpdateAvailable } from '../../loader/index.js'
import type { QuietOffer, UpdateOfferRecord } from '../../loader/update-offer.js'
import { isQuiet, withQuiet } from '../../loader/update-offer.js'
import { canonicalContentId } from '../../standards/content-id.js'
import { updateTrust } from '../../trust/app-update-trust.js'
import type { UnverifiedReason } from '../../trust/app-update-trust.js'
import type { MixWarning } from '../../trust/score-mix.js'
import { originHost } from '../../trust/home-line.js'
import { scoreIdOf } from '../../trust/score-provider.js'
import type { ProviderVerdict } from '../../trust/score-provider.js'
import { describeCapabilityGrant } from '../consent/grant-prompt-render.js'
import type { DialogCaller } from '../consent/request-grant.js'
import { driveLoadResult } from '../consent/update-outcomes.js'
import type { UpdateOutcomeDeps } from '../consent/update-outcomes.js'
import { shownAt } from '../browsing/shown-name.js'
import { loadContextFor } from './app-install.js'
import { withOriginQueue } from './origin-queue.js'

/** An update the person has been offered and has not taken. */
export interface UpdateOffer {
  readonly origin: string
  readonly fromCid: string
  readonly toCid: string
  /** The version in use, when its pin is readable. */
  readonly fromVersion: string | undefined
  readonly toVersion: string
  /** The text record of the name this version comes from (`content.ipfs`, `content.bzz`); absent for the owner's contenthash. */
  readonly record?: LoadUpdateAvailable['record']
  /** The name the new manifest claims for itself: shown as a claim, never as who it is. */
  readonly claimedName: string
  /** The provider's level for this exact version, when it has one. */
  readonly level: number | undefined
  readonly verified: boolean
  readonly reasons: readonly UnverifiedReason[]
  /** What the Web3 Score providers warn of the offered version, shown with every question about it. */
  readonly warnings?: readonly MixWarning[]
  /** The `domain` the new manifest names: information, and the check only when the evaluation lists no names. */
  readonly newDomain: string | undefined
  /** The name the app is shown at, which the offered version's evaluation must list to be verified. */
  readonly shownName: string
  /** The Ethereum node or the name resolver that said where the name points, when it cannot prove its answers. */
  readonly unprovenBy?: string
}

/** Who said where the name points without proving it: the node that answered, or the name resolver, worded as `resolverWordsOf` words it. */
const unprovenByOf = (result: LoadUpdateAvailable, resolverWordsOf: (resolver: NonNullable<LoadUpdateAvailable['resolver']>) => string): string | undefined =>
  result.answeredBy !== undefined && !result.answeredBy.proven ? result.answeredBy.provider : result.resolver !== undefined && !result.resolver.proven ? resolverWordsOf(result.resolver) : undefined

/** `null` is a question nobody answered: the tab left, so the offer is raised again on the next visit. */
export interface UpdatePrompts {
  verified: (offer: UpdateOffer, caller?: DialogCaller) => Promise<{ readonly yes: boolean, readonly quiet: boolean } | null>
  notice: (offer: UpdateOffer, caller?: DialogCaller) => Promise<{ readonly quiet: boolean } | null>
  /** Trust & Force: `held` are the grants that carry over to the new version. */
  confirmForce: (offer: UpdateOffer, held: readonly string[], caller?: DialogCaller) => Promise<boolean>
  failed: (offer: UpdateOffer, reason: string, caller?: DialogCaller) => Promise<void>
}

/**
 * What the person sees while an update they took runs. The first of the two to be called settles it, and the other
 * then does nothing, so a caller may `end` in a `finally` after `reloadThenEnd` handed the tabs over.
 */
export interface UpdateCover {
  /** The update did not install: the cover goes, the old version keeps running, no tab reloads. */
  end: () => void
  /** The update installed: every tab of the origin, covered or not, reloads from the network, and a covered one is uncovered once its new page is ready. */
  reloadThenEnd: () => void
}

/** The first provider's verdict, with what every provider that is on warns about the same content. */
export type OfferedVerdict = ProviderVerdict & { readonly warnings?: readonly MixWarning[] }

export interface AppUpdatesDeps {
  /** What installing an applied update goes through: the three questions an update can still raise. `offerUpdate` is this file's own, set by the caller. */
  readonly outcome: UpdateOutcomeDeps
  /** The chosen provider's verdict on a page identifier of the app at `origin`, asked with no wait, and by the way that app's own requests take. */
  readonly verdictFor: (id: string | undefined, origin: string) => Promise<OfferedVerdict>
  readonly prompts: UpdatePrompts
  /** Covers every tab showing `origin`, in any window, the moment the person has said yes (`UpdateCover`). */
  readonly coverTabs: (origin: string, offer: UpdateOffer) => UpdateCover
  /** False in a private session: a tick lasts the session and writes nothing. */
  readonly persistQuiet: boolean
  /** How an offer words a name resolver that said where the name points without proving it: a resolver of the build the way a held question words it, the nodes it read through named, and an installed one by its own name. Left out, the resolver's own name. */
  readonly resolverWordsOf?: (resolver: NonNullable<LoadUpdateAvailable['resolver']>) => string
}

export type ApplyOutcome = { readonly ok: true } | { readonly ok: false, readonly reason: string }

/** What an install under the queue reports; `failure` is the reason to tell the person once the queue is free. */
type Applied = ApplyOutcome & { readonly failure?: string }

export interface AppUpdates {
  /**
   * The loader found a moved name: judge it, remember it, and ask unless the person has said not to.
   * Resolves when the question is answered. A Yes takes the origin's queue itself, so a caller that
   * holds it must start this outside it (`outsideOriginQueue`): an unanswered question then never
   * holds the queue, and `apply` from the key's popover is not stuck behind it.
   */
  offered: (result: LoadUpdateAvailable, caller?: DialogCaller) => Promise<void>
  pending: (origin: string) => UpdateOffer | undefined
  /** The name went back to the pinned content: drops the origin's offer. */
  withdraw: (origin: string) => void
  /** Takes the offer for `origin`, which must name exactly `toCid`: verified at once, unverified only after the Trust & Force confirmation. */
  apply: (origin: string, toCid: string, caller?: DialogCaller) => Promise<ApplyOutcome>
  /** Calls back when an origin's pending offer appears, changes or goes; returns the unsubscribe. */
  onChange: (listener: (origin: string) => void) => () => void
}

const cidId = (cid: string): string | undefined => {
  const value = canonicalContentId(cid)
  return value === undefined ? undefined : scoreIdOf({ kind: 'cid', value })
}

/**
 * The identifier the Web3 Score providers file an offered update under: its content id, or, for a version of content that moves under one identity (a feed), the content id the version's reader named while its word
 * counts (`LoadUpdateAvailable.scored`). A version no counted word names is asked about under nothing, and reads "not judged yet".
 */
const offeredIdOf = (result: LoadUpdateAvailable): string | undefined =>
  result.followed === true ? (result.scored !== undefined && canonicalContentId(result.scored) === canonicalContentId(result.toCid) ? cidId(result.scored) : undefined) : cidId(result.toCid)

/**
 * The identifier the Web3 Score providers file an installed app's pinned content under: its content id, or, when its address follows content to versions of its own (`ContentAddress.followed`, a feed), the hash of
 * the bundle the pin kept. The address's own id names a pointer, and the version the pin records (`ContentAddress.version`) answers whether the feed moved, not what the pin holds: it is the reader's word at the install,
 * and the bundle was fetched under the feed's identity, so only the hash of the files kept names them.
 */
const pinnedIdOf = (pin: Pick<PinRecord, 'bundleHash'>, content: ContentAddress): string | undefined =>
  content.followed === true ? scoreIdOf({ kind: 'bundle-hash', value: pin.bundleHash }) : cidId(contentCid(content))

export function createAppUpdates (deps: AppUpdatesDeps): AppUpdates {
  const { loader, broker } = deps.outcome
  const offers = new Map<string, UpdateOffer>()
  const listeners = new Set<(origin: string) => void>()
  const dismissed = new Set<string>()
  const asking = new Set<string>()
  const sessionQuiet = new Map<string, UpdateOfferRecord>()

  const changed = (origin: string): void => { for (const listener of listeners) listener(origin) }
  const keyOf = (origin: string, cid: string, verified: boolean): string => `${origin} ${cid} ${String(verified)}`

  async function judge (result: LoadUpdateAvailable): Promise<UpdateOffer> {
    const origin = result.canonicalOrigin
    const [pin, floor, verdict] = await Promise.all([loader.pinFor(origin), broker.versionFloorFor(origin), deps.verdictFor(offeredIdOf(result), origin)])
    const pinnedVerdict: ProviderVerdict = pin?.content === undefined ? { status: 'off' } : await deps.verdictFor(pinnedIdOf(pin, pin.content), origin)
    const at = shownAt(origin, offeredIdOf(result), false)
    const unproven = unprovenByOf(result, deps.resolverWordsOf ?? ((resolver) => resolver.provider))
    const trust = updateTrust({
      verdict,
      pinnedVerdict,
      versionOrder: compareVersions(result.manifest.version, floor),
      shownAt: at,
      newDomain: result.manifest.domain,
      originHost: originHost(origin),
      pointersVerified: result.pointersVerified,
      ...(verdict.warnings === undefined ? {} : { warnings: verdict.warnings })
    })
    return {
      origin,
      fromCid: result.fromCid,
      toCid: result.toCid,
      fromVersion: pin?.version,
      toVersion: result.manifest.version,
      ...(result.record === undefined ? {} : { record: result.record }),
      claimedName: result.manifest.name,
      level: verdict.status === 'judged' ? verdict.evaluation.trustlessity.level : undefined,
      verified: trust.verified,
      reasons: trust.verified ? [] : trust.reasons,
      ...(verdict.warnings === undefined || verdict.warnings.length === 0 ? {} : { warnings: verdict.warnings }),
      newDomain: result.manifest.domain,
      shownName: at.kind === 'name' ? at.name : originHost(origin),
      ...(unproven === undefined ? {} : { unprovenBy: unproven })
    }
  }

  async function quietFor (origin: string, cid: string, verified: boolean): Promise<boolean> {
    const remembered = sessionQuiet.get(origin)
    if (remembered !== undefined && isQuiet(remembered, cid, verified)) return true
    return deps.persistQuiet && isQuiet(await loader.quietOffers(origin), cid, verified)
  }

  async function keepQuiet (origin: string, offer: QuietOffer): Promise<void> {
    sessionQuiet.set(origin, withQuiet(sessionQuiet.get(origin) ?? { quiet: [] }, offer))
    if (deps.persistQuiet) await loader.keepQuiet(origin, offer)
  }

  /** Fetches the offered root, installs it and reloads the origin's tabs under `cover`. Runs inside the origin's queue; asks the person nothing but what an install itself raises. */
  async function applyLocked (offer: UpdateOffer, caller: DialogCaller | undefined, cover: UpdateCover): Promise<Applied> {
    const { origin } = offer
    const context = await loadContextFor(broker, origin)
    const result: LoadResult = await loader.applyUpdate(origin, offer.toCid, context)
    // The person has said yes to this very update, so the question about a changed bundle is answered.
    const driven = await driveLoadResult({ ...deps.outcome, reconsentPrompt: async () => true }, result, context, caller)
    if (driven.outcome === 'installed') {
      offers.delete(origin)
      changed(origin)
      cover.reloadThenEnd()
      return { ok: true }
    }
    if (driven.outcome === 'rejected') {
      if (driven.movedAgain === true) {
        offers.delete(origin)
        changed(origin)
        return { ok: false, reason: driven.reason }
      }
      return { ok: false, reason: driven.reason, failure: driven.reason }
    }
    return { ok: false, reason: 'declined' }
  }

  async function offered (result: LoadUpdateAvailable, caller?: DialogCaller): Promise<void> {
    const offer = await judge(result)
    const { origin } = offer
    offers.set(origin, offer)
    changed(origin)
    const key = keyOf(origin, offer.toCid, offer.verified)
    // One question per offer: a check that finds the same move while it is still open adds nothing.
    if (dismissed.has(key) || asking.has(key) || await quietFor(origin, offer.toCid, offer.verified)) return
    asking.add(key)
    try {
      await ask(offer, caller)
    } finally {
      asking.delete(key)
    }
  }

  async function ask (offer: UpdateOffer, caller: DialogCaller | undefined): Promise<void> {
    const { origin } = offer
    if (offer.verified) {
      const answer = await deps.prompts.verified(offer, caller)
      if (answer === null) return
      if (answer.yes) {
        await takeLocked(origin, offer.toCid, caller)
        return
      }
      dismissed.add(keyOf(origin, offer.toCid, true))
      if (answer.quiet) await keepQuiet(origin, { cid: offer.toCid, verified: true })
      return
    }
    const answer = await deps.prompts.notice(offer, caller)
    if (answer === null) return
    dismissed.add(keyOf(origin, offer.toCid, false))
    if (answer.quiet) await keepQuiet(origin, { cid: offer.toCid, verified: false })
  }

  /**
   * Takes the offer, but only if it is still the one pending. Every question to the person is
   * asked outside the origin's queue, so another tab of the app never waits on an answer; the
   * queue is held only for the install, which checks the offer again before it starts.
   */
  async function takeLocked (origin: string, toCid: string, caller: DialogCaller | undefined): Promise<ApplyOutcome> {
    const offer = offers.get(origin)
    if (offer === undefined || offer.toCid !== toCid) return { ok: false, reason: 'no such offer' }
    if (!offer.verified) {
      const held = (await broker.app.grants(origin)).map((grant) => describeCapabilityGrant(grant.capability, grant.patterns).message)
      if (!await deps.prompts.confirmForce(offer, held, caller)) return { ok: false, reason: 'declined' }
      if (caller !== undefined && !caller.stillOn(origin)) return { ok: false, reason: 'declined' }
    }
    // The person has said yes: the app's tabs say so at once, while the new version is still being fetched.
    const cover = deps.coverTabs(origin, offer)
    let outcome: Applied
    try {
      outcome = await withOriginQueue(origin, async (): Promise<Applied> => {
        const current = offers.get(origin)
        if (current === undefined || current.toCid !== toCid || current.verified !== offer.verified) return { ok: false, reason: 'no such offer' }
        return await applyLocked(current, caller, cover)
      })
    } finally {
      cover.end()
    }
    if (outcome.ok) return outcome
    if (outcome.failure !== undefined) await deps.prompts.failed(offer, outcome.failure, caller)
    return { ok: false, reason: outcome.reason }
  }

  return {
    offered,
    pending: (origin) => offers.get(origin),
    withdraw: (origin) => {
      if (offers.delete(origin)) changed(origin)
    },
    apply: async (origin, toCid, caller) => {
      if (originFromUrl(origin) !== origin) return { ok: false, reason: 'no such offer' }
      return await takeLocked(origin, toCid, caller)
    },
    onChange: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
