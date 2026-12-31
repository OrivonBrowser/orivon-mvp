// What one load() can end in: the seven outcomes src/loader/index.ts routes
// to. A pending outcome carries everything installing needs, so a caller
// acting on the person's answer never fetches again.

import type { CapabilityKind, Integration, Manifest } from '../contracts/index.js'
import type { BundleTree } from '../broker/policy/bundle-hash.js'
import type { ContentAddress, PinRecord } from '../broker/policy/pin.js'
import type { PatternSet } from '../broker/policy/update.js'
import type { DdocDeclaration } from './ddoc-declaration.js'
import type { StagedAsset } from './fetch/bundle.js'

/** A new row of the load order, a content identity its pages are judged under, others' servers it reads, or names it is now asked for that the browser opened itself. */
export type LoadingChange = 'rows' | 'identity' | 'endpoints' | 'names'

/** One integration, in both declarations, whose newer one asks for more than the older. */
export interface IntegrationWidening {
  readonly id: string
  /** It now asks to keep running with no tab of the site open. */
  readonly background?: true
  /** It now runs another way: its effective hosting differs, which is not the same as its `hosting` member differing. */
  readonly hosting?: true
  /** The codes it newly uses, or that were optional and are now mandatory. */
  readonly uses?: readonly string[]
  /** The capability kinds it newly lists, or lists over more than the declaration the person accepted (a pattern that one does not cover, a higher quota, socket count or curve list). */
  readonly capabilities?: readonly CapabilityKind[]
  /** A name resolver now lists web hosts (gateways) the declaration the person accepted did not list. */
  readonly gateways?: readonly string[]
  /** A name resolver now says its names are written another way (`writtenAs`): what the added or changed forms look like, such as `name@place`. */
  readonly writtenAs?: readonly string[]
  /** A protocol or data gatherer now has more say in how sites load. */
  readonly loading?: readonly LoadingChange[]
  /** What it newly supplies: a code, namespace, scheme, tunnel kind, payment leg, record type or score output it did not list, or the code a standard now defines. */
  readonly provides?: readonly string[]
  /** It now reaches somewhere it did not: another endpoint, search or suggest address, score address or feed. */
  readonly reach?: true
  /** An account now has a descriptor that no earlier descriptor covered: a key path, capability, holder, transport, algorithm mode or scheme, chain or network it did not have. */
  readonly keys?: true
  /** It now has a panel the browser draws inside a confirmation, or another one. */
  readonly panel?: true
  /** A standard now defines its code by another module (its hash differs), so a group already granted can mean something else. */
  readonly definition?: true
}

/**
 * What an update changes in the integrations a site declares, against the manifest that was pinned. Only on
 * a result whose manifest differs from the pinned one in a declaration; a first install carries none.
 * What a person installed is measured by `integrationWideningFrom` against the declaration they saw, never
 * by this: the pinned manifest moves with the site, the installed declaration only when they say yes.
 */
export interface IntegrationsChanged {
  /** Integrations under an id the pinned manifest did not declare. */
  readonly added: readonly { readonly id: string, readonly type: Integration['type'] }[]
  readonly widened: readonly IntegrationWidening[]
  /** Every integration in both manifests whose declaration hash differs, the widened ones included. */
  readonly hashChanged: readonly string[]
  /** The pinned manifest could not be read back, so nothing was compared: the lists above are empty because of that, not because nothing changed. */
  readonly unreadable?: true
}

export interface LoadInstalled {
  /** Set when the update changed what the site's integrations declare. */
  readonly integrationsChanged?: IntegrationsChanged
  readonly outcome: 'installed'
  readonly canonicalOrigin: string
  readonly manifest: Manifest
  readonly pin: PinRecord
  /**
   * True only when this install is a below-floor version the user has
   * already chosen, at least once, to accept from this origin
   * (decideUpdate()'s `rollback-notice`). Absent for every other
   * install -- the caller uses this to show an ongoing, passive,
   * non-blocking notice, never a prompt (the owner's own "warn every time,
   * but never require a click" framing). Never present alongside a TOFU or
   * ordinary `silent` install.
   *
   * A caller that ignores this field still gets a SAFE install --
   * decideUpdate() only reaches `rollback-notice` once it has confirmed the
   * update neither widens authority nor changes the bundle in a way that
   * would need reconsent (`ADR-0013`). What a caller loses by ignoring it is purely
   * the ongoing visibility the owner asked for -- the user never being told
   * they are still running an origin's below-floor version -- which is the
   * entire reason this outcome is distinguished from an ordinary `installed`
   * result rather than folded into it. A future caller keyed only on
   * `outcome === 'installed'` (an `installFromHint`-shaped helper, say) has
   * to consciously decide to drop that visibility, not do it by accident.
   */
  readonly rollbackNotice?: true
  /**
   * Registering the bundle to be served from the pin failed (`CreateLoaderOptions.onInstalled` threw). The bundle is on disk and
   * pinned, so an ordinary install goes on and the next start restores serving; a first visit takes it for a failed install and
   * grants nothing, since the app could not open.
   */
  readonly servingFailed?: true
  /**
   * Set by `src/main/install/app-install.ts`, never by this loader: this
   * install is what registered the origin with the broker this session. A
   * tab built before that has no app-tab flag, so it runs without its
   * shims until it reloads once.
   */
  readonly newlyRegistered?: true
}

export interface LoadNeedsReconsent {
  /** Set when the update changed what the site's integrations declare. */
  readonly integrationsChanged?: IntegrationsChanged
  readonly outcome: 'needs-reconsent'
  readonly canonicalOrigin: string
  readonly manifest: Manifest
  readonly tree: BundleTree
  /** Every leaf, waiting in staging -- so a caller can persist after approval without re-fetching. */
  readonly entries: readonly StagedAsset[]
  /** The hash tree the site published with this bundle, stored beside the pin on approval. */
  readonly declaration: DdocDeclaration | undefined
  /** Where the bundle came from when it was fetched from IPFS, pinned with it on approval. */
  readonly content: ContentAddress | undefined
}

export interface LoadNeedsCapabilityPrompt {
  /** Set when the update changed what the site's integrations declare. */
  readonly integrationsChanged?: IntegrationsChanged
  readonly outcome: 'needs-capability-prompt'
  readonly canonicalOrigin: string
  readonly manifest: Manifest
  readonly tree: BundleTree
  readonly entries: readonly StagedAsset[]
  readonly declaration: DdocDeclaration | undefined
  readonly content: ContentAddress | undefined
  /**
   * What the new manifest declares, without a kind the person switched off and holds nothing of: the question is about
   * these kinds, and accepting grants these and no other. The prompt's own job to render, not this file's.
   */
  readonly requestedPatterns: PatternSet
}

/**
 * T19: a below-floor version is a warned CHOICE the first time for a given
 * origin -- proceed with this older version, or keep what's cached -- never
 * a hard block. Carries `tree`/`entries`/`manifest` for the same
 * reason `LoadNeedsReconsent`/`LoadNeedsCapabilityPrompt` carry them --
 * so a caller doesn't have to re-fetch to act on the choice.
 *
 * NOT the same reason, though: for those two, approving is terminal --
 * `widensAuthority`/`isSameBundle` (`ordinaryEscalation`, `update.ts`)
 * already ran, so persisting the result on approval is safe. Here they have
 * NOT run yet -- `decideUpdate` returns `rollback-choice` before either
 * check, so this manifest could also widen capabilities. Approving must
 * record the acknowledgement and let `decideUpdate` run again (this time
 * reaching `ordinaryEscalation`), never persist this result directly.
 */
export interface LoadNeedsRollbackChoice {
  /** Set when the update changed what the site's integrations declare. */
  readonly integrationsChanged?: IntegrationsChanged
  readonly outcome: 'needs-rollback-choice'
  readonly canonicalOrigin: string
  readonly manifest: Manifest
  readonly tree: BundleTree
  readonly entries: readonly StagedAsset[]
  readonly declaration: DdocDeclaration | undefined
  readonly content: ContentAddress | undefined
  /** The origin's own floor, so a prompt can say what's already been seen, not just what's being offered now. */
  readonly versionFloor: string
}

export interface LoadRejected {
  readonly outcome: 'rejected'
  /**
   * Developer-facing, same stance as fetch/bundle.ts's FetchBundleRejected --
   * and, additionally, never a host filesystem path. Every other rejection
   * here is a string this module wrote about the fetch or the manifest; the
   * storage one is the only place a raw node:fs message could reach this
   * field, and installAndNotify (./cache/install.ts) logs that message rather
   * than returning it.
   */
  readonly reason: string
  /** The name moved again between an offer and its download; the offer is stale and a later check makes a fresh one. */
  readonly movedAgain?: true
}

/** This origin was checked less than `updateCheckIntervalMs` ago, or its host answered the conditional manifest request with 304; no bundle was fetched and nothing changed. */
export interface LoadUpToDate {
  readonly outcome: 'up-to-date'
  readonly canonicalOrigin: string
  /** Set when the name was read just now and leads to the content already pinned, so an offer made for it earlier no longer stands. */
  readonly atPinnedContent?: true
}

/**
 * An installed app's name now points at other content. Only the new manifest was fetched: the
 * person is asked before the bundle is, and `Loader.applyUpdate` fetches it for `toCid`.
 */
export interface LoadUpdateAvailable {
  readonly outcome: 'update-available'
  readonly canonicalOrigin: string
  /**
   * The content the pin holds, and the content the name points at now: each its content id, or for content followed to a version of its own (a feed, whose identity stays the same while the content moves) the version its
   * reader named, which is what tells one update of the feed from the next. A followed pin that holds no version is named by the identity it was read through.
   */
  readonly fromCid: string
  readonly toCid: string
  /** `toCid` is a version of content that moves under one identity (a feed), not a content id the name records. */
  readonly followed?: true
  /**
   * With `followed`: the content id a Web3 score of the offered version is filed under, which its reader's word names, so a score is
   * asked about a version only when this is set. Absent: nothing may be asked.
   */
  readonly scored?: string
  /** The text record of the name the offered version comes from, when it is not the owner's contenthash. */
  readonly record?: ContentAddress['record']
  readonly manifest: Manifest
  /** Whether every pointer from the name to `toCid` was verified: false through a DNSLink, or when the node that answered cannot prove its answers. */
  readonly pointersVerified: boolean
  /** The Ethereum node that said where the name points; absent for names that are not read from a node. */
  readonly answeredBy?: { readonly id: string, readonly provider: string, readonly proven: boolean }
  /** The name resolver that said where the name points, when one did (`ContentAddress.resolver`): its registry row, its word on its proof, and the handles of the nodes its reads went through. */
  readonly resolver?: NonNullable<ContentAddress['resolver']>
  /** What the offered manifest declares that the pinned one did not; absent when nothing differs. */
  readonly integrationsChanged?: IntegrationsChanged
}

export type LoadResult = LoadInstalled | LoadNeedsReconsent | LoadNeedsCapabilityPrompt | LoadNeedsRollbackChoice | LoadRejected | LoadUpToDate | LoadUpdateAvailable
