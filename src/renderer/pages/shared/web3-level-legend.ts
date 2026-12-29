// What each Web3 Score mark means, in the words the Web3 Score card and the Scores page both say: the four levels, Web? and Unprotected,
// each with its mark painted as every surface paints it (`mark-paint.ts`). The scale is the root README.md's, said to someone who has never
// heard of it; each level keeps the one before.
import { MARK_LABELS, web3Mark } from '../../../trust/web3-mark.js'
import type { ScoreLevel } from '../../../trust/website-level.js'
import { h } from './dom.js'
import { paintMark } from './mark-paint.js'

export const LEVEL_MEANINGS: ReadonlyArray<{ readonly level: ScoreLevel, readonly meaning: string }> = [
  { level: 1, meaning: 'A standard website. You get whatever its server sends you.' },
  { level: 2, meaning: 'Its files are checked against what its owner published, so nobody in between can change them.' },
  { level: 3, meaning: 'Also open source, and it reaches nothing outside without your consent.' },
  { level: 4, meaning: 'Also relies on no server at all: nobody can switch it off or show you false data.' }
]

/** Where Web? is explained, up to the mark itself: the card draws the mark after it and a full stop after that. */
export const UNSCORED_LEAD = 'Orivon checks Levels 1 and 2 on this computer. Levels 3 and 4 come from the score provider you choose; until it has judged a site, the mark reads '

const UNPROTECTED_WORDS = 'A Level 1 page that came over plain HTTP.'

/** A mark of a level, the gray Web? of a Level 2 no provider has judged, or the red Unprotected of a Level 1 page that came over plain HTTP. */
export type LegendMark = ScoreLevel | 'unscored' | 'unprotected'

export interface LegendEntry {
  readonly mark: LegendMark
  /** "Level 2" beside a graded mark; none for the two marks that qualify a level. */
  readonly label: string | null
  readonly words: string
  /** The mark's hover and screen-reader words. */
  readonly title: string
}

/** The six marks a person meets beside an address, in the order the scale is told. */
export const LEGEND: readonly LegendEntry[] = [
  ...LEVEL_MEANINGS.map(({ level, meaning }): LegendEntry => ({
    mark: level,
    label: `Level ${String(level)}`,
    words: meaning,
    title: `Level ${String(level)} (${web3Mark(level)})`
  })),
  { mark: 'unscored', label: null, words: `${UNSCORED_LEAD}${MARK_LABELS.unscored}.`, title: 'No Web3 Score provider has judged it yet' },
  { mark: 'unprotected', label: null, words: UNPROTECTED_WORDS, title: `${MARK_LABELS.unprotected}: a Level 1 page that came over plain HTTP` }
]

/** The chip of `entry`: the `.web3-mark` every surface draws, painted from the level the entry stands for, with the entry's title as its name. */
export function legendMark (entry: LegendEntry): HTMLElement {
  const chip = h('span', { className: 'web3-mark small' })
  const level = entry.mark === 'unscored' ? 2 : entry.mark === 'unprotected' ? 1 : entry.mark
  paintMark(chip, level, entry.mark === 'unscored', entry.mark === 'unprotected')
  chip.setAttribute('role', 'img')
  chip.setAttribute('aria-label', entry.title)
  chip.title = entry.title
  return chip
}
