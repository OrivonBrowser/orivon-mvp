// What a code's decoder wrote, as the facts strip of the confirmation sheet. A decoder answers one line of text; this
// splits it and nothing more: it adds no word of its own to the payload's, and never reads a line as the decoder's own
// structure unless the code writes its lines that way. Pure.
import type { OperationNamed } from '../../trust/operation-mix.js'
import type { ConfirmChip, ConfirmFacts, ConfirmRow } from '../shell/confirm-sheet/confirm-spec.js'
import { TORN_SPELLING } from '../../standards/decoders/hidden-characters.js'

/** How a code writes its line: Ethereum as parts joined by ` | `, the others as sentences. A line is never read in the other style, because a quoted message can hold either. */
export type FactsStyle = 'parts' | 'sentences'

const SEPARATOR = ' | '
const WARNING = 'Warning: '
const HEADLINE_CHARS = 160
const ROW_CHARS = 200
const MAX_ROWS = 12
const MAX_CHIPS = 4
const CUT = '...'

/** The decoder gave nothing: the person is told so, and the request is rated for it by the caller. */
export const UNREADABLE_FACTS: ConfirmFacts = {
  headline: 'The browser cannot read this request',
  rows: [],
  chips: [{ kind: 'danger', text: 'Nothing here can be checked' }]
}

const unescaped = (part: string): string => part.replaceAll('\\|', '|')

function fromParts (line: string): ConfirmFacts {
  const [first = '', ...rest] = line.split(SEPARATOR).map(unescaped)
  const chips: ConfirmChip[] = []
  const rows: ConfirmRow[] = []
  for (const part of rest) {
    if (part.startsWith(WARNING)) {
      chips.push({ kind: 'caution', text: part.slice(WARNING.length) })
      continue
    }
    const at = part.indexOf(': ')
    rows.push(at > 0 ? { label: part.slice(0, at), value: part.slice(at + 2) } : { label: 'Detail', value: part })
  }
  return { headline: first, rows, chips }
}


/** The start of `text` up to `max` characters, cut at a space when one is near and never inside a spelled character, and what is left of it. */
function chunk (text: string, max: number): [string, string] {
  if (text.length <= max) return [text, '']
  const space = text.lastIndexOf(' ', max)
  const torn = space > max / 2 ? null : TORN_SPELLING.exec(text.slice(0, max))
  const at = space > max / 2 ? space : torn !== null && torn.index > 0 ? torn.index : max
  return [text.slice(0, at).trimEnd(), text.slice(at).trimStart()]
}

/**
 * Leading `Warning: ...` sentences are chips. The headline is the first sentence of the rest and nothing more, because the decoder writes what the
 * page supplied after it; every later word goes into rows of `Details`, which the sheet draws as the request's own, so none of it is lost.
 */
function fromSentences (line: string): ConfirmFacts {
  const chips: ConfirmChip[] = []
  let rest = line
  while (rest.startsWith(WARNING)) {
    const end = rest.indexOf('. ')
    const sentence = end === -1 ? rest.replace(/\.$/, '') : rest.slice(0, end)
    chips.push({ kind: 'caution', text: sentence.slice(WARNING.length) })
    rest = end === -1 ? '' : rest.slice(end + 2)
  }
  const end = rest.indexOf('. ')
  const [first, later] = end === -1 ? [rest, ''] : [rest.slice(0, end + 1), rest.slice(end + 2)]
  const [headline, overflow] = chunk(first, HEADLINE_CHARS)
  const afterHeadline = [overflow, later].filter((part) => part !== '').join(' ')
  const rows: ConfirmRow[] = []
  for (let left = afterHeadline; left !== '' && rows.length < MAX_ROWS;) {
    const [piece, remaining] = chunk(left, ROW_CHARS)
    rows.push({ label: 'Details', value: piece })
    left = remaining
  }
  return { headline, rows, chips }
}

export function factsFromLine (line: string, style: FactsStyle): ConfirmFacts {
  const facts = style === 'parts' ? fromParts(line) : fromSentences(line)
  return { ...facts, chips: facts.chips.slice(0, MAX_CHIPS) }
}

/** The chips of `chips` cut to the strip: every one the browser wrote keeps its place ahead of the chips an installed Crypto wrote (`quoted`), which fill only what is left. */
export function fitChips (chips: readonly ConfirmChip[]): ConfirmChip[] {
  return [...chips.filter((chip) => chip.quoted !== true), ...chips.filter((chip) => chip.quoted === true)].slice(0, MAX_CHIPS)
}

/** `warnings` of the screening, ahead of the decoder's own: they say what is wrong with the request, not what it holds. */
export function withWarnings (facts: ConfirmFacts, warnings: readonly string[]): ConfirmFacts {
  if (warnings.length === 0) return facts
  return { ...facts, chips: fitChips([...warnings.map((text): ConfirmChip => ({ kind: 'danger', text })), ...facts.chips]) }
}

/** Whether a chip's `text` says what the browser's `ours` says: the same words, or those words cut short with `...` by a facts line too long for the Crypto to write whole. */
const sameWords = (text: string, ours: string): boolean => text === ours || (text.length > CUT.length && text.endsWith(CUT) && ours.startsWith(text.slice(0, -CUT.length)))

/**
 * `cautions` the shell adds, as caution chips after every danger chip and before the decoder's own cautions, so a full strip cuts the decoder's last chips and never these; the chips of an installed Crypto come last of all.
 * A caution that a chip the browser wrote already says is not drawn twice, and a chip (a Crypto's, or a decoder's cut short) that says the same words gives way to the browser's, which stands whatever the Crypto wrote or left out.
 */
export function withCautions (facts: ConfirmFacts, cautions: readonly string[]): ConfirmFacts {
  const said = new Set(facts.chips.filter((chip) => chip.quoted !== true).map((chip) => chip.text))
  const added = [...new Set(cautions)].filter((text) => !said.has(text))
  if (added.length === 0) return facts
  const own = added.map((text): ConfirmChip => ({ kind: 'caution', text }))
  const kept = facts.chips.filter((chip) => !added.some((text) => sameWords(chip.text, text)))
  const browser = kept.filter((chip) => chip.quoted !== true)
  const chips = [...browser.filter((chip) => chip.kind === 'danger'), ...own, ...browser.filter((chip) => chip.kind !== 'danger'), ...kept.filter((chip) => chip.quoted === true)]
  return { ...facts, chips: chips.slice(0, MAX_CHIPS) }
}

/** `rows` the shell wrote about the request, after the rows the decoder read: the shell's own words, which are not in the bytes and not the page's, so the sheet draws them as its facts under any label. They never give way: when the strip is full it is the decoder's last rows that do. */
export function withRows (facts: ConfirmFacts, rows: readonly ConfirmRow[]): ConfirmFacts {
  if (rows.length === 0) return facts
  const own = rows.slice(0, MAX_ROWS).map((row): ConfirmRow => ({ label: row.label, value: row.value, shell: true }))
  return { ...facts, rows: [...facts.rows.slice(0, MAX_ROWS - own.length), ...own] }
}

/** `notes` after the rows the decoder read: text that came with the request, drawn as the request's own and never as a fact the bytes state. The notes give way when the strip is full. */
export function withNotes (facts: ConfirmFacts, notes: readonly ConfirmRow[]): ConfirmFacts {
  if (notes.length === 0) return facts
  return { ...facts, rows: [...facts.rows, ...notes.map((note): ConfirmRow => ({ ...note, payload: true }))].slice(0, MAX_ROWS) }
}

/** What the provider that judged the spender calls it, and who said so, after the spender's address: `0x27...b4, Name per Provider`. The name is the provider's text, which the sheet cleans like any other. It joins the row the decoder wrote for the spender; where a Crypto's words hold the spender (its rows are its own and never amended), it is a row of the shell's, written over the address the browser read from the request's bytes. */
export function withSpenderNamed (facts: ConfirmFacts, named: OperationNamed | null, spender?: string): ConfirmFacts {
  if (named === null) return facts
  const at = facts.rows.findIndex((row) => row.label === 'Spender' && row.payload !== true)
  const row = facts.rows[at]
  const value = (address: string): string => `${address}, ${named.name} per ${named.by}`
  if (row !== undefined) return { ...facts, rows: facts.rows.map((each) => each === row ? { ...row, value: value(row.value) } : each) }
  return spender === undefined ? facts : withRows(facts, [{ label: 'Spender', value: value(spender) }])
}
