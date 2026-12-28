// The marks a Website level is shown as, and the rule that picks one. Every surface that draws a mark reads
// the ids and labels here; how a mark looks is one stylesheet, `src/renderer/pages/shared/web3-marks.css`.
import { siteClassOfLevel } from './site-class.js'
import type { ScoreLevel } from './website-level.js'

/** A site class (`site-class.ts`), and the two marks that qualify Level 1 and Level 2: `unscored` is a Level 2 no provider has judged, `unprotected` a Level 1 page that came over plain HTTP. */
export type MarkId = 'web2' | 'web25' | 'web3' | 'unscored' | 'unprotected'

/** The text of a mark, and the value of its `data-mark` attribute, which the stylesheet selects on. */
export const MARK_LABELS = {
  web2: 'Web2',
  web25: 'Web2.5',
  web3: 'Web3',
  unscored: 'Web?',
  unprotected: 'Unprotected'
} as const satisfies Record<MarkId, string>

export type Web3Mark = (typeof MARK_LABELS)[MarkId]

/** Level 1 is web2, Levels 2 and 3 are web25, Level 4 is web3. A Level 2 that no provider has scored (`unscored`) is `unscored`: it may yet be judged Level 3 or 4. A Level 1 page that came over plain HTTP (`unprotected`) is `unprotected`, because anyone on the path could have changed it. */
export function markOfLevel (level: ScoreLevel, unscored = false, unprotected = false): MarkId {
  if (unprotected && level === 1) return 'unprotected'
  if (unscored && level === 2) return 'unscored'
  return siteClassOfLevel(level)
}

export function web3Mark (level: ScoreLevel, unscored = false, unprotected = false): Web3Mark {
  return MARK_LABELS[markOfLevel(level, unscored, unprotected)]
}
