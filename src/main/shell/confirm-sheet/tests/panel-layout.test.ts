import { describe, expect, it } from 'vitest'
import { BODY_CHROME_PX, FOOT_PX, GAP_PX, LABEL_PX, MAX_TOP_PX, MIN_BODY_PX, MIN_SIDE_PX, PANEL_SHEET_HEIGHT, PANEL_SHEET_MAX_HEIGHT, PANEL_SHEET_WIDTH, SHEET_MIN_PX, SIDE_PX, bandsOf, bodyFor, headLines, panelRectFor, panelSheetHeight, roomForPanelSheet, roomForSheet, topBand } from '../panel-layout.js'
import { providerNameShown } from '../../../../trust/provider-name.js'
import { SPEC } from './confirm-support.js'

const BANDS = { top: 200, label: LABEL_PX, foot: FOOT_PX, height: PANEL_SHEET_HEIGHT }
const SHEET = { x: 240, y: 60, width: PANEL_SHEET_WIDTH, height: PANEL_SHEET_HEIGHT }
/** The box the page lays out for the panel when the bands are as given, in the sheet's own pixels. */
const SLOT = { x: SIDE_PX, y: BANDS.top + LABEL_PX, width: PANEL_SHEET_WIDTH - 2 * SIDE_PX, height: PANEL_SHEET_HEIGHT - BANDS.top - LABEL_PX - FOOT_PX }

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

  it('counts the line that says who read the request, and two lines for one longer than the strip', () => {
    // Rows enough that the facts are above the floor the strip is held to.
    const rich = { ...SPEC, facts: { ...SPEC.facts, rows: Array.from({ length: 6 }, (_, index) => ({ label: `Row ${String(index)}`, value: 'v' })) } }
    const read = (name: string): number => topBand({ ...rich, readBy: { name, level: null, quoted: true } })
    expect(read('Orivon Ethereum')).toBe(topBand(rich) + 10 + 16)
    expect(read('x'.repeat(130))).toBe(topBand(rich) + 10 + 2 * 16)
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

  it('grows with the room a taller window leaves, up to what its words need, and keeps the panel its floor', () => {
    const long = { ...SPEC, facts: { ...SPEC.facts, headline: 'x'.repeat(160), rows: Array.from({ length: 8 }, (_, index) => ({ label: `Row ${String(index)}`, value: 'v'.repeat(120), payload: true })) } }
    const fewer = bandsOf(long)
    const more = bandsOf(long, PANEL_SHEET_MAX_HEIGHT)
    expect(more.top).toBeGreaterThan(fewer.top)
    expect(more.height).toBe(PANEL_SHEET_MAX_HEIGHT)
    expect(more.height - more.top - more.label - more.foot).toBeGreaterThanOrEqual(MIN_BODY_PX)
    // Words that fit are as tall as they are at every room, and what the window gains goes to the panel.
    const least = bandsOf(SPEC)
    const most = bandsOf(SPEC, PANEL_SHEET_MAX_HEIGHT)
    expect(most).toEqual({ ...least, height: PANEL_SHEET_MAX_HEIGHT })
  })
})

describe('the height of the panel and of the sheet that carries it', () => {
  const ROOM = 708
  const bodyOf = (bands: { top: number, label: number, foot: number, height: number }): number => bands.height - bands.top - bands.label - bands.foot
  const LONG = { ...SPEC, facts: { ...SPEC.facts, headline: 'x'.repeat(160), rows: Array.from({ length: 8 }, (_, index) => ({ label: `Row ${String(index)}`, value: 'v'.repeat(120), payload: true })) } }

  it('is all the room for a panel that has not said how tall it is', () => {
    const bands = bandsOf(SPEC, ROOM)
    expect(bands.height).toBe(ROOM)
    expect(bands).toEqual({ top: topBand(SPEC, ROOM), label: LABEL_PX, foot: FOOT_PX, height: ROOM })
  })

  it('is the height of a sentence for a panel that draws one, so the sheet is as tall as the rows, the sentence and the buttons and no taller', () => {
    const none = bandsOf(SPEC, ROOM)
    const sentence = bandsOf(SPEC, ROOM, 90)
    expect(bodyOf(sentence)).toBe(bodyFor(90))
    expect(bodyOf(sentence)).toBe(90 + BODY_CHROME_PX)
    expect(sentence.height).toBe(sentence.top + LABEL_PX + 90 + BODY_CHROME_PX + FOOT_PX)
    expect(sentence.height).toBeLessThan(none.height)
    expect(sentence.top).toBe(none.top)
  })

  it('is no less than a page can be, and no more than the sheet\'s most', () => {
    expect(bodyFor(0)).toBe(MIN_SIDE_PX + BODY_CHROME_PX)
    expect(bodyFor(Number.NaN)).toBe(MIN_SIDE_PX + BODY_CHROME_PX)
    expect(bodyFor(20_000)).toBe(PANEL_SHEET_MAX_HEIGHT + BODY_CHROME_PX)
    expect(bodyOf(bandsOf(SPEC, ROOM, 0))).toBe(MIN_SIDE_PX + BODY_CHROME_PX)
  })

  it('takes what it wants of what the rows leave and no more: a panel that wants more than is left fills the room', () => {
    const none = bandsOf(LONG, ROOM)
    for (const wanted of [MIN_BODY_PX, 400, 5000, 20_000]) expect(bandsOf(LONG, ROOM, wanted)).toEqual(none)
    expect(none.height).toBe(ROOM)
  })

  it('never takes a row of the request\'s room, whatever it wants, and never makes the sheet taller than the room', () => {
    for (const spec of [SPEC, LONG]) {
      const none = bandsOf(spec, ROOM)
      for (const wanted of [0, 1, 64, 90, 139, 140, 200, 500, 820, 5000, 20_000, Number.NaN, Infinity]) {
        const bands = bandsOf(spec, ROOM, wanted)
        expect(bands.top, `top at ${String(wanted)}`).toBeGreaterThanOrEqual(none.top)
        expect(bands.top, `top at ${String(wanted)}`).toBeLessThanOrEqual(topBand(spec, ROOM, 0))
        expect(bands.height, `height at ${String(wanted)}`).toBeLessThanOrEqual(ROOM)
        expect(bodyOf(bands), `body at ${String(wanted)}`).toBeGreaterThanOrEqual(Math.min(bodyFor(wanted), MIN_BODY_PX))
      }
    }
  })

  it('gives a panel that wants little less room than the floor, so the rows keep all they need', () => {
    const little = bandsOf(LONG, ROOM, 64)
    expect(little.top).toBeGreaterThan(bandsOf(LONG, ROOM).top)
    expect(bodyOf(little)).toBe(bodyFor(64))
    expect(little.height).toBeLessThanOrEqual(ROOM)
  })

  it('leaves a setup\'s panel all the room, whatever it wants: its page is the person\'s to scroll', () => {
    const setup = { ...SPEC, setup: true as const }
    expect(bandsOf(setup, ROOM, 90)).toEqual(bandsOf(setup, ROOM))
    expect(bandsOf(setup, ROOM).height).toBe(ROOM)
  })
})

describe('the band is counted from what the page draws, line by line', () => {
  const facts = (over: Partial<typeof SPEC.facts>): typeof SPEC => ({ ...SPEC, facts: { ...SPEC.facts, ...over } })
  const message = facts({ headline: 'Sign a message', rows: [{ label: 'Message', value: '"hello from the site"', payload: true }] })
  const HEAD = 26 + 21 + 2 + 19
  const FLOOR = 120
  const GAP_BELOW = 8

  it('is the head, the facts at their floor and the gap under them for a one-line message, which the page draws in exactly that', () => {
    // The facts hold 110 pixels of lines and boxes, and the band keeps them 120 tall.
    expect(topBand(message)).toBe(HEAD + FLOOR + GAP_BELOW)
    expect(topBand(facts({ rows: [] }))).toBe(HEAD + FLOOR + GAP_BELOW)
  })

  it('counts the facts above their floor as their lines, gaps and boxes: a chip, two lines of the shell\'s and a payload\'s box', () => {
    const transaction = facts({ chips: [{ kind: 'caution', text: 'New address' }], rows: [{ label: 'Network', value: 'Ethereum' }, { label: 'Fee', value: '0.0004 ETH' }, { label: 'Memo', value: 'coffee', payload: true }] })
    const natural = 24 + 22 + (10 + 22) + (10 + 2 * 18 + 4) + (10 + 39 + 15)
    expect(natural).toBeGreaterThan(FLOOR)
    expect(topBand(transaction)).toBe(HEAD + natural + GAP_BELOW)
  })

  it('draws the lines of what came out of the request shorter than the shell\'s own, in their own box', () => {
    const rows = (payload: boolean): typeof SPEC.facts.rows => Array.from({ length: 4 }, (_, index) => ({ label: `field ${String(index)}`, value: 'v', ...(payload ? { payload: true } : {}) }))
    expect(topBand(facts({ rows: rows(true) }))).toBe(HEAD + 24 + 22 + 10 + 39 + 4 * 15 + 3 * 4 + GAP_BELOW)
    expect(topBand(facts({ rows: rows(false) }))).toBe(HEAD + 24 + 22 + 10 + 4 * 18 + 3 * 4 + GAP_BELOW)
  })

  it('counts a line of the request\'s box by the width the box draws it in, beside the widest of its labels', () => {
    const top = (rows: typeof SPEC.facts.rows): number => topBand(facts({ rows }), 2000)
    const boxed = (label: string, value: string) => ({ label, value, payload: true as const })
    const typed = [
      boxed('Warning', 'The browser cannot say what this does: read the fields shown before you sign'),
      boxed('Contract', `0x${'c'.repeat(40)}`),
      boxed('Mail.from.wallet', `0x${'a'.repeat(40)}`),
      boxed('Mail.to.wallet', `0x${'b'.repeat(40)}`)
    ]
    // Four rows, each on one line of the box.
    expect(top(typed)).toBe(HEAD + 24 + 22 + 10 + 39 + 4 * 15 + 3 * 4 + GAP_BELOW)
    // A value past the width wraps, and words wrap whole.
    const five = Array.from({ length: 5 }, (_, index) => boxed(`field ${String(index)}`, 'v'))
    const base = top(five)
    expect(top([...five.slice(1), boxed('field 0', 'x'.repeat(200))])).toBe(base + 2 * 15)
    expect(top([...five.slice(1), boxed('field 0', `${'y'.repeat(60)} ${'z'.repeat(60)}`)])).toBe(base + 15)
    // A character that draws wide takes two places.
    expect(top([...five.slice(1), boxed('field 0', '\u6f22'.repeat(60))])).toBe(base + 15)
    // A long label narrows the column of every value.
    expect(top([...five.slice(0, 4), boxed('l'.repeat(60), 'v'.repeat(60))])).toBe(base + 15)
    // A line a Crypto quotes as a flag takes the whole box.
    expect(topBand(facts({ rows: five, chips: [{ kind: 'caution', text: 'q'.repeat(80), quoted: true }] }), 2000)).toBe(base + 4 + 15)
  })

  it('counts a second row of chips with the gap between the rows, three chips to a row', () => {
    const chips = (count: number): typeof SPEC.facts.chips => Array.from({ length: count }, (_, index) => ({ kind: 'caution' as const, text: `Chip ${String(index)}` }))
    const rows = Array.from({ length: 4 }, (_, index) => ({ label: `field ${String(index)}`, value: 'v' }))
    const one = topBand(facts({ chips: chips(1), rows }))
    expect(topBand(facts({ chips: chips(3), rows }))).toBe(one)
    expect(topBand(facts({ chips: chips(4), rows }))).toBe(one + 22 + 6)
  })

  it('counts the lines under the asker with the gap between them: the step a signature is, and whom the asker works for', () => {
    expect(topBand({ ...message, step: 'Step 1 of 2: sign the swap' })).toBe(topBand(message) + 2 + 18)
    expect(topBand({ ...SPEC, onBehalfOf: 'https://shop.eth', step: 'Step 1 of 2: sign the swap', facts: { headline: 'h', rows: [{ label: 'a', value: 'b' }, { label: 'c', value: 'd' }, { label: 'e', value: 'f' }, { label: 'g', value: 'h' }, { label: 'i', value: 'j' }], chips: [] } })).toBe(26 + 21 + 2 + 19 + 2 + 18 + 2 + 18 + 24 + 22 + 10 + 5 * 18 + 4 * 4 + 8)
  })

  it('draws a badge that cannot sit beside the origin on a row of its own, under the gap between the rows of the asker', () => {
    const wide = { ...SPEC, asker: { kind: 'site' as const, origin: 'https://bisq.eth', scoreLevel: 4 as const, provider: 'A provider that names itself with a long name' } }
    expect(headLines(wide).badge).toBe(1)
    expect(topBand(wide)).toBe(topBand(SPEC) + 4 + 17)
  })
})

describe('the band of a series sheet that carries a panel', () => {
  const step = (over: Record<string, unknown> = {}) => ({
    number: 1,
    facts: { headline: 'Send 0.1 ETH to 0x33..33', rows: [{ label: 'To', value: '0x3333333333333333333333333333333333333333' }, { label: 'Amount', value: '0.1 ETH' }], chips: [] },
    risk: 'low' as const,
    score: 'not rated' as const,
    checks: [],
    gas: '21,000',
    ...over
  })
  const series = (steps: readonly ReturnType<typeof step>[], over: Record<string, unknown> = {}): typeof SPEC => ({ ...SPEC, body: { kind: 'series', steps, panel: { origin: 'https://keys.eth', path: '/panel.html' }, ...over } as never })
  const long = (): ReturnType<typeof step> => step({ facts: { headline: 'Call register(label, owner) on 0x22..22', rows: Array.from({ length: 6 }, (_, index) => ({ label: `field ${String(index)}`, value: 'v'.repeat(90), payload: true })), chips: [{ kind: 'caution', text: 'New contract' }] }, checks: ['Sent only if balanceOf on 0xAbCd...1234 still answers your address'], label: 'Reserve the name' })

  // The asker and the least facts the band holds take 196 pixels of the 346 it may be, so only a step with no rows fits under its cap with the line that closes the steps.
  const small = (number = 1): ReturnType<typeof step> => step({ number, facts: { headline: 'Call publish() on 0x4a1f...a9e1', rows: [], chips: [] } })

  it('holds the steps with the asker and the facts, so it is taller than the same facts alone and never past what leaves the panel its room', () => {
    const alone = topBand(SPEC)
    const one = topBand(series([small()]))
    const two = topBand(series([small(), small(2)]))
    expect(one).toBeGreaterThan(alone)
    expect(one).toBeLessThan(MAX_TOP_PX)
    expect(two).toBeGreaterThan(one)
    expect(topBand(series([step(), step({ number: 2 }), step({ number: 3 })]))).toBe(MAX_TOP_PX)
    expect(topBand(series(Array.from({ length: 8 }, long)))).toBe(MAX_TOP_PX)
  })

  it('counts a longer step as more of the band, and the site\'s own words as more again', () => {
    const plain = topBand(series([small()]))
    expect(topBand(series([step()]))).toBeGreaterThan(plain)
    expect(topBand(series([small()], { title: 'List my offer on the exchange' }))).toBeGreaterThan(plain)
  })

  it('leaves the panel at least its least height at the least height of the sheet, whatever the steps', () => {
    for (const spec of [series([step()]), series(Array.from({ length: 8 }, long))]) {
      const bands = bandsOf(spec)
      expect(bands).toEqual({ top: topBand(spec), label: LABEL_PX, foot: FOOT_PX, height: PANEL_SHEET_HEIGHT })
      expect(bands.height - bands.top - bands.label - bands.foot).toBeGreaterThanOrEqual(MIN_BODY_PX)
    }
  })

  it('gives the panel at every height of the sheet at least its floor, and the steps the room a taller window leaves before it', () => {
    const spec = series([step(), step({ number: 2 }), step({ number: 3 })])
    const room = (bands: { top: number, label: number, foot: number, height: number }): number => bands.height - bands.top - bands.label - bands.foot
    for (const height of [PANEL_SHEET_HEIGHT, 700, PANEL_SHEET_MAX_HEIGHT]) expect(room(bandsOf(spec, height))).toBeGreaterThanOrEqual(MIN_BODY_PX)
    expect(bandsOf(spec, PANEL_SHEET_MAX_HEIGHT).top).toBeGreaterThan(bandsOf(spec).top)
  })

  it('is the same for a series that names no panel, which is drawn with no band at all', () => {
    const { panel: _named, ...plain } = series([step()]).body as unknown as { panel: unknown }
    expect(topBand({ ...SPEC, body: plain as never })).toBe(topBand(series([step()])))
  })

  it('puts the panel between the band and the foot, whatever the page reports', () => {
    const spec = series([step(), step({ number: 2 })])
    const bands = bandsOf(spec)
    const rect = panelRectFor(SHEET, { x: 0, y: 0, width: 5000, height: 5000 }, bands, 1)
    expect(rect).toEqual({ x: SHEET.x + SIDE_PX, y: SHEET.y + bands.top + LABEL_PX, width: PANEL_SHEET_WIDTH - 2 * SIDE_PX, height: PANEL_SHEET_HEIGHT - bands.top - LABEL_PX - FOOT_PX - GAP_PX })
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

describe('the room for the sheet at its least height', () => {
  it('needs the page area to hold 600 and the host\'s margin to its edges', () => {
    expect(roomForPanelSheet(800, 100)).toBe(true)
    expect(roomForPanelSheet(716, 100)).toBe(true)
    expect(roomForPanelSheet(715, 100)).toBe(false)
    expect(roomForPanelSheet(0, 0)).toBe(false)
  })
})

describe('the height of the sheet that carries a panel', () => {
  it('is 820 in a window with the room for it and more, so a code of 260 pixels fits with the facts above it', () => {
    expect(panelSheetHeight(936, 100)).toBe(PANEL_SHEET_MAX_HEIGHT)
    expect(panelSheetHeight(1400, 104)).toBe(820)
    expect(panelSheetHeight(4000, 0)).toBe(820)
  })

  it('is the room the host leaves a centred view in a window between the least and the most: the page area less its margin', () => {
    expect(panelSheetHeight(935, 100)).toBe(819)
    expect(panelSheetHeight(816, 100)).toBe(700)
    expect(panelSheetHeight(780, 76)).toBe(688)
    expect(panelSheetHeight(716, 100)).toBe(PANEL_SHEET_HEIGHT)
  })

  it('is nothing under the least, where the old rule keeps the shell\'s own body in the sheet', () => {
    expect(panelSheetHeight(715, 100)).toBeNull()
    expect(panelSheetHeight(560, 104)).toBeNull()
    expect(panelSheetHeight(0, 0)).toBeNull()
    expect(panelSheetHeight(Number.NaN, 0)).toBeNull()
    for (const content of [0, 300, 715, 716, 900, 1500]) expect(panelSheetHeight(content, 100) !== null).toBe(roomForPanelSheet(content, 100))
  })

  it('comes from the window alone and never past what the host leaves the view, so the page\'s size report cannot chase it', () => {
    for (const content of [716, 750, 800, 900, 936, 1200]) {
      const height = panelSheetHeight(content, 100) as number
      expect(height).toBeLessThanOrEqual(content - 100 - 16)
      expect(height).toBeGreaterThanOrEqual(PANEL_SHEET_HEIGHT)
      expect(height).toBeLessThanOrEqual(PANEL_SHEET_MAX_HEIGHT)
    }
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

  it('is nothing while the sheet is not the height main computed for it: its page has not grown yet, or the window has no room', () => {
    expect(panelRectFor({ ...SHEET, height: 420 }, SLOT, BANDS, 1)).toBeNull()
    expect(panelRectFor({ ...SHEET, height: 599 }, SLOT, BANDS, 1)).toBeNull()
    expect(panelRectFor({ ...SHEET, height: PANEL_SHEET_MAX_HEIGHT }, SLOT, BANDS, 1)).toBeNull()
    expect(panelRectFor({ ...SHEET, height: 700 }, SLOT, { ...BANDS, height: PANEL_SHEET_MAX_HEIGHT }, 1)).toBeNull()
  })

  it('is 220 pixels taller in a sheet of 820 than in one of 600, for the same facts, and ends over the foot in both', () => {
    const tall = { ...SHEET, height: PANEL_SHEET_MAX_HEIGHT }
    const bands = { ...BANDS, height: PANEL_SHEET_MAX_HEIGHT }
    const slot = { ...SLOT, height: SLOT.height + (PANEL_SHEET_MAX_HEIGHT - PANEL_SHEET_HEIGHT) }
    const least = panelRectFor(SHEET, SLOT, BANDS, 1)
    const most = panelRectFor(tall, slot, bands, 1)
    expect(most?.y).toBe(least?.y)
    expect((most?.height ?? 0) - (least?.height ?? 0)).toBe(PANEL_SHEET_MAX_HEIGHT - PANEL_SHEET_HEIGHT)
    expect((most?.y ?? 0) + (most?.height ?? 0)).toBeLessThanOrEqual(tall.y + tall.height - FOOT_PX)
    // A report that reaches into the foot of the taller sheet is cut a gap over the foot, as in the shorter one: the page's last report may be of a taller sheet, until it reports again.
    const low = panelRectFor(tall, { ...slot, height: slot.height + 300 }, bands, 1)
    expect((low?.y ?? 0) + (low?.height ?? 0)).toBe(tall.y + tall.height - FOOT_PX - GAP_PX)
  })

  it('is cut back to the room between the bands whatever the page reports, so it never lies over the facts or the buttons', () => {
    const over = panelRectFor(SHEET, { x: 0, y: 0, width: 5000, height: 5000 }, BANDS, 1)
    expect(over).toEqual({ x: SHEET.x + SIDE_PX, y: SHEET.y + BANDS.top + LABEL_PX, width: PANEL_SHEET_WIDTH - 2 * SIDE_PX, height: PANEL_SHEET_HEIGHT - BANDS.top - LABEL_PX - FOOT_PX - GAP_PX })
    // A report that starts over the facts, or reaches into the foot, loses that part.
    const high = panelRectFor(SHEET, { ...SLOT, y: 20 }, BANDS, 1)
    expect(high?.y).toBe(SHEET.y + BANDS.top + LABEL_PX)
    const low = panelRectFor(SHEET, { ...SLOT, height: SLOT.height + 200 }, BANDS, 1)
    expect((low?.y ?? 0) + (low?.height ?? 0)).toBeLessThanOrEqual(SHEET.y + PANEL_SHEET_HEIGHT - FOOT_PX - GAP_PX)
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
      const height = Math.round(PANEL_SHEET_HEIGHT + next() * (PANEL_SHEET_MAX_HEIGHT - PANEL_SHEET_HEIGHT))
      const bands = { top: Math.round(next() * MAX_TOP_PX), label: LABEL_PX, foot: FOOT_PX, height }
      const sheet = { x: Math.round(next() * 500), y: Math.round(next() * 200), width: Math.round(300 + next() * 700), height: Math.round(height * zoom) }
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
