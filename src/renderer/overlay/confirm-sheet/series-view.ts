// The steps of a series sheet, drawn. Main writes every word of a step (its reading, the warnings, the contract score, each condition, the gas limit)
// from the bytes it prepared; the site's own words, its title and a step's label, are the only text a site chose, and they are drawn in the
// dashed box of the request's words under a caption that says whose they are, never in the shell's own style. Every step is drawn whole: nothing is folded away.
import { h } from '../../pages/shared/dom.js'
import { stopIcon } from '../../pages/shared/icons.js'
import { withQualifier } from '../../pages/shared/provider-name-view.js'
import type { ConfirmRow } from '../../../main/shell/confirm-sheet/confirm-spec.js'
import type { SeriesBody, SeriesStepView } from '../../../main/shell/confirm-sheet/series-body.js'
import { explainBlock } from './explain-view.js'
import { riskWordOf, SERIES_CLOSING, SITE_SERIES_CAPTION, SITE_STEP_CAPTION, stepName, stepScoreText } from './view.js'

const GAS_LABEL = 'Gas limit'

/** Rows as a list of terms and values; the rows a request holds go in the monospace box, the shell's own in plain type. */
const rowList = (rows: readonly ConfirmRow[], className: string): HTMLElement => h('dl', { className }, ...rows.flatMap((row) => [h('dt', null, row.label), h('dd', null, row.value)]))

/** What a site wrote, in the box a request's words are drawn in. */
const siteWords = (caption: string, words: string): HTMLElement =>
  h('div', { className: 'cs-payload cs-site' }, h('p', { className: 'cs-payload-caption' }, caption), h('p', { className: 'cs-payload-rows cs-site-words' }, words))

function stepItem (step: SeriesStepView, of: number): HTMLElement {
  const name = stepName(step.number, of)
  // The gas limit is the shell's row, after the ones the decoder read from the step's bytes.
  const shellRows: ConfirmRow[] = [...step.facts.rows.filter((row) => row.payload !== true), { label: GAS_LABEL, value: step.gas }]
  const payloadRows = step.facts.rows.filter((row) => row.payload === true)
  const risk = h('span', { className: 'cs-sstep-risk', title: riskWordOf(step.risk) }, step.risk === 'severe' ? stopIcon() : null, riskWordOf(step.risk))
  const item = h('li', { className: 'cs-sstep', ariaLabel: `${name}: ${step.facts.headline}` },
    h('div', { className: 'cs-sstep-head' },
      h('span', { className: 'cs-sstep-num', title: name }, String(step.number)),
      h('p', { className: 'cs-sstep-headline' }, step.facts.headline),
      risk),
    h('p', { className: 'cs-sstep-score' }, ...withQualifier(stepScoreText(step.score))),
    step.facts.chips.length === 0 ? null : h('ul', { className: 'cs-chips' }, ...step.facts.chips.map((chip) => h('li', { className: `cs-chip ${chip.kind}` }, chip.kind === 'danger' ? stopIcon() : null, chip.text))),
    rowList(shellRows, 'cs-rows'),
    step.explained === undefined ? null : explainBlock(step.explained, true),
    payloadRows.length === 0 ? null : h('div', { className: 'cs-payload' }, h('p', { className: 'cs-payload-caption' }, 'From the request'), rowList(payloadRows, 'cs-rows cs-payload-rows')),
    step.label === undefined ? null : siteWords(SITE_STEP_CAPTION, step.label),
    step.checks.length === 0 ? null : h('ul', { className: 'cs-sstep-checks', ariaLabel: `Conditions of ${name.toLowerCase()}` }, ...step.checks.map((line) => h('li', null, line))))
  item.dataset['risk'] = step.risk
  return item
}

/** The steps in the order they are sent, each with its own reading, and the browser's line about what happens when one fails. */
export function seriesBody (body: SeriesBody): HTMLElement {
  return h('section', { className: 'cs-body cs-series', ariaLabel: 'The transactions of this series' },
    body.title === undefined ? null : siteWords(SITE_SERIES_CAPTION, body.title),
    h('ol', { className: 'cs-sstep-list' }, ...body.steps.map((step) => stepItem(step, body.steps.length))),
    h('p', { className: 'cs-series-closing' }, SERIES_CLOSING))
}
