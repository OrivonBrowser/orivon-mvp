// Where an Account's panel may sit inside the confirmation sheet, worked out in main from the spec, the window, the sheet's own bounds and the height the panel
// asked for. The sheet that carries a panel has bands (the asker, the facts and the steps of a series at the top, the buttons at the foot) and the panel between
// them. The request's rows keep their room first: the top band is as tall as its words need, cut back only to leave the panel its floor in the room the window gives.
// The panel then takes the height it asked for (its page's own content, when it asks nothing), cut back to what is left, and the sheet is as tall as the three
// together, so a panel that draws a sentence does not leave a box of empty space. Nothing the panel says can take room from the rows or grow the sheet past the room,
// and a rectangle the page reports is only narrowed by this, never widened. Pure, no Electron.
import type { ConfirmExplained, ConfirmFacts, ConfirmSpec } from './confirm-spec.js'
import type { SeriesBody, SeriesStepView } from './series-body.js'
import type { PanelBox } from './panel-seam.js'

/** The sheet's width while a panel is drawn, in CSS pixels. */
export const PANEL_SHEET_WIDTH = 800
/** The least room a window must leave a sheet that carries a panel (below it the sheet draws the shell's own body), and the room the band of the asker and the facts is first worked out on. */
export const PANEL_SHEET_HEIGHT = 600
/** The most room the window gives it: what the rows and the panel do not take is not drawn, but a code the person must scan from the screen fits. */
export const PANEL_SHEET_MAX_HEIGHT = 820
/** The sheet's side padding, the row of small caps over the panel, and the foot that holds the buttons. */
export const SIDE_PX = 18
export const LABEL_PX = 26
export const FOOT_PX = 72
/** The least height the panel keeps; the band above it scrolls when the facts are longer than the room. */
export const MIN_BODY_PX = 140
/** The least the panel may be on a side; the same floor `validPanelRect` has. */
export const MIN_SIDE_PX = 64
/** The room the overlay host keeps between a centred sheet and the edges of the tab area (overlay-bounds.ts). */
const AREA_EDGE_PX = 8
/** The gap kept between the panel and everything the shell draws, taken after the rectangle is rounded inwards. */
export const GAP_PX = 3
/** What the question about a USB device takes above the box while it is up: its two rows and the room around them. */
export const STRIP_PX = 84

/** What the page lays out, handed to it by main: the rows of the sheet that carries a panel and the height of the sheet, which follows the window and the panel's own height. */
export interface PanelBands {
  readonly top: number
  readonly label: number
  readonly foot: number
  readonly height: number
}

/** The band of a setup sheet's title, which has no asker or facts. */
export const SETUP_TOP_PX = 56
/** The tallest the band of the asker and the facts may be in a sheet of the least height. */
export const MAX_TOP_PX = PANEL_SHEET_HEIGHT - LABEL_PX - FOOT_PX - MIN_BODY_PX
/** What the box under the band holds besides the panel: the stylesheet's padding under it (none: the foot keeps its own) and the gap `panelRectFor` keeps on each side. */
const BODY_PAD_PX = 0
export const BODY_CHROME_PX = BODY_PAD_PX + 2 * GAP_PX

// Heights of one line of each part of the band, and the gaps and boxes round them, in CSS pixels. The sheet's stylesheet draws the band's lines at exactly these heights and
// spaces its boxes by exactly these gaps (the `.cs-top` rules of confirm-sheet.css, whichever font the system draws with), and a test reads that file and holds the
// two equal: so a line is a count times a fixed height, and the band main lays is the band the page draws. A line count is the number of characters over how many
// fit a line, rounded up and never fewer than one; where text wraps the estimate leans high, since the band scrolls when it is short.
const HEAD_PAD = 26
const HEAD_GAP = 2
const ASKER_ROW_GAP = 4
const ORIGIN_LINE = 21
const ORIGIN_CHARS = 40
const BADGE_LINE = 17
const ASKS_LINE = 19
const ASKS_CHARS = 70
const ONBEHALF_LINE = 18
const STEP_LINE = 18
const OP_LINE = 18
const FACTS_PAD = 24
const FACTS_MIN_PX = 120
const FACTS_MARGIN_PX = 8
const HEADLINE_LINE = 22
const HEADLINE_CHARS = 50
const READBY_LINE = 16
const READBY_CHARS = 100
const BLOCK_GAP = 10
const CHIP_LINE = 22
const CHIP_GAP = 6
const CHIPS_PER_ROW = 3
const ROW_LINE = 18
const ROW_GAP = 4
const ROW_CHARS = 55
const PAYLOAD_LINE = 15
const PAYLOAD_CHARS = 52
// The box of what came out of the request, in the facts: a column as wide as its widest label and the values beside it, in a face whose characters are all one width.
// The character is counted a little wider than the widest such face draws it, so a line that only just fits is counted as it wraps, and the sizes round it are the stylesheet's.
const PAYLOAD_CHAR_PX = 7.55
const STRIPE_PX = 4
const FACTS_SIDE_PAD = 14
const PAYLOAD_SIDE_PAD = 10
const PAYLOAD_BORDER = 1
const LABEL_COLUMN_GAP = 14
const PAYLOAD_PX = PANEL_SHEET_WIDTH - 2 * SIDE_PX - STRIPE_PX - 2 * (FACTS_SIDE_PAD + PAYLOAD_BORDER + PAYLOAD_SIDE_PAD)
const CAPTION_LINE = 15
const CAPTION_GAP = 6
/** The dashed box round what came out of the request, apart from its rows: its border and padding, its caption and the gap under it. */
const PAYLOAD_BOX = 2 + 16 + CAPTION_LINE + CAPTION_GAP
// The notes the facts may carry under the rows: the browser's line for a page whose files nothing checked (two lines in the strip's width), the words an AI agent gave in a box
// like the request's, and a provider's block, which is a column of parts a gap apart in a frame of its own.
const NOTE_LINE = 18
const UNPROTECTED_PX = 2 * NOTE_LINE
const AGENT_CHARS = 100
const EXPLAIN_BOX = 18
const EXPLAIN_GAP = 6
const EXPLAIN_CAPTION = CAPTION_LINE
const EXPLAIN_FN_LINE = 15
const EXPLAIN_DOES_LINE = 19
const EXPLAIN_ITEM_LINE = 18
const EXPLAIN_ITEM_GAP = 4
const EXPLAIN_SMALL_LINE = 17
const EXPLAIN_TAGS_PX = 19
const EXPLAIN_CHARS = 85
const EXPLAIN_NOTE_CHARS = 100
const EXPLAIN_ROOM_PX = 700
const PARAM_LINE = 15
const PARAM_CHAR_PX = 7.8
const PARAM_CHROME_PX = 6
const PARAM_GAP_PX = 16

/** The size a rule of `confirm-sheet.css` must give, as the pixels of its property's values in order: a test holds the file equal to these. */
export interface BandRule {
  readonly selector: string
  readonly property: string
  readonly px: readonly number[]
}

/** Every size the band is counted from that the stylesheet decides, by the rule that holds it. */
export const BAND_CSS: readonly BandRule[] = [
  { selector: '.cs-body-panel', property: 'padding-bottom', px: [BODY_PAD_PX] },
  { selector: '.cs-head', property: 'padding', px: [14, 18, 12] },
  { selector: '.cs-head-main', property: 'gap', px: [HEAD_GAP] },
  { selector: '.cs-asker', property: 'gap', px: [ASKER_ROW_GAP, 8] },
  { selector: '.cs-top .cs-origin', property: 'line-height', px: [ORIGIN_LINE] },
  { selector: '.cs-top .cs-badge', property: 'line-height', px: [BADGE_LINE] },
  { selector: '.cs-top .cs-asks', property: 'line-height', px: [ASKS_LINE] },
  { selector: '.cs-top .cs-onbehalf', property: 'line-height', px: [ONBEHALF_LINE] },
  { selector: '.cs-top .cs-step', property: 'line-height', px: [STEP_LINE] },
  { selector: '.cs-top .cs-op', property: 'line-height', px: [OP_LINE] },
  { selector: '.cs-top .cs-facts', property: 'min-height', px: [FACTS_MIN_PX] },
  { selector: '.cs-top .cs-facts', property: 'margin-bottom', px: [FACTS_MARGIN_PX] },
  { selector: '.cs-facts', property: 'margin', px: [0, SIDE_PX] },
  { selector: '.cs-stripe', property: 'width', px: [STRIPE_PX] },
  { selector: '.cs-facts-main', property: 'padding', px: [FACTS_PAD / 2, FACTS_SIDE_PAD] },
  { selector: '.cs-facts-main', property: 'gap', px: [BLOCK_GAP] },
  { selector: '.cs-facts-main > .cs-facts-scroll', property: 'gap', px: [BLOCK_GAP] },
  { selector: '.cs-top .cs-headline', property: 'line-height', px: [HEADLINE_LINE] },
  { selector: '.cs-top .cs-chip', property: 'line-height', px: [CHIP_LINE - 6] },
  { selector: '.cs-chips', property: 'gap', px: [CHIP_GAP] },
  { selector: '.cs-rows', property: 'gap', px: [ROW_GAP, LABEL_COLUMN_GAP] },
  { selector: '.cs-top .cs-facts .cs-readby', property: 'line-height', px: [READBY_LINE] },
  { selector: '.cs-top .cs-facts .cs-rows', property: 'line-height', px: [ROW_LINE] },
  { selector: '.cs-top .cs-facts .cs-payload-rows', property: 'line-height', px: [PAYLOAD_LINE] },
  { selector: '.cs-top .cs-facts .cs-payload-caption', property: 'line-height', px: [CAPTION_LINE] },
  { selector: '.cs-payload', property: 'padding', px: [8, PAYLOAD_SIDE_PAD] },
  { selector: '.cs-payload-caption', property: 'margin', px: [0, 0, CAPTION_GAP] },
  { selector: '.cs-top .cs-facts .cs-unprotected-line', property: 'line-height', px: [NOTE_LINE] },
  { selector: '.cs-top .cs-facts .cs-agent-words', property: 'line-height', px: [NOTE_LINE] },
  { selector: '.cs-explain', property: 'padding', px: [8, 10] },
  { selector: '.cs-explain', property: 'gap', px: [EXPLAIN_GAP] },
  { selector: '.cs-top .cs-facts .cs-explain-caption', property: 'line-height', px: [EXPLAIN_CAPTION] },
  { selector: '.cs-top .cs-facts .cs-explain-fn', property: 'line-height', px: [EXPLAIN_FN_LINE] },
  { selector: '.cs-top .cs-facts .cs-explain-does', property: 'line-height', px: [EXPLAIN_DOES_LINE] },
  { selector: '.cs-top .cs-facts .cs-explain-items', property: 'line-height', px: [EXPLAIN_ITEM_LINE] },
  { selector: '.cs-explain-items', property: 'gap', px: [EXPLAIN_ITEM_GAP] },
  { selector: '.cs-top .cs-facts .cs-explain-items-more', property: 'line-height', px: [EXPLAIN_SMALL_LINE] },
  { selector: '.cs-top .cs-facts .cs-explain-more', property: 'line-height', px: [EXPLAIN_SMALL_LINE] },
  { selector: '.cs-top .cs-facts .cs-explain-note', property: 'line-height', px: [EXPLAIN_SMALL_LINE] },
  { selector: '.cs-top .cs-facts .cs-explain-params', property: 'line-height', px: [PARAM_LINE] },
  { selector: '.cs-explain-params', property: 'gap', px: [ROW_GAP, PARAM_GAP_PX] },
  { selector: '.cs-top .cs-facts .cs-tag', property: 'line-height', px: [PARAM_LINE] },
  { selector: '.cs-tag', property: 'padding', px: [2, 9] }
]

const linesOf = (text: string, perLine: number): number => Math.max(1, Math.ceil([...text].length / perLine))

// The head is a row of two columns: the asker and what it asks on the left, the operation's score on the right. The left column is as wide as its
// widest line wants and the right one has a basis of 45% of the head; when both do not fit, each gives way in proportion to its basis. So a wide
// badge narrows the operation's column, and its score wraps in what is left. A width is estimated from the characters, in pixels measured on the
// sheet's own styles; a character the dashes, symbols and wide scripts draw as an em counts as two.
const HEAD_ROOM_PX = PANEL_SHEET_WIDTH - 2 * SIDE_PX - 16
const SIDE_BASIS_PX = 0.45 * (PANEL_SHEET_WIDTH - 2 * SIDE_PX)
const EM_FROM = 0x2000
const ASKER_GAP_PX = 8
const WHO_CHROME_PX = 28
const ORIGIN_CHAR_PX = 7.8
const BADGE_CHROME_PX = 40
const BADGE_CHAR_PX = 6.3
const ASKS_CHAR_PX = 7
const ONBEHALF_CHAR_PX = 6.5
const OP_CHAR_PX = 6.5
const OP_LEAD_CHARS = 16

const unitsOf = (text: string): number => [...text].reduce((sum, char) => sum + ((char.codePointAt(0) ?? 0) >= EM_FROM ? 2 : 1), 0)

/** How many lines of its own the asker's badge takes below the origin, and how many lines the operation's score wraps over in its column. */
export interface HeadLines {
  readonly badge: number
  readonly operation: number
}

/** The lines of the head's two score parts, from the spec alone: the badge takes none while it fits beside the origin in the left column, and the operation's score wraps in the right column as the left one leaves it. */
export function headLines (spec: ConfirmSpec): HeadLines {
  const whoPx = WHO_CHROME_PX + ORIGIN_CHAR_PX * unitsOf(spec.asker.kind === 'site' ? spec.asker.origin : spec.asker.label)
  const badgePx = spec.asker.kind === 'site' && spec.asker.provider !== undefined ? BADGE_CHROME_PX + BADGE_CHAR_PX * unitsOf(spec.asker.provider) : 0
  const askerPx = badgePx === 0 ? whoPx : whoPx + ASKER_GAP_PX + badgePx
  const wants = Math.max(askerPx, ASKS_CHAR_PX * unitsOf(`asks you to ${spec.verb}`), spec.onBehalfOf === undefined ? 0 : ONBEHALF_CHAR_PX * unitsOf(`for ${spec.onBehalfOf}`))
  const kept = Math.min(1, HEAD_ROOM_PX / (wants + SIDE_BASIS_PX))
  const mainPx = wants * kept
  const sidePx = SIDE_BASIS_PX * kept
  const provider = spec.operationScore === 'not rated' ? undefined : spec.operationScore.provider
  return {
    badge: badgePx === 0 || askerPx <= mainPx ? 0 : Math.ceil(badgePx / mainPx),
    operation: provider === undefined ? 1 : Math.ceil((unitsOf(provider) + OP_LEAD_CHARS) * OP_CHAR_PX / sidePx)
  }
}

const rowsHeight = (rows: ReadonlyArray<{ readonly label: string, readonly value: string }>, perLine: number, line: number): number =>
  rows.reduce((sum, row) => sum + linesOf(`${row.label} ${row.value}`, perLine) * line, 0) + Math.max(0, rows.length - 1) * ROW_GAP

/** How many lines `text` takes in a column of `perLine` characters, its words wrapped whole and a word longer than the column broken where the line ends. */
function wrappedLines (text: string, perLine: number): number {
  let lines = 1
  let used = 0
  for (const word of text.split(/\s+/u).filter((each) => each !== '')) {
    let units = unitsOf(word)
    if (used > 0 && used + 1 + units <= perLine) {
      used += 1 + units
      continue
    }
    if (used > 0) lines += 1
    const more = Math.ceil(units / perLine) - 1
    lines += more
    units -= more * perLine
    used = units
  }
  return lines
}

/** How tall the lines of the request's box are: each row's value beside the widest label, and each line a Crypto quoted as a flag across the whole box. */
function payloadRowsHeight (rows: ConfirmFacts['rows'], said: ReadonlyArray<{ readonly value: string }>): number {
  const labelPx = Math.max(0, ...rows.map((row) => unitsOf(row.label))) * PAYLOAD_CHAR_PX
  const beside = Math.max(1, Math.floor((PAYLOAD_PX - labelPx - LABEL_COLUMN_GAP) / PAYLOAD_CHAR_PX))
  const whole = Math.floor(PAYLOAD_PX / PAYLOAD_CHAR_PX)
  const lines = [...rows.map((row) => wrappedLines(row.value, beside)), ...said.map((line) => wrappedLines(line.value, whole))]
  return lines.reduce((sum, count) => sum + count * PAYLOAD_LINE, 0) + Math.max(0, lines.length - 1) * ROW_GAP
}

/** How many rows the parameters of a provider's block fill when they wrap as they come: each is its name and its value a gap apart, and the parameters are a gap apart. */
function paramRows (params: ConfirmExplained['params']): number {
  let rows = 1
  let used = 0
  for (const param of params) {
    const width = PARAM_CHAR_PX * [...`${param.name}${param.value}`].length + PARAM_CHROME_PX
    if (used > 0 && used + PARAM_GAP_PX + width > EXPLAIN_ROOM_PX) {
      rows += 1
      used = 0
    }
    used += (used > 0 ? PARAM_GAP_PX : 0) + width
    // A value wider than the block, a whole hash under a long name, breaks onto lines of its own.
    rows += Math.ceil(width / EXPLAIN_ROOM_PX) - 1
  }
  return rows
}

const wordsOf = (sentence: ConfirmExplained['sentence']): string => sentence.map((piece) => ('text' in piece ? piece.text : piece.value)).join('')

/** How tall a provider's block is: its frame and its parts, one under another a gap apart, each at the line height the stylesheet gives it. */
function explainedHeight (explained: ConfirmExplained): number {
  const { items, params } = explained
  const itemParts = items === undefined ? [] : [...items.sentences.map((each) => linesOf(wordsOf(each), EXPLAIN_CHARS) * EXPLAIN_ITEM_LINE), ...(items.more === 0 ? [] : [EXPLAIN_SMALL_LINE])]
  const rows = paramRows(params)
  const parts = [
    EXPLAIN_CAPTION,
    linesOf(explained.signature, EXPLAIN_CHARS) * EXPLAIN_FN_LINE,
    linesOf(wordsOf(explained.sentence), EXPLAIN_CHARS) * EXPLAIN_DOES_LINE,
    ...(itemParts.length === 0 ? [] : [itemParts.reduce((sum, px) => sum + px, 0) + (itemParts.length - 1) * EXPLAIN_ITEM_GAP]),
    ...(params.length === 0 ? [] : [rows * PARAM_LINE + (rows - 1) * ROW_GAP]),
    ...(explained.more === 0 ? [] : [EXPLAIN_SMALL_LINE]),
    ...(explained.movesValue || explained.grantsPower ? [EXPLAIN_TAGS_PX] : []),
    ...(explained.note === undefined ? [] : [linesOf(explained.note, EXPLAIN_NOTE_CHARS) * EXPLAIN_SMALL_LINE])
  ]
  return EXPLAIN_BOX + parts.reduce((sum, px) => sum + px, 0) + (parts.length - 1) * EXPLAIN_GAP
}

/** A part of the facts under the one over it: the gap between them and its own height, or nothing when it has no height because it is not there. */
const under = (px: number): number => (px === 0 ? 0 : BLOCK_GAP + px)

// A series carries its steps in the same band, under the facts: each is a card with its own padding, a headline, a line for its score and gas limit, its chips and rows,
// the provider's block, the site's words and its conditions, and the steps are closed by one line of the browser's. The estimate leans high, since the band scrolls when it is short.
const STEP_PAD = 28
const STEP_HEADLINE_LINE = 19
const STEP_HEADLINE_CHARS = 48
const STEP_META_LINE = 18
const STEP_CHIP_ROW = 26
const STEP_PAYLOAD_CHROME = 36
const EXPLAIN_PX = 90
const SITE_WORDS_CHROME = 36
const SITE_WORDS_LINE = 18
const SITE_WORDS_CHARS = 60
const CHECK_LINE = 17
const CHECK_CHARS = 80
const SERIES_CLOSING_PX = 40

/** How many pills the facts' flags draw, and the rows of the request's box the flags of an installed Crypto draw: those are quoted lines in the box, not pills. */
function flagsOf (chips: ConfirmFacts['chips']): { readonly pills: number, readonly said: ReadonlyArray<{ readonly label: string, readonly value: string }> } {
  return { pills: chips.filter((chip) => chip.quoted !== true).length, said: chips.filter((chip) => chip.quoted === true).map((chip) => ({ label: '', value: chip.text })) }
}

function stepHeight (step: SeriesStepView): number {
  const shell = step.facts.rows.filter((row) => row.payload !== true)
  const { pills, said } = flagsOf(step.facts.chips)
  const payload = [...step.facts.rows.filter((row) => row.payload === true), ...said]
  return STEP_PAD + linesOf(step.facts.headline, STEP_HEADLINE_CHARS) * STEP_HEADLINE_LINE + STEP_META_LINE +
    (pills === 0 ? 0 : Math.ceil(pills / CHIPS_PER_ROW) * STEP_CHIP_ROW) +
    (shell.length === 0 ? 0 : rowsHeight(shell, ROW_CHARS, ROW_LINE)) +
    (step.explained === undefined ? 0 : EXPLAIN_PX) +
    (payload.length === 0 ? 0 : STEP_PAYLOAD_CHROME + rowsHeight(payload, PAYLOAD_CHARS, ROW_LINE)) +
    (step.label === undefined ? 0 : SITE_WORDS_CHROME + linesOf(step.label, SITE_WORDS_CHARS) * SITE_WORDS_LINE) +
    step.checks.reduce((sum, check) => sum + linesOf(check, CHECK_CHARS) * CHECK_LINE, 0)
}

/** How tall the title the site gave a series, its steps and the line that closes them are, one under the other. */
function seriesHeight (body: SeriesBody): number {
  const title = body.title === undefined ? 0 : SITE_WORDS_CHROME + linesOf(body.title, SITE_WORDS_CHARS) * SITE_WORDS_LINE + BLOCK_GAP
  return title + body.steps.reduce((sum, step) => sum + stepHeight(step) + BLOCK_GAP, 0) + SERIES_CLOSING_PX
}

/** How tall the head is: the asker, what it asks and for whom, and the step it is, down the left, and the operation's score on the right, whichever is taller. */
function headHeight (spec: ConfirmSpec): number {
  const who = spec.asker.kind === 'site' ? spec.asker.origin : spec.asker.label
  const lines = headLines(spec)
  const left = [
    linesOf(who, ORIGIN_CHARS) * ORIGIN_LINE + (lines.badge === 0 ? 0 : ASKER_ROW_GAP + lines.badge * BADGE_LINE),
    linesOf(`asks you to ${spec.verb}`, ASKS_CHARS) * ASKS_LINE,
    ...(spec.onBehalfOf === undefined ? [] : [linesOf(`for ${spec.onBehalfOf}`, ASKS_CHARS) * ONBEHALF_LINE]),
    ...(spec.step === undefined ? [] : [linesOf(spec.step, ASKS_CHARS) * STEP_LINE])
  ]
  return HEAD_PAD + Math.max(left.reduce((sum, px) => sum + px, 0) + (left.length - 1) * HEAD_GAP, lines.operation * OP_LINE)
}

/** How tall the strip of facts is: its headline, the line that says who read the request, chips and rows with the box round the payload's, and never under the floor the band holds it to. */
function factsHeight (spec: ConfirmSpec): number {
  const { headline, rows, chips } = spec.facts
  const shell = rows.filter((row) => row.payload !== true)
  const { pills, said } = flagsOf(chips)
  const payload = rows.filter((row) => row.payload === true)
  const chipRows = Math.ceil(pills / CHIPS_PER_ROW)
  const natural = FACTS_PAD + linesOf(headline, HEADLINE_CHARS) * HEADLINE_LINE +
    under(spec.readBy === undefined ? 0 : linesOf(`Read by ${spec.readBy.name}, Not rated`, READBY_CHARS) * READBY_LINE) +
    under(spec.unprotected === true ? UNPROTECTED_PX : 0) +
    under(pills === 0 ? 0 : chipRows * CHIP_LINE + (chipRows - 1) * CHIP_GAP) +
    under(shell.length === 0 ? 0 : rowsHeight(shell, ROW_CHARS, ROW_LINE)) +
    under(spec.explained === undefined ? 0 : explainedHeight(spec.explained)) +
    under(payload.length + said.length === 0 ? 0 : PAYLOAD_BOX + payloadRowsHeight(payload, said)) +
    under(spec.agentWords === undefined ? 0 : PAYLOAD_BOX + linesOf(spec.agentWords, AGENT_CHARS) * NOTE_LINE)
  return Math.max(FACTS_MIN_PX, natural)
}

/** How tall the asker and the facts are, and the steps under them when the body is a series, from the spec alone, counted in lines at the fixed line heights the stylesheet draws. */
function naturalTopBand (spec: ConfirmSpec): number {
  if (spec.setup === true) return SETUP_TOP_PX
  return headHeight(spec) + factsHeight(spec) + FACTS_MARGIN_PX + (spec.body.kind === 'series' ? seriesHeight(spec.body) : 0)
}

/**
 * The band of the asker and the facts in a sheet that may be `room` tall, leaving the box under it `floor`: as tall as what it holds, so nothing in it scrolls, and cut back only
 * to that floor. With no more said it is the band of a sheet of the least height, which holds the panel at `MIN_BODY_PX`.
 */
export function topBand (spec: ConfirmSpec, room: number = PANEL_SHEET_HEIGHT, floor: number = MIN_BODY_PX): number {
  return Math.max(0, Math.min(naturalTopBand(spec), room - LABEL_PX - FOOT_PX - floor))
}

/** The least height the overlay host gives the sheet, whatever the room: a sliver reads as broken, so the floor wins over a tiny room. */
export const SHEET_MIN_PX = 260

/**
 * The tallest the sheet that carries no panel may be in a window whose content is `content` tall, with `chrome` of it above the tab area:
 * the room the overlay host leaves a centred view (the area less its edges), at most `PANEL_SHEET_HEIGHT` and at least the floor. The
 * page bounds the sheet to it, so a long statement scrolls only its rows and the headline, the pill and the two buttons stay in view. It is
 * worked out from the window alone, never from the sheet's own height, which would make the page's size report chase itself.
 */
export function roomForSheet (content: number, chrome: number): number {
  const room = content - chrome - 2 * AREA_EDGE_PX
  return Math.round(Math.max(SHEET_MIN_PX, Math.min(PANEL_SHEET_HEIGHT, Number.isFinite(room) ? room : PANEL_SHEET_HEIGHT)))
}

/** Whether a window whose content is `content` tall, with `chrome` of it above the tab area, leaves the sheet its least height and the room the overlay host keeps to the area's edges. */
export function roomForPanelSheet (content: number, chrome: number): boolean {
  return content - chrome - 2 * AREA_EDGE_PX >= PANEL_SHEET_HEIGHT
}

/**
 * How tall the sheet that carries a panel is in a window whose content is `content` tall, with `chrome` of it above the tab area: the room the
 * overlay host leaves a centred view, at least `PANEL_SHEET_HEIGHT` and at most `PANEL_SHEET_MAX_HEIGHT`; null when the window leaves less than the
 * least, so the sheet draws the shell's own body. Like `roomForSheet` it comes from the window alone, never from what the page measured, so a page
 * that lays itself out to it does not make the height it reports chase itself.
 */
export function panelSheetHeight (content: number, chrome: number): number | null {
  if (!roomForPanelSheet(content, chrome)) return null
  return Math.round(Math.min(PANEL_SHEET_MAX_HEIGHT, content - chrome - 2 * AREA_EDGE_PX))
}

/**
 * The row under the label that a panel asking for `wanted` pixels of its own page needs, `wanted` being in the sheet's pixels: the panel at that height, never less than a
 * page can be (`MIN_SIDE_PX`) and never more than the sheet's most, and the room the stylesheet and the gap round it keep.
 */
export function bodyFor (wanted: number): number {
  return Math.ceil(Math.min(PANEL_SHEET_MAX_HEIGHT, Math.max(MIN_SIDE_PX, Number.isNaN(wanted) ? 0 : wanted))) + BODY_CHROME_PX
}

/**
 * The bands of a sheet in a window that leaves it `room` (`PANEL_SHEET_HEIGHT` when none is given), for a panel that wants `wanted` pixels, or null while it has not said.
 * The request's rows come first: the top band is as tall as its words need, cut back only to leave the panel `MIN_BODY_PX` (or what it wants, when that is less). The
 * panel then takes what it wants of what is left, and the sheet is as tall as the bands and the panel together; a panel that has not said takes all that is left, and so
 * does the panel of a setup, whose page is the person's to scroll. The result never exceeds `room`, and a panel that wants more or less moves no row of the request.
 */
export function bandsOf (spec: ConfirmSpec, room: number = PANEL_SHEET_HEIGHT, wanted: number | null = null): PanelBands {
  const need = wanted === null || spec.setup === true ? null : bodyFor(wanted)
  const top = topBand(spec, room, Math.min(need ?? MIN_BODY_PX, MIN_BODY_PX))
  const left = Math.max(0, room - top - LABEL_PX - FOOT_PX)
  const body = need === null ? left : Math.min(need, left)
  return { top, label: LABEL_PX, foot: FOOT_PX, height: top + LABEL_PX + body + FOOT_PX }
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

const isBox = (value: unknown): value is PanelBox => {
  if (typeof value !== 'object' || value === null) return false
  const { x, y, width, height } = value as Record<string, unknown>
  return finite(x) && finite(y) && finite(width) && finite(height) && x >= 0 && y >= 0 && width >= 0 && height >= 0
}

/**
 * The rectangle, in the window's content pixels, that the panel may take: what the sheet's page reported for its body (CSS pixels, from
 * the sheet's own origin) times the sheet's zoom factor, rounded inwards with a gap, and narrowed to the room between the bands main
 * computed, a gap over the foot even when the report is of a taller sheet. Null when nothing was reported, when the sheet is not the height main computed for it (its page has not grown yet, or the window has no
 * room), or when what is left is too small to be a page. `sheet` is the sheet view's bounds as main reads them.
 */
export function panelRectFor (sheet: PanelBox, reported: unknown, bands: PanelBands, zoom: number): PanelBox | null {
  if (!isBox(reported) || !isBox(sheet)) return null
  const scale = finite(zoom) && zoom > 0 ? zoom : 1
  if (Math.round(sheet.height) !== Math.round(bands.height * scale)) return null
  const side = Math.ceil(SIDE_PX * scale)
  const left = Math.max(sheet.x + side, sheet.x + Math.ceil(reported.x * scale) + GAP_PX)
  const top = Math.max(sheet.y + Math.ceil((bands.top + bands.label) * scale), sheet.y + Math.ceil(reported.y * scale) + GAP_PX)
  const right = Math.min(sheet.x + sheet.width - side, sheet.x + Math.floor((reported.x + reported.width) * scale) - GAP_PX, left + Math.floor(PANEL_SHEET_WIDTH * scale))
  const bottom = Math.min(sheet.y + sheet.height - Math.ceil(bands.foot * scale) - GAP_PX, sheet.y + Math.floor((reported.y + reported.height) * scale) - GAP_PX)
  const width = right - left
  const height = bottom - top
  if (width < MIN_SIDE_PX || height < MIN_SIDE_PX) return null
  return { x: left, y: top, width, height }
}
