import { readLook } from '../../../trust/provider-look.js'
import type { ProviderLook } from '../../../trust/provider-look.js'
import type { ScoreLevel } from '../../../trust/website-level.js'

/** The level of the site whose mark opened the card; `unscored` is a Level 2 no provider has judged (Web?), `unprotected` a Level 1 page that came over plain HTTP. */
export interface ThisSite { level: ScoreLevel, unscored: boolean, unprotected: boolean, look: ProviderLook | undefined }

/** What main's show reply carries: `{ site }`, absent when the shield was pressed on a new tab and no site is open. */
export function thisSiteOf (reply: unknown): ThisSite | null {
  const site = typeof reply === 'object' && reply !== null ? (reply as { site?: unknown }).site : undefined
  if (typeof site !== 'object' || site === null) return null
  const { level, unscored, unprotected, look } = site as { level?: unknown, unscored?: unknown, unprotected?: unknown, look?: unknown }
  if (level !== 1 && level !== 2 && level !== 3 && level !== 4) return null
  const observed = (level === 2 && unscored === true) || (level === 1 && unprotected === true)
  return { level, unscored: level === 2 && unscored === true, unprotected: level === 1 && unprotected === true, look: observed ? undefined : readLook(look) }
}

/** Whether the tab in front has marks the page placed, which the card offers to pulse. */
export function marksOf (reply: unknown): boolean {
  return typeof reply === 'object' && reply !== null && (reply as { marks?: unknown }).marks === true
}
