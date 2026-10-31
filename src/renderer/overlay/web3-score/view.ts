import type { ScoreLevel } from '../../../trust/website-level.js'

/** The level of the site whose mark opened the card; `unscored` is a Level 2 no provider has judged (Web?), `unprotected` a Level 1 page that came over plain HTTP. */
export interface ThisSite { level: ScoreLevel, unscored: boolean, unprotected: boolean }

/** What main's show reply carries: `{ site }`, absent when the shield was pressed on a new tab and no site is open. */
export function thisSiteOf (reply: unknown): ThisSite | null {
  const site = typeof reply === 'object' && reply !== null ? (reply as { site?: unknown }).site : undefined
  if (typeof site !== 'object' || site === null) return null
  const { level, unscored, unprotected } = site as { level?: unknown, unscored?: unknown, unprotected?: unknown }
  if (level !== 1 && level !== 2 && level !== 3 && level !== 4) return null
  return { level, unscored: level === 2 && unscored === true, unprotected: level === 1 && unprotected === true }
}
