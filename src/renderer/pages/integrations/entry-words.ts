// The words an integration's own page puts around what main sent, with no DOM: times, the short form of a hash, the line for
// health and the one for the choice of who answers. Everything the page decides that a test can pin is here.
import type { DetailUse, EntryDetail, LevelFact } from './types.js'
import { notAnsweringWords } from './uses-words.js'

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

/**
 * The lines of the Updates card: 'Version 0.1.0 · added 3 Oct 2026' (the manifest's own version) over 'Declaration 3fa9c01d' (what the person accepted).
 * A record that kept no version says 'Declaration 3fa9c01d · added 3 Oct 2026' alone; a built-in has no version of its own.
 */
export function updateLines (update: EntryDetail['update']): readonly string[] {
  if (update.hash === undefined) return ['Ships with Orivon']
  const added = `added ${dayWords(update.installedAt)}`
  const declaration = `Declaration ${shortHash(update.hash)}`
  return update.version === undefined || update.version === '' ? [`${declaration} · ${added}`] : [`Version ${update.version} · ${added}`, declaration]
}

/** Why a newer version of the site is not applied, or undefined when none is held back. */
export const heldBackWords = (update: EntryDetail['update']): string | undefined =>
  update.heldBack === undefined ? undefined : `A newer version of the site is not applied. ${update.heldBack}`

/** "Site's Web3 Score L3 · Attila": the score of the site that offered the integration, which is not the integration's own mark. */
export const scoreWords = (score: LevelFact): string => `Site's Web3 Score L${String(score.level)} · ${score.by}`

/** Who answers a code for the integration, as the meta line of its rows says it: the provider's name, 'Orivon' when the browser itself does, or that nothing does. */
export function answererWords (use: DetailUse): string {
  if (use.answeredBy !== undefined) return use.answeredBy
  return use.byBrowser === true ? 'Orivon' : 'No provider yet'
}

/** The line under a use whose chosen row is not answering: who answers it instead. */
export const notAnsweringLine = (use: DetailUse): string | undefined =>
  use.notAnswering === undefined ? undefined : `${notAnsweringWords(use.notAnswering, use.code)}. The browser's order answers it instead.`

/** The first choice of the list that picks who answers a code for this integration alone. */
export function defaultChoice (use: DetailUse): string {
  return use.browserDefault === undefined ? 'Browser default' : `Browser default (${use.browserDefault})`
}

/** What the row of a choice made for this integration alone says: the row chosen for it, or the browser's own first choice. */
export function chosenValue (use: DetailUse): string {
  if (use.chosen === undefined) return defaultChoice(use)
  return use.options.find((option) => option.id === use.chosen)?.name ?? use.notAnswering ?? use.chosen
}
