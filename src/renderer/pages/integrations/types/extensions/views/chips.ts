// The three chips on an extension's card: where it came from, how far it reaches and how the Web3 Score judged it. Main
// works the words and the tone out (`src/main/extensions/extensions-summary.ts`); this only draws them, so the colour of
// the access chip is the one the install question shows.
import { h } from '../../../../shared/dom.js'
import type { ExtensionRow } from '../state.js'
import type { CardBadge } from '../types.js'

const TONE_CLASS = { plain: 'badge', green: 'badge ok', amber: 'badge warn', red: 'badge danger' } as const
type Tone = keyof typeof TONE_CLASS

interface Chip {
  readonly label: string
  readonly tone: Tone
}

const NAMES = ['source', 'access', 'score'] as const

function chipOf (value: unknown): Chip | null {
  if (typeof value !== 'object' || value === null) return null
  const { label, tone } = value as { label?: unknown, tone?: unknown }
  return typeof label === 'string' && typeof tone === 'string' && Object.hasOwn(TONE_CLASS, tone) ? { label, tone: tone as Tone } : null
}

/** The chips main sent for a row, in the order they are drawn; a row without them draws none. */
export function chipsOf (row: ExtensionRow): readonly Chip[] {
  const sent = row.parts['chips']
  if (typeof sent !== 'object' || sent === null) return []
  return NAMES.flatMap((name) => chipOf((sent as Record<string, unknown>)[name]) ?? [])
}

export const chipsBadge: CardBadge = {
  render: (row) => {
    const chips = chipsOf(row)
    return chips.length === 0
      ? null
      : h('span', { className: 'ext-chips' }, ...chips.map((chip) => h('span', { className: `ext-chip ${TONE_CLASS[chip.tone]}`, textContent: chip.label })))
  }
}
