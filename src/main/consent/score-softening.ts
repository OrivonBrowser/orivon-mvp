// Whether a site's high-risk rows are shown softened (ADR-TBD-four-risk-levels-and-softening-by-web3-score): the
// answer every consent surface asks, as the Website level `./grant-level.ts` reads (4 softens). It softens for a
// developer override, or when the setting is on, the first Web3 Score provider rates the site Level 4 and no
// provider warns about it. A lookup that is pending, failed or slow never softens; showing a row red for a moment
// longer costs nothing, and a row shown amber on a guess does. Pure: what the shield shows, and the setting, are handed in.
//
// The one read of the shield also answers the badge a question draws beside its origin (`SofteningAnswer.badge`), so a
// row softened because a provider rates the site Level 4 and the badge that names that provider cannot disagree.
import type { MixWarning } from '../../trust/score-mix.js'
import type { ScoreLevel } from '../../trust/website-level.js'
import type { QuestionBadge } from '../shell/question/question-rows.js'
import { shownRisk } from './risk-scale.js'

/** What the shield shows for an origin, as far as softening needs it. */
export interface ShownScore {
  /** The Web3 Score provider first in the person's order judged the page and the level shown is that judgement: not what this browser observed, not a lookup under way, not a later provider's word. */
  readonly judged: boolean
  readonly level: ScoreLevel
  /** Any provider the person has on warns about the page. */
  readonly anyWarning: boolean
  /** What they warn it of, each named by the provider that gave it; absent when none does. */
  readonly warnings?: readonly MixWarning[]
  /** What the badge beside the origin says: the level and the provider that judged it, or `Not rated` once a provider answered with nothing. Absent while the score is pending, unreachable or no provider is chosen. */
  readonly badge: QuestionBadge | undefined
}

/** The Website level an origin's rows are drawn at: 4 when its high-risk rows soften, `undefined` otherwise. */
export type SofteningFor = (origin: string) => ScoreLevel | undefined | Promise<ScoreLevel | undefined>

/** What a consent surface that draws the asker's score reads for an origin, in one read of the shield. */
export interface SofteningAnswer {
  /** The level rows are drawn at, as `SofteningFor` answers it. */
  readonly level: ScoreLevel | undefined
  /** The badge for the asker's score; absent when it is not known yet. A developer override has a level and no provider. */
  readonly badge: QuestionBadge | undefined
  /** What the providers warn the asker of: a prompt that draws the score draws these in red, whether or not softening is on. Absent when none does. */
  readonly warnings?: readonly MixWarning[]
  /** The first provider in the person's order judged the page Level 4 and no provider warns about it or is still being asked: what a site connection may rest on. Not the softening, and not gated by its setting. Absent while the score is pending, unreachable or from a developer override. */
  readonly unlock?: boolean
  /** The person lets a Level 4 site connect a wallet without a question (`wallet.connectAtLevel4`). */
  readonly autoConnect?: boolean
}
/**
 * `badge` says the caller draws the score badge, so the shield is read even with softening off. `asking` is the web contents id of the tab that asked, when the surface
 * knows it: the shield is then read for that tab, whether or not the tab shows the origin yet.
 */
export type SofteningLookup = (origin: string, badge?: boolean, asking?: number) => Promise<SofteningAnswer>

const NOTHING: SofteningAnswer = { level: undefined, badge: undefined }

export interface SofteningSources {
  /** A developer-only Website level for the origin (`../dev/score-levels.ts`); it stands whatever the setting and the score say. */
  readonly developerOverride: (origin: string) => ScoreLevel | undefined
  /** `consent.softenForLevel4`, read at each ask. */
  readonly enabled: () => boolean
  /** The score the shield shows for the origin, for the tab that asked (`SofteningLookup`'s `asking`) when one is known; `undefined` when there is none. */
  readonly shownScore: (origin: string, asking?: number) => Promise<ShownScore | undefined>
  /** `wallet.connectAtLevel4`, read at each ask. */
  readonly connectAtLevel4?: () => boolean
  /** How long a prompt waits on `shownScore` before it is drawn without softening. */
  readonly waitMs?: number
  /**
   * Awaited before `shownScore` is asked, outside its wait: the pre-install's try of a score provider that is in hand ends first (`../preinstalled/joining.ts`, with its own bound), so the
   * provider is among those the shield asks and the wait below is not spent on a row that is still being added. Never rejects.
   */
  readonly joined?: () => Promise<void>
}

const DEFAULT_WAIT_MS = 1_500

async function within<T> (work: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<undefined>((resolve) => { timer = setTimeout(() => { resolve(undefined) }, ms) })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}

export function createScoreSoftening (sources: SofteningSources): SofteningLookup {
  const waitMs = sources.waitMs ?? DEFAULT_WAIT_MS
  return async (origin, badge = false, asking) => {
    const forced = sources.developerOverride(origin)
    if (forced !== undefined) {
      // A developer override changes the level and not the warnings: a provider's warning still leads the question, and nothing softens under it.
      if (badge) await sources.joined?.()
      const shown = badge ? await within((async () => await sources.shownScore(origin, asking))(), waitMs).catch(() => undefined) : undefined
      const warnings = shown?.warnings ?? []
      return { level: warnings.length > 0 ? undefined : forced, badge: { level: forced }, ...(warnings.length > 0 ? { warnings } : {}) }
    }
    // A surface that only draws rows at a level has no use for the shield while softening is off.
    if (!sources.enabled() && !badge) return NOTHING
    await sources.joined?.()
    // Read again: the person may have turned the softening off while the lookup waited.
    const enabled = sources.enabled()
    if (!enabled && !badge) return NOTHING
    const shown = await within((async () => await sources.shownScore(origin, asking))(), waitMs).catch(() => undefined)
    if (shown === undefined) return NOTHING
    const softened = enabled && shownRisk('high', { enabled, firstPriorityLevel4: shown.judged && shown.level === 4, anyWarning: shown.anyWarning }) !== 'high'
    return {
      level: softened ? 4 : undefined,
      badge: shown.badge,
      unlock: shown.judged && shown.level === 4 && !shown.anyWarning,
      autoConnect: sources.connectAtLevel4?.() === true,
      ...(shown.warnings === undefined || shown.warnings.length === 0 ? {} : { warnings: shown.warnings })
    }
  }
}

/** The level alone, for a surface that only draws rows at a level. */
export function softeningLevelOf (lookup: SofteningLookup): SofteningFor {
  return async (origin) => (await lookup(origin, false)).level
}

/**
 * What a consent surface reads for an origin: the softening the shell published once the shell is up, the developer
 * override alone before. Read at each ask, so a surface built early sees the shell's softening as soon as it exists.
 */
export function softeningLookupFromContext (ctx: { readonly scoreSofteningFor: SofteningLookup | undefined }, developerOverride: (origin: string) => ScoreLevel | undefined): SofteningLookup {
  return async (origin, badge, asking) => {
    if (ctx.scoreSofteningFor !== undefined) return await ctx.scoreSofteningFor(origin, badge, asking)
    const level = developerOverride(origin)
    return level === undefined ? NOTHING : { level, badge: { level } }
  }
}

/** The same, as the level alone. */
export function softeningFromContext (ctx: { readonly scoreSofteningFor: SofteningLookup | undefined }, developerOverride: (origin: string) => ScoreLevel | undefined): SofteningFor {
  return softeningLevelOf(softeningLookupFromContext(ctx, developerOverride))
}
