// How a Web3 Score provider draws a verdict it gave, once main has settled which of its marks apply: all typed, ready for a
// surface to paint, and read again by every process it crosses into (`readLook`), so a payload that was altered on the way
// draws nothing of the provider's. The renderer imports this file, so it carries no table of Unicode and no parser. Pure.

import type { ScoreLevel } from './website-level.js'
import { MAX_NOTE, colourOf, iconPathOf, isMarkId, isReadable, markLabel, plainText } from './mark-values.js'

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

/** The longest name a provider gives itself. */
const MAX_BY = 80

/**
 * How the provider whose verdict is shown draws it. `graded` is the provider's restyle of the graded mark when it has one
 * for the grade shown, and undefined when the graded mark keeps Orivon's own look; `added` is the mark the evaluation names,
 * drawn beside the graded one and never in its place. Orivon's own marks (Web?, Unprotected, the warning) are never here.
 */
export interface ProviderLook {
  /** The provider, by the name it gives itself: every surface that draws one of its marks names it. */
  readonly by: string
  /** The level the provider itself gave, which is not always the level shown (a level this browser observed outranks a lower judgement). */
  readonly level: ScoreLevel
  readonly graded: MarkStyle | undefined
  readonly added: MarkStyle | undefined
}

const isLevel = (value: unknown): value is ScoreLevel => value === 1 || value === 2 || value === 3 || value === 4

type Fields = Readonly<Record<string, unknown>>

const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

function readStyle (value: unknown): MarkStyle | undefined {
  if (!isFields(value) || !isFields(value['ink'])) return undefined
  const { id, icon, note } = value
  const label = markLabel(value['label'])
  const tone = colourOf(value['tone'])
  const light = colourOf(value['ink']['light'])
  const dark = colourOf(value['ink']['dark'])
  const path = icon === undefined ? undefined : iconPathOf(icon)
  const text = note === undefined ? undefined : plainText(note, 1, MAX_NOTE)
  if (!isMarkId(id) || label === undefined || tone === undefined || light === undefined || dark === undefined) return undefined
  if ((icon !== undefined && path === undefined) || (note !== undefined && text === undefined)) return undefined
  const ink = { light, dark }
  return isReadable(tone, ink) ? { id, label, tone, ink, icon: path, note: text } : undefined
}

/**
 * A look from a value that crossed a boundary (an IPC payload, a reply), every field read into its type again and the
 * ink checked on its plate once more. Undefined for anything that is not exactly a look, so a look altered in one field is
 * dropped whole and the surface draws Orivon's own marks.
 */
export function readLook (value: unknown): ProviderLook | undefined {
  if (!isFields(value)) return undefined
  const by = plainText(value['by'], 1, MAX_BY)
  const level = value['level']
  const graded = value['graded'] === undefined ? undefined : readStyle(value['graded'])
  const added = value['added'] === undefined ? undefined : readStyle(value['added'])
  if (by === undefined || !isLevel(level) || (value['graded'] !== undefined && graded === undefined) || (value['added'] !== undefined && added === undefined)) return undefined
  return graded === undefined && added === undefined ? undefined : { by, level, graded, added }
}

/** A restyled graded mark named to a person: the provider's word for it and, when that is not the browser's own word for the grade, the browser's word in brackets ("Legacy (Web2)"). */
export const gradedWords = (label: string, grade: string): string => label === grade ? label : `${label} (${grade})`

/** The provider to say "judged by" of the level shown: the one that judged it, or the one whose look is drawn only where it gave that very level. */
export const judgeOf = (judgedBy: string | undefined, look: ProviderLook | undefined, shown: ScoreLevel): string | undefined =>
  judgedBy ?? (look !== undefined && look.level === shown ? look.by : undefined)
