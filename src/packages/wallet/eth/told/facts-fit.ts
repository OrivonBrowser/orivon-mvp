// The facts of an answer held to the bounds of the rules: a label past 40 characters is cut, a caution past 64 is cut to a chip with its whole text kept as a `Warning` row, a fifth caution
// is that row alone, and past 80 rows the last ones give way to the ones the Crypto writes of the request itself. Pure.
import type { CryptoFacts } from '../../../../wallet/crypto.js'

const MAX_HEADLINE = 160
const MAX_LABEL = 40
const MAX_CHIP = 64
const MAX_CHIPS = 4
const MAX_ROWS = 80
const WARNING = 'Warning'

export type Chip = CryptoFacts['chips'][number]
export type Row = CryptoFacts['rows'][number]

export const cut = (text: string, max: number): string => text.length <= max ? text : `${text.slice(0, max - 3)}...`

/**
 * `facts` with `chips` in the strip (dangers first, then `chips` ahead of the cautions already there, each said once) and `rows` of the Crypto's own after the request's, which keep their place when
 * the strip of rows is full.
 */
export function withAdded (facts: CryptoFacts, chips: readonly Chip[], rows: readonly Row[] = []): CryptoFacts {
  const all = [...chips, ...facts.chips].filter((chip, at, list) => list.findIndex((other) => other.text === chip.text) === at)
  const ordered = [...all.filter((chip) => chip.kind === 'danger'), ...all.filter((chip) => chip.kind !== 'danger')]
  const shown = ordered.slice(0, MAX_CHIPS)
  const spilled: Row[] = ordered.flatMap((chip, at) => at >= MAX_CHIPS || chip.text.length > MAX_CHIP ? [{ label: WARNING, value: chip.text }] : [])
  const own = [...spilled, ...rows].slice(0, MAX_ROWS)
  const before = facts.rows.filter((row) => !own.some((other) => other.label === row.label && other.value === row.value))
  return {
    headline: cut(facts.headline, MAX_HEADLINE),
    rows: [...before.slice(0, MAX_ROWS - own.length), ...own].map((row) => ({ label: cut(row.label, MAX_LABEL), value: row.value })),
    chips: shown.map((chip) => ({ kind: chip.kind, text: cut(chip.text, MAX_CHIP) }))
  }
}
