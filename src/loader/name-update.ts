// An installed app reached at a name: what a moved name is, and how an offered update is
// fetched (ADR-0056). The ordinary path in ./index.ts downloads a whole bundle to learn what
// changed; here the new manifest alone is fetched, and the bundle only for the same files
// republished or once the person has said yes. See README.md's Design notes.

import type { BundleTree } from '../broker/policy/bundle-hash.js'
import { MANIFEST_PATH } from '../broker/policy/canonical-path.js'
import { contentCid } from '../broker/policy/pin.js'
import type { ContentAddress, ContentRead, PinRecord } from '../broker/policy/pin.js'
import type { Manifest } from '../contracts/index.js'
import type { DdocDeclaration } from './ddoc-declaration.js'
import type { CreateLoaderOptions, LoadContext } from './index.js'
import type { ManifestAtRoot } from './fetch/manifest-at-root.js'
import type { QuietOffer, UpdateOfferRecord } from './update-offer.js'
import type { LoadResult } from './load-result.js'
import { fetchBundle } from './fetch/bundle.js'
import { clearStagingOf } from './cache/storage.js'
import type { StagedAsset } from './fetch/bundle.js'
import { pinnedToContent } from './fetch/content-root.js'
import { fetchManifestAtRoot } from './fetch/manifest-at-root.js'
import { checkRecord, checkedRecently, loadCheckRecord, pinnedManifestLeaf, saveCheckRecord } from './fetch/update-check.js'
import { leafOf } from './leaf-hash.js'
import { librariesForKept } from './library-modules.js'
import { integrationFactsAgainst, pinnedManifest } from './update-route.js'

/** A name is looked up at most this often per origin, so that the tabs of one app opening together make one lookup; in memory, so a restart checks at once. */
export const NAME_CHECK_INTERVAL_MS = 30_000

type UpdateOffered = Extract<LoadResult, { outcome: 'update-available' }>

/**
 * Where `content` stands, as an offer names it: the content id the name leads to and, for content its reader followed to a version of its own (a feed: the identity stays the same while the content moves), that version, which is the
 * content's own state as the reader names it. Undefined for a followed pin written before the version was kept: its identity says nothing of what it holds.
 */
function standing (content: ContentAddress | undefined): string | undefined {
  return content?.followed === true ? content.version : contentCid(content)
}

/** What an offer calls `content`: where it stands, else the identity it was read through. */
function named (content: ContentAddress | undefined): string {
  return standing(content) ?? contentCid(content) ?? ''
}

/**
 * Whether the name still leads to what the pin holds. The same identity is the same content only when it is a fixed one: content that moves under one identity is the same only when the pin and the name stand at the same
 * version, so a followed pin that holds none, a pin not marked followed for a name that is, and a followed pin for a name that no longer reports a version are all read, never taken for unmoved.
 */
function leadsToPinned (pinned: ContentAddress | undefined, now: ContentAddress): boolean {
  if (contentCid(pinned) !== contentCid(now)) return false
  if (pinned?.followed !== true && now.followed !== true) return true
  return standing(pinned) !== undefined && standing(pinned) === standing(now)
}

/** What reading an offered update costs: its manifest, and what it changes among the integrations the pin holds. Both are fixed by the pair of states; the name's answer adds the rest on every check. */
interface ReadOffer {
  readonly fromCid: string
  readonly toCid: string
  readonly manifest: Manifest
  readonly integrationsChanged: UpdateOffered['integrationsChanged']
}

/** The offer for `content`, the name's answer now: the record it came by, who answered and whether its pointers were proven are read from that answer, whatever an earlier offer of the same root held. */
function offerOf (origin: string, read: ReadOffer, content: ContentRead): UpdateOffered {
  return {
    outcome: 'update-available',
    canonicalOrigin: origin,
    fromCid: read.fromCid,
    toCid: read.toCid,
    ...(content.followed === true ? { followed: true as const } : {}),
    ...(content.followed === true && content.scored !== undefined ? { scored: content.scored } : {}),
    ...(content.record === undefined ? {} : { record: content.record }),
    manifest: read.manifest,
    pointersVerified: content.pointersVerified,
    ...(content.answeredBy === undefined ? {} : { answeredBy: content.answeredBy }),
    ...(content.resolver === undefined ? {} : { resolver: content.resolver }),
    ...(read.integrationsChanged === undefined ? {} : { integrationsChanged: read.integrationsChanged })
  }
}

/** What the update decision in `./index.ts` is given, so this file never imports it back. */
export type DecideAndRoute = (
  canonicalOrigin: string,
  manifest: Manifest,
  tree: BundleTree,
  entries: readonly StagedAsset[],
  declaration: DdocDeclaration | undefined,
  content: ContentAddress | undefined,
  context: LoadContext
) => Promise<LoadResult>

/** What `Loader` offers for an installed app reached at a name: updates, the questions already answered, and the manifests a judgement is bound by. */
export interface AppUpdateApi {
  /**
   * Fetches and decides the update `load()` offered for `origin`'s name (`update-available`),
   * for the root `toCid` only: refused when the name has moved again since. The result is what
   * `load()` returns for a bundle in hand: an install, or one of the three questions.
   */
  applyUpdate(origin: string, toCid: string, context: LoadContext): Promise<LoadResult>

  /** The offers `origin`'s person asked not to hear about again (`./update-offer.ts`); never throws. */
  quietOffers(origin: string): Promise<UpdateOfferRecord>

  /** Remembers that `origin`'s person asked not to hear about `offer` again. Best effort: a lost write asks once more. */
  keepQuiet(origin: string, offer: QuietOffer): Promise<void>

  /** The manifest the pin holds for `origin`: no network call. `undefined` when never pinned or the stored manifest no longer matches the pin. */
  manifestFor(origin: string): Promise<Manifest | undefined>

  /**
   * The manifest of the content `cid` names, read through `origin`'s own content-addressed
   * route and nothing else of the bundle. Kept per (origin, CID) once the read has an answer,
   * an app or a website; a failed read is asked again.
   */
  manifestAt(origin: string, cid: string): Promise<ManifestAtRoot>
}

export interface NameUpdates {
  /** `undefined` when `origin`'s name no longer leads to IPFS content: the ordinary path then decides. */
  check: (hintedUrl: string, origin: string, pin: PinRecord, context: LoadContext, recheck: boolean) => Promise<LoadResult | undefined>
  apply: (hintedUrl: string, origin: string, toCid: string, context: LoadContext) => Promise<LoadResult>
}

export function createNameUpdates (
  options: CreateLoaderOptions,
  contentOf: (origin: string) => Promise<ContentRead | undefined | Extract<LoadResult, { outcome: 'rejected' }>>,
  decideAndRoute: DecideAndRoute
): NameUpdates {
  const checkedAt = new Map<string, number>()
  /** What each origin's name last offered. What a root, or an update of a feed, holds never changes, so while the name stays there a check costs its proof alone, for however long the offer stays open. */
  const offers = new Map<string, ReadOffer>()

  /** The same files under a new root: the manifest is byte-identical to the pinned one. */
  async function sameManifest (origin: string, pin: PinRecord, bytes: Uint8Array): Promise<boolean> {
    const pinned = pin.assets.find((asset) => asset.path === MANIFEST_PATH)?.leaf
    return pinned !== undefined && await leafOf(MANIFEST_PATH, bytes.length, [bytes]) === pinned
  }

  async function check (hintedUrl: string, origin: string, pin: PinRecord, context: LoadContext, recheck: boolean): Promise<LoadResult | undefined> {
    const last = checkedAt.get(origin)
    if (!recheck && last !== undefined && checkedRecently(last, options.now(), NAME_CHECK_INTERVAL_MS)) return { outcome: 'up-to-date', canonicalOrigin: origin }
    const content = await contentOf(origin)
    if (content !== undefined && 'outcome' in content) return content
    if (content === undefined) return undefined
    // Only once the name has answered: one that could not be asked is asked again at the next hint.
    checkedAt.set(origin, options.now())
    return await comparedToPin(hintedUrl, origin, pin, content, context)
  }

  /**
   * Whether `content` still stands at `name` now that files read through its root are in hand. The root a feed is read through is its own identity whichever update it stands at, so the files may be a later
   * update's than the one that was offered or said yes to: they are taken only when the name still names that update. Content a root fixes is always the one that was read.
   */
  async function stillAt (origin: string, content: ContentRead, name: string): Promise<boolean> {
    if (content.followed !== true) return true
    const after = await contentOf(origin)
    return after !== undefined && !('outcome' in after) && named(after) === name
  }

  /** What `content`, the name's content now, means for the pin. */
  async function comparedToPin (hintedUrl: string, origin: string, pin: PinRecord, content: ContentRead, context: LoadContext): Promise<LoadResult> {
    // Files marked as damaged are fetched again from the root the pin names, which is where they came from.
    if (leadsToPinned(pin.content, content) && !await options.storage.readFullCheckMark(origin)) {
      const previous = await loadCheckRecord(options.storage, origin)
      await saveCheckRecord(options.storage, origin, checkRecord(options.now(), previous?.validators, previous?.manifestLeaf ?? await pinnedManifestLeaf(options.storage, origin)))
      return { outcome: 'up-to-date', canonicalOrigin: origin, atPinnedContent: true }
    }

    // Every read below names the root the name leads to, which for a feed is its own identity whichever update it stands at: the verifier answers from what the check just proved.
    const nowCid = contentCid(content)
    const fromName = named(pin.content)
    const toName = named(content)
    const kept = offers.get(origin)
    if (kept !== undefined && kept.fromCid === fromName && kept.toCid === toName) return offerOf(origin, kept, content)

    const read = await fetchManifestAtRoot(options.fetch, options.resolve, origin, nowCid, content.followed === true ? content.version : undefined)
    if (read.kind === 'unread') return { outcome: 'rejected', reason: `the manifest at ${origin}'s new content could not be read: ${read.reason}` }
    if (read.kind === 'website') return { outcome: 'rejected', reason: `${origin}'s new content has no manifest` }

    if (await sameManifest(origin, pin, read.bytes)) {
      const fetched = await fetchBundle(pinnedToContent(options.fetch, content), hintedUrl, options.resolve, options.storage, undefined, undefined, options.libraries)
      if (!fetched.ok) return { outcome: 'rejected', reason: fetched.reason }
      if (fetched.tree.root === pin.bundleHash && await stillAt(origin, content, toName)) {
        const { scored: _gate, ...address } = content
        return await decideAndRoute(fetched.canonicalOrigin, fetched.manifest, fetched.tree, fetched.entries, fetched.declaration, address, context)
      }
      await clearStagingOf(options.storage, origin, fetched.entries).catch(() => {})
    }
    const pinned = await pinnedManifest(options.storage, origin, pin)
    const offered: ReadOffer = { fromCid: fromName, toCid: toName, manifest: read.manifest, integrationsChanged: integrationFactsAgainst(pinned, read.manifest) }
    offers.set(origin, offered)
    return offerOf(origin, offered, content)
  }

  async function apply (hintedUrl: string, origin: string, toCid: string, context: LoadContext): Promise<LoadResult> {
    const content = await contentOf(origin)
    if (content === undefined) return { outcome: 'rejected', reason: `${origin} no longer points at IPFS content` }
    if ('outcome' in content) return content
    if (named(content) !== toCid) return { outcome: 'rejected', reason: `${origin} moved again since the update was offered; it will be offered again`, movedAgain: true }
    const fetched = await fetchBundle(pinnedToContent(options.fetch, content), hintedUrl, options.resolve, options.storage, undefined, undefined, await librariesForKept(options.libraries, options.storage, origin))
    if (!fetched.ok) return { outcome: 'rejected', reason: fetched.reason }
    if (!await stillAt(origin, content, toCid)) {
      await clearStagingOf(options.storage, origin, fetched.entries).catch(() => {})
      return { outcome: 'rejected', reason: `${origin} moved again while the update was fetched; it will be offered again`, movedAgain: true }
    }
    const { scored: _gate, ...address } = content
    return await decideAndRoute(fetched.canonicalOrigin, fetched.manifest, fetched.tree, fetched.entries, fetched.declaration, address, context)
  }

  return { check, apply }
}
