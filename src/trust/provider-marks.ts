// The marks a Web3 Score provider publishes, read as docs/architecture/web3-score-provider.md section `P/marks.json` defines
// them, and which of them draws a verdict. Pure: fetching is the client's job. Every value is typed and written back by
// Orivon (mark-values.ts), so a provider chooses colours, a label and a shape, never markup, style text or an address.

import { MAX_NOTE, colourOf, iconPathOf, isMarkId, isReadable, markLabel, plainText, reservedWordsIn } from './mark-values.js'
import { SCORE_STANDARD } from './score-provider.js'
import type { SiteClass } from './site-class.js'

export const MARKS_SUBJECT = 'marks'
export const MARKS_FILE = 'marks.json'
/** The most marks one provider's file may hold; a file past it is not used at all. */
export const MAX_MARKS = 16
export const GRADED_MARKS: readonly SiteClass[] = ['web2', 'web25', 'web3']

export interface MarkInk {
  readonly light: string
  readonly dark: string
}

/** What draws a mark: all of it typed, whoever made it. */
export interface MarkStyle {
  readonly id: string
  readonly label: string
  /** `#rrggbb`: the dot, and the plate at a 13% tint. */
  readonly tone: string
  /** `#rrggbb`: the label, one for each theme. */
  readonly ink: MarkInk
  /** One SVG path `d` for a 24 by 24 view box, in the closed grammar; undefined for a mark with no icon. */
  readonly icon: string | undefined
  readonly note: string | undefined
}

export interface ProviderMark extends MarkStyle {
  /** The graded mark this one is the look of, for the verdicts of that class; undefined for a mark a provider adds. */
  readonly restyles: SiteClass | undefined
  /** Whether its ink reaches 4.5:1 on its plate in both themes. A mark that does not is never drawn as given. */
  readonly readable: boolean
}

export interface ProviderMarks {
  /** The day the provider says the file was last changed. */
  readonly updated: string
  readonly marks: readonly ProviderMark[]
}

export type MarksParse =
  | { readonly kind: 'ok', readonly marks: ProviderMarks }
  | { readonly kind: 'malformed', readonly reason: string }

/** Orivon's own look for the three graded marks, which a provider's restyle replaces. Web?, Unprotected and the warning are never in a provider's hands. */
export const DEFAULT_MARKS: Readonly<Record<SiteClass, MarkStyle>> = {
  web2: { id: 'web2', label: 'Web2', tone: '#f97316', ink: { light: '#c2410c', dark: '#fdba74' }, icon: undefined, note: undefined },
  web25: { id: 'web25', label: 'Web2.5', tone: '#eab308', ink: { light: '#a16207', dark: '#fde047' }, icon: undefined, note: undefined },
  web3: { id: 'web3', label: 'Web3', tone: '#22c55e', ink: { light: '#15803d', dark: '#86efac' }, icon: undefined, note: undefined }
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
/** The word a label may carry for the graded mark it restyles, and no other reserved word. */
const OWN_WORD: Readonly<Record<SiteClass, string>> = { web2: 'web2', web25: 'web25', web3: 'web3' }

type Fields = Readonly<Record<string, unknown>>

const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)
const isGraded = (value: unknown): value is SiteClass => (GRADED_MARKS as readonly unknown[]).includes(value)

type MarkRead = { readonly mark: ProviderMark } | { readonly broken: string }

function readMark (item: unknown): MarkRead {
  if (!isFields(item)) return { broken: 'is not an object' }
  const { id, ink, icon, restyles } = item
  const label = markLabel(item['label'])
  const tone = colourOf(item['tone'])
  const inkLight = isFields(ink) ? colourOf(ink['light']) : undefined
  const inkDark = isFields(ink) ? colourOf(ink['dark']) : undefined
  const note = Object.hasOwn(item, 'note') ? plainText(item['note'], 0, MAX_NOTE) : ''
  const path = icon === undefined ? undefined : isFields(icon) ? iconPathOf(icon['path']) : undefined
  if (!isMarkId(id)) return { broken: 'has an id that is not a lower-case word of at most 24 characters' }
  if (label === undefined) return { broken: `has a label that is empty, past 12 characters or holds a character that is not plain text (${id})` }
  if (tone === undefined || inkLight === undefined || inkDark === undefined) return { broken: `has a colour that is not #rrggbb (${id})` }
  if (icon !== undefined && path === undefined) return { broken: `has an icon that is not one SVG path in the closed grammar (${id})` }
  if (note === undefined) return { broken: `has a note that is past ${String(MAX_NOTE)} characters or holds a character that is not plain text (${id})` }
  if (restyles !== undefined && !isGraded(restyles)) return { broken: `restyles a mark that is not web2, web25 or web3 (${id})` }
  const own = restyles === undefined ? undefined : OWN_WORD[restyles]
  if (reservedWordsIn(label).some((word) => word !== own)) return { broken: `has a label that is, or contains, a word Orivon draws itself (${id})` }
  const inks = { light: inkLight, dark: inkDark }
  return { mark: { id, label, tone, ink: inks, icon: path, note: note === '' ? undefined : note, restyles, readable: isReadable(tone, inks) } }
}

/**
 * A provider's `marks.json`. A file that breaks the standard, or lists more than MAX_MARKS, is not used at all: a set read
 * in part would draw a verdict with a mark the provider meant to stand with others. A field the standard does not name is
 * ignored. Ink that does not read on its plate leaves the mark in the set, unreadable, for `resolveMark` to leave out.
 */
export function parseMarks (file: unknown): MarksParse {
  if (!isFields(file) || file['standard'] !== SCORE_STANDARD) return { kind: 'malformed', reason: `not an ${SCORE_STANDARD} file` }
  if (file['subject'] !== MARKS_SUBJECT) return { kind: 'malformed', reason: `its subject is not ${MARKS_SUBJECT}` }
  const updated = file['updated']
  if (typeof updated !== 'string' || !DATE.test(updated) || Number.isNaN(Date.parse(updated))) return { kind: 'malformed', reason: 'it gives no date it was updated' }
  const listed = file['marks']
  if (!Array.isArray(listed)) return { kind: 'malformed', reason: 'it lists no marks' }
  if (listed.length > MAX_MARKS) return { kind: 'malformed', reason: `it lists more than ${String(MAX_MARKS)} marks` }
  const marks: ProviderMark[] = []
  for (const [index, item] of listed.entries()) {
    const read = readMark(item)
    if ('broken' in read) return { kind: 'malformed', reason: `mark ${String(index + 1)} ${read.broken}` }
    if (marks.some((held) => held.id === read.mark.id)) return { kind: 'malformed', reason: `two marks have the id ${read.mark.id}` }
    if (read.mark.restyles !== undefined && marks.some((held) => held.restyles === read.mark.restyles)) return { kind: 'malformed', reason: `two marks restyle ${read.mark.restyles}` }
    marks.push(read.mark)
  }
  return { kind: 'ok', marks: { updated, marks } }
}

const styleOf = ({ id, label, tone, ink, icon, note }: ProviderMark): MarkStyle => ({ id, label, tone, ink, icon, note })

export interface ResolvedMark {
  /** The graded mark: Orivon's, or the provider's restyle of it. */
  readonly graded: MarkStyle
  /** A mark the provider added, drawn beside the graded one and never in its place. */
  readonly added: MarkStyle | undefined
}

/**
 * How a verdict a provider gave is drawn. `graded` is the class the level gives (`siteClassOfLevel`), and `markId` the
 * evaluation's `mark`. The graded mark is always drawn: the provider's restyle of that class when its file has one that
 * reads, Orivon's own otherwise. A mark the evaluation names that is not a restyle is drawn beside it. An id the file
 * does not hold, a mark that does not read, and a restyle of another class (a Web2 verdict never wears Web3's look) draw
 * nothing of the provider's.
 */
export function resolveMark (marks: ProviderMarks | undefined, markId: string | undefined, graded: SiteClass): ResolvedMark {
  const held = marks?.marks.filter((mark) => mark.readable) ?? []
  const restyle = held.find((mark) => mark.restyles === graded)
  const named = markId === undefined ? undefined : held.find((mark) => mark.id === markId && mark.restyles === undefined)
  return { graded: restyle === undefined ? DEFAULT_MARKS[graded] : styleOf(restyle), added: named === undefined ? undefined : styleOf(named) }
}
