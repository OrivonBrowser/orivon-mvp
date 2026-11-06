// The words an integration's own page puts around what main sent, with no DOM: times, the short form of a hash, the line for
// health and the one for the choice of who answers. Everything the page decides that a test can pin is here.
import type { DetailUse, EntryDetail, LevelFact } from './types.js'

const pad = (value: number): string => String(value).padStart(2, '0')

/** 'since 10:42' for a moment today, 'since 3 Oct, 10:42' for an earlier day. */
export function sinceWords (moment: number, now: number = Date.now()): string {
  const when = new Date(moment)
  const clock = `${pad(when.getHours())}:${pad(when.getMinutes())}`
  const today = new Date(now)
  const sameDay = when.getFullYear() === today.getFullYear() && when.getMonth() === today.getMonth() && when.getDate() === today.getDate()
  return sameDay ? `since ${clock}` : `since ${dayWords(moment)}, ${clock}`
}

/** '3 Oct 2026'. */
export function dayWords (moment: number): string {
  const when = new Date(moment)
  return `${String(when.getDate())} ${when.toLocaleString('en', { month: 'short' })} ${String(when.getFullYear())}`
}

/** The first eight characters of a hash, which is all a person compares. */
export const shortHash = (hash: string): string => hash.slice(0, 8)

/** 'Version 3fa9c01d · added 3 Oct 2026'; a built-in has no version of its own. */
export function updateWords (update: EntryDetail['update']): string {
  const added = `added ${dayWords(update.installedAt)}`
  return update.hash === undefined ? 'Ships with Orivon' : `Version ${shortHash(update.hash)} · ${added}`
}

/** "Site's Web3 Score L3 · Attila": the score of the site that offered the integration, which is not the integration's own mark. */
export const scoreWords = (score: LevelFact): string => `Site's Web3 Score L${String(score.level)} · ${score.by}`

/** 'Ethereum network (read) · answered by Helios', or that nothing answers. */
export function useLine (use: DetailUse): string {
  return use.answeredBy === undefined ? `${use.words} · no provider yet` : `${use.words} · answered by ${use.answeredBy}`
}

/** The first choice of the list that picks who answers a code for this integration alone. */
export function defaultChoice (use: DetailUse): string {
  return use.browserDefault === undefined ? 'Browser default' : `Browser default (${use.browserDefault})`
}
