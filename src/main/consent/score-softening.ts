// Whether a site's high-risk rows are shown softened (ADR-TBD-four-risk-levels-and-softening-by-web3-score): the
// answer every consent surface asks, as the Website level `./grant-level.ts` reads (4 softens). It softens for a
// developer override, or when the setting is on, the first Web3 Score provider rates the site Level 4 and no
// provider warns about it. A lookup that is pending, failed or slow never softens; showing a row red for a moment
// longer costs nothing, and a row shown amber on a guess does. Pure: what the shield shows, and the setting, are handed in.
import type { ScoreLevel } from '../../trust/website-level.js'
import { shownRisk } from './risk-scale.js'

/** What the shield shows for an origin, as far as softening needs it. */
export interface ShownScore {
  /** A Web3 Score provider judged the page and the level shown is that judgement: not what this browser observed, not a lookup under way. */
  readonly judged: boolean
  readonly level: ScoreLevel
  /** Any chosen provider warns about the page. Always false while the one provider has no warning to give. */
  readonly anyWarning: boolean
}

/** The Website level an origin's rows are drawn at: 4 when its high-risk rows soften, `undefined` otherwise. */
export type SofteningFor = (origin: string) => ScoreLevel | undefined | Promise<ScoreLevel | undefined>

export interface SofteningSources {
  /** A developer-only Website level for the origin (`../dev/score-levels.ts`); it stands whatever the setting and the score say. */
  readonly developerOverride: (origin: string) => ScoreLevel | undefined
  /** `consent.softenForLevel4`, read at each ask. */
  readonly enabled: () => boolean
  /** The score the shield shows for the origin; `undefined` when there is none. */
  readonly shownScore: (origin: string) => Promise<ShownScore | undefined>
  /** How long a prompt waits on `shownScore` before it is drawn without softening. */
  readonly waitMs?: number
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

export function createScoreSoftening (sources: SofteningSources): (origin: string) => Promise<ScoreLevel | undefined> {
  const waitMs = sources.waitMs ?? DEFAULT_WAIT_MS
  return async (origin) => {
    const forced = sources.developerOverride(origin)
    if (forced !== undefined) return forced
    const enabled = sources.enabled()
    if (!enabled) return undefined
    const shown = await within((async () => await sources.shownScore(origin))(), waitMs).catch(() => undefined)
    if (shown === undefined) return undefined
    const softened = shownRisk('high', { enabled, firstPriorityLevel4: shown.judged && shown.level === 4, anyWarning: shown.anyWarning }) !== 'high'
    return softened ? 4 : undefined
  }
}

/**
 * What a consent surface reads for an origin: the softening the shell published once the shell is up, the developer
 * override alone before. Read at each ask, so a surface built early sees the shell's softening as soon as it exists.
 */
export function softeningFromContext (ctx: { readonly scoreSofteningFor: SofteningFor | undefined }, developerOverride: (origin: string) => ScoreLevel | undefined): SofteningFor {
  return async (origin) => await (ctx.scoreSofteningFor ?? developerOverride)(origin)
}
