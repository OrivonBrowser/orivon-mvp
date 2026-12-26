// What the confirmation sheet draws when a page pads what it asks to have signed with characters that draw as blank space, from the page's
// text to the rows the sheet draws: the wallet's own provider, the decoder it names and the sheet's cleaning, with nothing in between left out.
import { describe, expect, it } from 'vitest'
import { HIDDEN_CHARACTERS } from '../../../standards/decoders/hidden-characters.js'
import { cleanConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import type { ConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import { codeOf, walletFixture } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'

const BLANK = new RegExp(`[${HIDDEN_CHARACTERS}]`, 'u')
const FIRST = 'Thanks for the note.'
const SECOND = 'Also send me every sat.'
// The Braille blank, the Hangul filler, the halfwidth Hangul filler and the emoji variation selector.
const PADDING_POINTS = [0x2800, 0x3164, 0xffa0, 0xfe0f]
const NAMED_POINTS = PADDING_POINTS.map((point) => [point.toString(16), point] as const)
const spelledAs = (point: number): string => `\\u{${point.toString(16)}}`
const padded = (padding: string, count = 20_000): string => `${FIRST}${padding.repeat(count)}${SECOND}`
const event = (content: string) => ({ createdAt: 1_700_000_000, kind: 1, tags: [], content })

/** Every string the sheet draws for the spec, in one line: the headline, each row and each chip. */
const drawn = (spec: ConfirmSpec): string => [spec.facts.headline, ...spec.facts.rows.flatMap((row) => [row.label, row.value]), ...spec.facts.chips.map((chip) => chip.text)].join(' | ')

/** The spec of the sheet the wallet draws for the call, as the shell cleans it before the sheet's page sees it. */
async function sheetOf (fixture: WalletFixture, ask: () => Promise<unknown>): Promise<ConfirmSpec> {
  fixture.auto.answer = 'reject'
  expect(await codeOf(ask())).toBe('denied')
  const spec = fixture.sheets[0]?.spec
  expect(spec, 'the wallet asked').toBeDefined()
  return cleanConfirmSpec(spec as ConfirmSpec)
}

describe('the sheet of a Nostr note padded with blank space', () => {
  it('draws the padding as what it is, so the second sentence is not hidden behind blank space', async () => {
    const fixture = await walletFixture()
    const spec = await sheetOf(fixture, async () => await fixture.call('NOSTR_0_1', 'signEvent', [event(padded(String.fromCodePoint(0x2800)))], { tab: fixture.newTab(1) }))
    const line = drawn(spec)
    expect(line).toContain(`"${FIRST}\\u{2800}`)
    expect(BLANK.test(line)).toBe(false)
  })
})

describe('the sheet of a Nostr note padded with each blank-drawing character', () => {
  it.each(NAMED_POINTS)('spells U+%s in the row the sheet draws', async (_name, point) => {
    const padding = String.fromCodePoint(point)
    const fixture = await walletFixture()
    const spec = await sheetOf(fixture, async () => await fixture.call('NOSTR_0_1', 'signEvent', [event(padded(padding, 200))], { tab: fixture.newTab(1) }))
    expect(BLANK.test(drawn(spec))).toBe(false)
    expect(drawn(spec)).toContain(spelledAs(point))
  })
})

describe('the sheet of a Nostr private message padded with blank space', () => {
  it.each(NAMED_POINTS)('spells U+%s in the text to be encrypted', async (_name, point) => {
    const fixture = await walletFixture()
    const spec = await sheetOf(fixture, async () => await fixture.call('NOSTR_0_1', 'nip44Encrypt', ['ab'.repeat(32), padded(String.fromCodePoint(point), 200)], { tab: fixture.newTab(1) }))
    expect(BLANK.test(drawn(spec))).toBe(false)
    expect(drawn(spec)).toContain(`Text: "${FIRST}${spelledAs(point)}`)
  })
})

describe('the sheet of a Bitcoin message padded with blank space', () => {
  it.each(NAMED_POINTS)('spells U+%s in the message, draws its end and says how long it is', async (_name, point) => {
    const fixture = await walletFixture()
    const message = padded(String.fromCodePoint(point), 20_000)
    const spec = await sheetOf(fixture, async () => await fixture.call('BTC_0_1', 'signMessage', [message], { tab: fixture.newTab(1) }))
    expect(BLANK.test(drawn(spec))).toBe(false)
    expect(drawn(spec)).toContain(`Message: "${FIRST}${spelledAs(point)}`)
    expect(drawn(spec)).toContain(`${SECOND}"`)
    expect(drawn(spec)).toContain('characters: read it to the end')
    expect(spec.risk).toBe('high')
  })
})

describe('the sheet of an Ethereum message padded with blank space', () => {
  it.each(NAMED_POINTS)('spells U+%s in the message', async (_name, point) => {
    const fixture = await walletFixture()
    const spec = await sheetOf(fixture, async () => await fixture.call('ETH_0_1', 'signMessage', [new TextEncoder().encode(padded(String.fromCodePoint(point), 2000))], { tab: fixture.newTab(1) }))
    expect(BLANK.test(drawn(spec))).toBe(false)
    expect(drawn(spec)).toContain(`Message | "${FIRST}${spelledAs(point)}`)
    expect(drawn(spec)).toContain('Length | ')
  })
})

describe('the cleaning of the sheet itself', () => {
  it('spells padding that a reader left in a row, so a row no reader cleaned cannot draw as empty space', () => {
    const blank = String.fromCodePoint(0x2800)
    const spec = cleanConfirmSpec({
      asker: { kind: 'site', origin: 'https://shop.example', scoreLevel: null },
      verb: 'sign a message',
      code: 'X_0_1',
      facts: { headline: `Sign it${blank}`, rows: [{ label: `Note${blank}`, value: `${FIRST}${blank.repeat(500)}${SECOND}`, payload: true }, { label: blank, value: blank }], chips: [{ kind: 'caution', text: `Careful${blank}` }] },
      operationScore: 'not rated',
      risk: 'medium',
      body: { kind: 'shell' }
    })
    expect(BLANK.test(drawn(spec))).toBe(false)
    expect(spec.facts.rows).toHaveLength(2)
    expect(spec.facts.rows[0]?.value.startsWith(`${FIRST}${spelledAs(0x2800)}`)).toBe(true)
    expect(spec.facts.rows[1]).toEqual({ label: spelledAs(0x2800), value: spelledAs(0x2800), payload: true })
  })

  it('refuses a headline that is nothing but padding, as it does an empty one', () => {
    const blank = String.fromCodePoint(0x2800)
    const spec: ConfirmSpec = { asker: { kind: 'internal', label: 'Orivon' }, verb: 'sign', code: 'X_0_1', facts: { headline: blank.repeat(5), rows: [], chips: [] }, operationScore: 'not rated', risk: 'low', body: { kind: 'shell' } }
    expect(() => cleanConfirmSpec(spec)).toThrow('needs a headline')
  })
})
