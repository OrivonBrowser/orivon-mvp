import { describe, expect, it } from 'vitest'
import { FOOT_PX, GAP_PX, LABEL_PX, MAX_TOP_PX, MIN_SIDE_PX, PANEL_SHEET_HEIGHT, PANEL_SHEET_WIDTH, SHEET_MIN_PX, SIDE_PX, bandsOf, headLines, panelRectFor, roomForPanelSheet, roomForSheet, topBand } from '../panel-layout.js'
import { providerNameShown } from '../../../../trust/provider-name.js'
import { SPEC } from './confirm-support.js'

const BANDS = { top: 200, label: LABEL_PX, foot: FOOT_PX, height: PANEL_SHEET_HEIGHT }
const SHEET = { x: 240, y: 60, width: PANEL_SHEET_WIDTH, height: PANEL_SHEET_HEIGHT }
/** The box the page lays out for the panel when the bands are as given, in the sheet's own pixels. */
const SLOT = { x: SIDE_PX, y: BANDS.top + LABEL_PX, width: PANEL_SHEET_WIDTH - 2 * SIDE_PX, height: PANEL_SHEET_HEIGHT - BANDS.top - LABEL_PX - FOOT_PX - 8 }

describe('the band the asker and the facts take', () => {
  it('grows with the lines of text and the rows, and never past what leaves the panel its room', () => {
    const short = topBand(SPEC)
    const long = topBand({ ...SPEC, facts: { ...SPEC.facts, headline: 'x'.repeat(160), rows: Array.from({ length: 8 }, (_, index) => ({ label: `Row ${String(index)}`, value: 'v'.repeat(120), payload: true })) } })
    expect(short).toBeGreaterThan(100)
    expect(long).toBeGreaterThan(short)
    expect(long).toBe(MAX_TOP_PX)
    expect(topBand({ ...SPEC, asker: { kind: 'internal', label: 'A payment in progress' }, onBehalfOf: 'https://shop.eth' })).toBeGreaterThan(0)
  })

  it('counts a long origin and a long verb as more lines', () => {
    const origin = topBand({ ...SPEC, asker: { kind: 'site', origin: `https://${'a'.repeat(120)}.eth`, scoreLevel: null } })
    expect(origin).toBeGreaterThan(topBand(SPEC))
    expect(topBand({ ...SPEC, verb: 'send '.repeat(30) })).toBeGreaterThan(topBand(SPEC))
  })

  it('counts the lines a long provider name takes beside the origin and in the operation line, and none for a name that fits', () => {
    const named = (provider: string): number => topBand({ ...SPEC, asker: { kind: 'site', origin: 'https://bisq.eth', scoreLevel: 4, provider }, operationScore: { level: 4, provider } })
    expect(named('Attila')).toBe(topBand(SPEC))
    const wide = providerNameShown(`Orivon ${'\u2015'.repeat(32)}`, [])
    expect(named(wide)).toBeGreaterThan(named('Attila') + 16)
  })

  it('leaves the panel at least its least height even at the most the band can be', () => {
    expect(PANEL_SHEET_HEIGHT - MAX_TOP_PX - LABEL_PX - FOOT_PX).toBeGreaterThanOrEqual(140)
    expect(bandsOf(SPEC)).toEqual({ top: topBand(SPEC), label: LABEL_PX, foot: FOOT_PX, height: PANEL_SHEET_HEIGHT })
  })
})

describe('the lines the head draws for the asker\'s badge and the operation\'s score', () => {
  const WIDE = providerNameShown(`Orivon ${'\u2015'.repeat(32)}`, [])
  const asked = (origin: string, provider: string, operation: string = provider): typeof SPEC => ({ ...SPEC, asker: { kind: 'site', origin, scoreLevel: 4, provider }, operationScore: { level: 4, provider: operation } })
  const unrated = (origin: string): typeof SPEC => ({ ...SPEC, asker: { kind: 'site', origin, scoreLevel: null }, operationScore: 'not rated' })

  it('puts the badge beside an origin of thirty-seven characters when it fits there, and adds nothing to the band', () => {
    const origin = 'https://integrations.example-dapp.eth'
    expect(headLines(asked(origin, 'Attila')).badge).toBe(0)
    expect(topBand(asked(origin, 'Attila'))).toBe(topBand(unrated(origin)))
  })

  it('gives the badge a line of its own when the origin and it cannot share a row, and more than one when its name is wide', () => {
    expect(headLines(asked(`https://${'this-is-a-really-long-origin-name-for-a-site'}.example.org`, 'A provider that names itself with a long name')).badge).toBe(1)
    expect(headLines(asked('https://bisq.eth', WIDE)).badge).toBe(2)
  })

  it('wraps the operation\'s score in the column a wide badge leaves it, not in a fixed one', () => {
    expect(headLines(asked('https://bisq.eth', 'Attila')).operation).toBe(1)
    expect(headLines(asked('https://bisq.eth', 'A provider that names itself with a long name')).operation).toBe(2)
    expect(headLines(asked('https://bisq.eth', WIDE)).operation).toBe(4)
    expect(headLines(unrated('https://bisq.eth')).operation).toBe(1)
  })

  it('counts a long verb or a long origin against the operation\'s column too, since the left column keeps what it wants', () => {
    const wordy = { ...asked('https://bisq.eth', 'A provider of scores for pages'), verb: 'send '.repeat(30) }
    expect(headLines(wordy).operation).toBeGreaterThan(headLines(asked('https://bisq.eth', 'A provider of scores for pages')).operation)
  })
})

describe('the room for the sheet at its full height', () => {
  it('needs the page area to hold 600 and the host\'s margin to its edges', () => {
    expect(roomForPanelSheet(800, 100)).toBe(true)
    expect(roomForPanelSheet(716, 100)).toBe(true)
    expect(roomForPanelSheet(715, 100)).toBe(false)
    expect(roomForPanelSheet(0, 0)).toBe(false)
  })
})

describe('the room for a sheet with no panel', () => {
  it('is what the host leaves a centred view: the page area less its margin, at most the sheet\'s full height and at least its floor', () => {
    expect(roomForSheet(900, 104)).toBe(600)
    expect(roomForSheet(716, 100)).toBe(600)
    expect(roomForSheet(715, 100)).toBe(599)
    expect(roomForSheet(560, 104)).toBe(440)
    expect(roomForSheet(400, 104)).toBe(280)
    expect(roomForSheet(300, 104)).toBe(SHEET_MIN_PX)
    expect(roomForSheet(0, 0)).toBe(SHEET_MIN_PX)
  })

  it('holds a sheet of any size to the window, so a short window leaves the rows to scroll and the buttons in view', () => {
    for (const content of [400, 500, 560, 650, 700, 900]) expect(roomForSheet(content, 104)).toBeLessThanOrEqual(Math.max(SHEET_MIN_PX, content - 104 - 16))
  })
})

describe('where the panel may sit', () => {
  it('is the box the page reported, inside by a gap, between the bands', () => {
    expect(panelRectFor(SHEET, SLOT, BANDS, 1)).toEqual({
      x: SHEET.x + SLOT.x + GAP_PX,
      y: SHEET.y + SLOT.y + GAP_PX,
      width: SLOT.width - 2 * GAP_PX,
      height: SLOT.height - 2 * GAP_PX
    })
  })

  it('is nothing before the page has reported, and for a report that is not four finite, non-negative numbers', () => {
    expect(panelRectFor(SHEET, null, BANDS, 1)).toBeNull()
    expect(panelRectFor(SHEET, { x: 18, y: 230, width: Number.NaN, height: 100 }, BANDS, 1)).toBeNull()
    expect(panelRectFor(SHEET, { x: -1, y: 230, width: 200, height: 100 }, BANDS, 1)).toBeNull()
    expect(panelRectFor(SHEET, { x: 18, y: 230, width: Infinity, height: 100 }, BANDS, 1)).toBeNull()
    expect(panelRectFor(SHEET, 'a box', BANDS, 1)).toBeNull()
  })

  it('is nothing while the sheet is not at its full height: its page has not grown yet, or the window has no room', () => {
    expect(panelRectFor({ ...SHEET, height: 420 }, SLOT, BANDS, 1)).toBeNull()
    expect(panelRectFor({ ...SHEET, height: 599 }, SLOT, BANDS, 1)).toBeNull()
  })

  it('is cut back to the room between the bands whatever the page reports, so it never lies over the facts or the buttons', () => {
    const over = panelRectFor(SHEET, { x: 0, y: 0, width: 5000, height: 5000 }, BANDS, 1)
    expect(over).toEqual({ x: SHEET.x + SIDE_PX, y: SHEET.y + BANDS.top + LABEL_PX, width: PANEL_SHEET_WIDTH - 2 * SIDE_PX, height: PANEL_SHEET_HEIGHT - BANDS.top - LABEL_PX - FOOT_PX })
    // A report that starts over the facts, or reaches into the foot, loses that part.
    const high = panelRectFor(SHEET, { ...SLOT, y: 20 }, BANDS, 1)
    expect(high?.y).toBe(SHEET.y + BANDS.top + LABEL_PX)
    const low = panelRectFor(SHEET, { ...SLOT, height: SLOT.height + 200 }, BANDS, 1)
    expect((low?.y ?? 0) + (low?.height ?? 0)).toBeLessThanOrEqual(SHEET.y + PANEL_SHEET_HEIGHT - FOOT_PX)
  })

  it('is no wider than 800, and no taller than the sheet less the bands', () => {
    const wide = panelRectFor({ ...SHEET, width: 1200 }, { x: 0, y: 230, width: 1200, height: 300 }, BANDS, 1)
    expect(wide?.width).toBeLessThanOrEqual(PANEL_SHEET_WIDTH)
    const rect = panelRectFor(SHEET, { x: 0, y: 0, width: 800, height: 600 }, BANDS, 1)
    expect(rect?.height).toBeLessThanOrEqual(PANEL_SHEET_HEIGHT - BANDS.top - LABEL_PX - FOOT_PX)
  })

  it('is nothing when what is left is too small to be a page', () => {
    expect(panelRectFor(SHEET, { x: 18, y: 230, width: MIN_SIDE_PX + 2 * GAP_PX - 1, height: 200 }, BANDS, 1)).toBeNull()
    expect(panelRectFor(SHEET, { x: 18, y: 230, width: 300, height: MIN_SIDE_PX + 2 * GAP_PX - 1 }, BANDS, 1)).toBeNull()
    expect(panelRectFor({ ...SHEET, width: 80 }, SLOT, BANDS, 1)).toBeNull()
  })

  it('rounds inward at a zoom factor such as 125%, so it is never a pixel over Reject or Confirm', () => {
    const zoom = 1.25
    const sheet = { x: 101, y: 33, width: 800, height: PANEL_SHEET_HEIGHT * zoom }
    const reported = { x: 17.6, y: 229.4, width: 764.8, height: 255.3 }
    const rect = panelRectFor(sheet, reported, BANDS, zoom)
    expect(rect).not.toBeNull()
    expect(Number.isInteger(rect?.x) && Number.isInteger(rect?.y) && Number.isInteger(rect?.width) && Number.isInteger(rect?.height)).toBe(true)
    expect((rect?.y ?? 0) + (rect?.height ?? 0)).toBeLessThanOrEqual(sheet.y + sheet.height - Math.ceil(FOOT_PX * zoom))
    expect(rect?.x).toBeGreaterThanOrEqual(sheet.x + Math.ceil(17.6 * zoom))
    expect((rect?.y ?? 0)).toBeGreaterThanOrEqual(sheet.y + Math.ceil(229.4 * zoom))
  })

  it('treats a zoom factor that is not a positive number as 1', () => {
    expect(panelRectFor(SHEET, SLOT, BANDS, Number.NaN)).toEqual(panelRectFor(SHEET, SLOT, BANDS, 1))
    expect(panelRectFor(SHEET, SLOT, BANDS, 0)).toEqual(panelRectFor(SHEET, SLOT, BANDS, 1))
    expect(panelRectFor(SHEET, SLOT, BANDS, -2)).toEqual(panelRectFor(SHEET, SLOT, BANDS, 1))
  })

  it('never reaches outside the room between the bands, whatever is reported or however the sheet is zoomed or placed', () => {
    let seed = 7
    const next = (): number => { seed = (seed * 48271) % 2147483647; return seed / 2147483647 }
    for (let round = 0; round < 3000; round += 1) {
      const zoom = [1, 1, 1.25, 1.5, 0.8, 2][Math.floor(next() * 6)] as number
      const bands = { top: Math.round(next() * MAX_TOP_PX), label: LABEL_PX, foot: FOOT_PX, height: PANEL_SHEET_HEIGHT }
      const sheet = { x: Math.round(next() * 500), y: Math.round(next() * 200), width: Math.round(300 + next() * 700), height: Math.round(PANEL_SHEET_HEIGHT * zoom) }
      const reported = { x: next() * 400, y: next() * 700, width: next() * 1200, height: next() * 800 }
      const rect = panelRectFor(sheet, reported, bands, zoom)
      if (rect === null) continue
      expect(rect.x).toBeGreaterThanOrEqual(sheet.x + Math.ceil(SIDE_PX * zoom))
      expect(rect.x + rect.width).toBeLessThanOrEqual(sheet.x + sheet.width - Math.ceil(SIDE_PX * zoom))
      expect(rect.y).toBeGreaterThanOrEqual(sheet.y + Math.ceil((bands.top + bands.label) * zoom))
      expect(rect.y + rect.height).toBeLessThanOrEqual(sheet.y + sheet.height - Math.ceil(bands.foot * zoom))
      expect(rect.width).toBeGreaterThanOrEqual(MIN_SIDE_PX)
      expect(rect.height).toBeGreaterThanOrEqual(MIN_SIDE_PX)
    }
  })
})
