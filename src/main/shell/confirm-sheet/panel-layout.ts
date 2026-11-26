// Where an Account's panel may sit inside the confirmation sheet, worked out in main from the spec, the window and the sheet's own bounds.
// The sheet that carries a panel is as tall as the window leaves it (between a least and a most height) and has fixed bands (the asker,
// the facts and the steps of a series at the top, the buttons at the foot); the panel takes every pixel between them. So the panel's rectangle never depends on what
// the page measured or on text a payload wrote. What the page reports of its body is only narrowed by this, never widened. Pure, no Electron.
import type { ConfirmSpec } from './confirm-spec.js'
import type { SeriesBody, SeriesStepView } from './series-body.js'
import type { PanelBox } from './panel-seam.js'

/** The sheet's width while a panel is drawn, in CSS pixels. */
export const PANEL_SHEET_WIDTH = 800
/** The least height of a sheet that carries a panel, and the height the band of the asker and the facts is worked out on. */
export const PANEL_SHEET_HEIGHT = 600
/** The most height it grows to when the window has the room: everything above `PANEL_SHEET_HEIGHT` goes to the panel, so a code the person must scan from the screen fits. */
export const PANEL_SHEET_MAX_HEIGHT = 820
/** The sheet's side padding, the row of small caps over the panel, and the foot that holds the buttons. */
export const SIDE_PX = 18
export const LABEL_PX = 30
export const FOOT_PX = 84
/** The least height the panel keeps; the band above it scrolls when the facts are longer than the room. */
export const MIN_BODY_PX = 140
/** The least the panel may be on a side; the same floor `validPanelRect` has. */
export const MIN_SIDE_PX = 64
/** The room the overlay host keeps between a centred sheet and the edges of the tab area (overlay-bounds.ts). */
const AREA_EDGE_PX = 8
/** The gap kept between the panel and everything the shell draws, taken after the rectangle is rounded inwards. */
export const GAP_PX = 3

/** What the page lays out, handed to it by main: the fixed rows of the sheet that carries a panel and the height of the sheet, which follows the window. */
export interface PanelBands {
  readonly top: number
  readonly label: number
  readonly foot: number
  readonly height: number
}

/** The band of a setup sheet's title, which has no asker or facts. */
export const SETUP_TOP_PX = 56
/** The tallest the band of the asker and the facts may be. */
export const MAX_TOP_PX = PANEL_SHEET_HEIGHT - LABEL_PX - FOOT_PX - MIN_BODY_PX

// Heights and widths of one line of each part, measured on the sheet's own styles. A line count is the number of characters over how
// many fit a line, rounded up and never fewer than one; the estimate leans high, since the band scrolls when it is short.
const HEAD_PAD = 26
const ORIGIN_LINE = 21
const ORIGIN_CHARS = 40
const ASKS_LINE = 19
const ASKS_CHARS = 70
const ONBEHALF_LINE = 18
const FACTS_PAD = 24
const HEADLINE_LINE = 22
const HEADLINE_CHARS = 50
const BLOCK_GAP = 10
const CHIP_ROW = 26
const CHIPS_PER_ROW = 3
const ROW_LINE = 18
const ROW_GAP = 4
const ROW_CHARS = 55
const PAYLOAD_CHARS = 52
const PAYLOAD_CHROME = 36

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
const BADGE_LINE = 17
const OP_LINE = 18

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

const rowsHeight = (rows: ReadonlyArray<{ readonly label: string, readonly value: string }>, perLine: number): number =>
  rows.reduce((sum, row) => sum + linesOf(`${row.label} ${row.value}`, perLine) * ROW_LINE, 0) + Math.max(0, rows.length - 1) * ROW_GAP

// A series carries its steps in the same band, under the facts: each is a card with its own padding, a headline, a line for its score and gas limit, its chips and rows,
// the provider's block, the site's words and its conditions, and the steps are closed by one line of the browser's. The estimate leans high, since the band scrolls when it is short.
const STEP_PAD = 28
const STEP_HEADLINE_LINE = 19
const STEP_HEADLINE_CHARS = 48
const STEP_META_LINE = 18
const EXPLAIN_PX = 90
const SITE_WORDS_CHROME = 36
const SITE_WORDS_LINE = 18
const SITE_WORDS_CHARS = 60
const CHECK_LINE = 17
const CHECK_CHARS = 80
const SERIES_CLOSING_PX = 40

function stepHeight (step: SeriesStepView): number {
  const shell = step.facts.rows.filter((row) => row.payload !== true)
  const payload = step.facts.rows.filter((row) => row.payload === true)
  return STEP_PAD + linesOf(step.facts.headline, STEP_HEADLINE_CHARS) * STEP_HEADLINE_LINE + STEP_META_LINE +
    (step.facts.chips.length === 0 ? 0 : Math.ceil(step.facts.chips.length / CHIPS_PER_ROW) * CHIP_ROW) +
    (shell.length === 0 ? 0 : rowsHeight(shell, ROW_CHARS)) +
    (step.explained === undefined ? 0 : EXPLAIN_PX) +
    (payload.length === 0 ? 0 : PAYLOAD_CHROME + rowsHeight(payload, PAYLOAD_CHARS)) +
    (step.label === undefined ? 0 : SITE_WORDS_CHROME + linesOf(step.label, SITE_WORDS_CHARS) * SITE_WORDS_LINE) +
    step.checks.reduce((sum, check) => sum + linesOf(check, CHECK_CHARS) * CHECK_LINE, 0)
}

/** How tall the title the site gave a series, its steps and the line that closes them are, one under the other. */
function seriesHeight (body: SeriesBody): number {
  const title = body.title === undefined ? 0 : SITE_WORDS_CHROME + linesOf(body.title, SITE_WORDS_CHARS) * SITE_WORDS_LINE + BLOCK_GAP
  return title + body.steps.reduce((sum, step) => sum + stepHeight(step) + BLOCK_GAP, 0) + SERIES_CLOSING_PX
}

/** How tall the asker and the facts are, and the steps under them when the body is a series, from the spec alone: a count of lines at fixed line heights, capped at what leaves the panel its room. */
export function topBand (spec: ConfirmSpec): number {
  if (spec.setup === true) return SETUP_TOP_PX
  const who = spec.asker.kind === 'site' ? spec.asker.origin : spec.asker.label
  const lines = headLines(spec)
  const main = linesOf(who, ORIGIN_CHARS) * ORIGIN_LINE + lines.badge * BADGE_LINE + linesOf(`asks you to ${spec.verb}`, ASKS_CHARS) * ASKS_LINE +
    (spec.onBehalfOf === undefined ? 0 : linesOf(`for ${spec.onBehalfOf}`, ASKS_CHARS) * ONBEHALF_LINE)
  const head = HEAD_PAD + Math.max(main, lines.operation * OP_LINE)
  const { headline, rows, chips } = spec.facts
  const shell = rows.filter((row) => row.payload !== true)
  const payload = rows.filter((row) => row.payload === true)
  const facts = FACTS_PAD + linesOf(headline, HEADLINE_CHARS) * HEADLINE_LINE +
    (chips.length === 0 ? 0 : BLOCK_GAP + Math.ceil(chips.length / CHIPS_PER_ROW) * CHIP_ROW) +
    (shell.length === 0 ? 0 : BLOCK_GAP + rowsHeight(shell, ROW_CHARS)) +
    (payload.length === 0 ? 0 : BLOCK_GAP + PAYLOAD_CHROME + rowsHeight(payload, PAYLOAD_CHARS))
  return Math.min(MAX_TOP_PX, head + BLOCK_GAP + facts + (spec.body.kind === 'series' ? BLOCK_GAP + seriesHeight(spec.body) : 0))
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

/** The bands of a sheet `height` tall (`PANEL_SHEET_HEIGHT` when none is given); the band at the top is the same at every height, so only the panel grows. */
export function bandsOf (spec: ConfirmSpec, height: number = PANEL_SHEET_HEIGHT): PanelBands {
  return { top: topBand(spec), label: LABEL_PX, foot: FOOT_PX, height }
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
 * computed. Null when nothing was reported, when the sheet is not the height main computed for it (its page has not grown yet, or the window has no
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
  const bottom = Math.min(sheet.y + sheet.height - Math.ceil(bands.foot * scale), sheet.y + Math.floor((reported.y + reported.height) * scale) - GAP_PX)
  const width = right - left
  const height = bottom - top
  if (width < MIN_SIDE_PX || height < MIN_SIDE_PX) return null
  return { x: left, y: top, width, height }
}
