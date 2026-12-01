// The band over an Account's panel in the confirmation sheet, in the running shell: main lays it from the spec alone (`topBand`), so the page must draw the asker and the
// facts in exactly the height main gave them. A band under its cap shows no scrollbar although nothing is hidden, and a band whose content is longer than its cap is
// the cap and scrolls. The specs are the ones an Account that signs through a panel is asked: a one-line message, a long one, a transaction, typed data and a series.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-confirm-sheet-panel-band.test.ts
import type { Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { askConfirm, confirmGone, finishConfirm, waitConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { PANEL_ORIGIN, PANEL_PATH, PANEL_SPEC, launchPanelSite, windowViews } from './panel-support.js'
import type { PanelRun } from './panel-support.js'
import { seriesSpec, SERIES_STEPS } from './series-sheet-support.js'
import type { ConfirmSpec } from '../../src/main/shell/confirm-sheet/confirm-spec.js'
import { MAX_TOP_PX } from '../../src/main/shell/confirm-sheet/panel-layout.js'

let run: PanelRun

beforeAll(async () => { run = await launchPanelSite() }, 180_000)

afterAll(async () => {
  await run?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/**
 * What the band was given by main, the height of what it holds and the height of its box, all in the sheet's own pixels, and how much of the facts' rows
 * the strip holds back (the facts shrink and scroll their own rows before the band scrolls, when the band is at its cap).
 */
interface Band { readonly given: number, readonly content: number, readonly drawn: number, readonly rowsHeldBack: number }

/** Puts `spec` to the front tab, waits for the panel to be laid over the sheet, reads the band and answers the sheet. */
async function bandOf (spec: ConfirmSpec): Promise<Band> {
  const n = await askConfirm(run.app, spec)
  const sheet: Page = await waitConfirm(run.app, false)
  expect(await waitFor(async () => (await windowViews(run.app)).panel?.visible === true, 30_000), 'the Account\'s panel was never laid over the sheet').toBe(true)
  const band = await sheet.evaluate(() => {
    const top = document.querySelector<HTMLElement>('.cs-top')
    const root = document.querySelector<HTMLElement>('.cs')
    const rows = document.querySelector<HTMLElement>('.cs-facts-scroll')
    if (top === null || root === null) return null
    return { given: Number.parseFloat(root.style.getPropertyValue('--cs-top')), content: top.scrollHeight, drawn: top.clientHeight, rowsHeldBack: rows === null ? 0 : rows.scrollHeight - rows.clientHeight }
  })
  await finishConfirm(run.app, n)
  expect(await waitFor(async () => await confirmGone(run.app), 20_000), 'the sheet is gone').toBe(true)
  expect(await waitFor(async () => (await windowViews(run.app)).panel === null, 20_000), 'the panel went with the sheet').toBe(true)
  expect(band, 'the sheet draws a band over the panel').not.toBeNull()
  return band as Band
}

/** Nothing is hidden: the band holds what it draws, with no scroll to reach any of it, and it is no taller than that by more than `spare` pixels of the estimate's leaning high. */
const holdsAll = (band: Band, spare = 1): void => {
  const seen = JSON.stringify(band)
  expect(band.drawn, `the band is the height main gave it: ${seen}`).toBe(band.given)
  expect(band.given, `the estimate is under the cap, so the band is no cap: ${seen}`).toBeLessThan(MAX_TOP_PX)
  expect(band.content, `a band under its cap draws what it holds with no scrollbar: ${seen}`).toBeLessThanOrEqual(band.drawn)
  expect(band.rowsHeldBack, `the facts hold back none of their rows: ${seen}`).toBeLessThanOrEqual(0)
  expect(band.drawn - band.content, `the band is not taller than what it holds: ${seen}`).toBeLessThanOrEqual(spare)
}

/** The content is longer than the room: the band is the cap, and what does not fit is reached by scrolling the band or the facts' rows. */
const scrollsAtCap = (band: Band): void => {
  const seen = JSON.stringify(band)
  expect(band.given, seen).toBe(MAX_TOP_PX)
  expect(band.drawn, seen).toBe(MAX_TOP_PX)
  expect(band.content > band.drawn || band.rowsHeldBack > 0, `a band at its cap scrolls to the rest: ${seen}`).toBe(true)
}

const message = (words: string, over: Partial<ConfirmSpec> = {}): ConfirmSpec => ({
  ...PANEL_SPEC,
  verb: 'sign a message',
  facts: { headline: 'Sign a message', rows: [{ label: 'Message', value: words, payload: true }], chips: [] },
  operationScore: 'not rated',
  risk: 'medium',
  ...over
})

const ROWS = (count: number, value: string): ConfirmSpec['facts']['rows'] => Array.from({ length: count }, (_, index) => ({ label: `field ${String(index)}`, value, payload: true }))

// How many lines a value takes in the request's box depends on the monospace face the system draws it in: a line of the rows holds about 86 characters in DejaVu Sans Mono and Menlo
// (7.5 px a character) and about 94 in Consolas (6.9 px), so a sentence of about 90 characters is two lines in the first and one in the second, and nine such rows scroll in the one and fit in the other.
// Three sentences are three lines or more in every face, so the typed data is longer than the room wherever it is drawn.
const SENTENCE = 'a value long enough to take the line it is on and to wrap on to the next one when it has to.'
const WRAPPING_VALUE = `${SENTENCE} ${SENTENCE} ${SENTENCE}`

const caution = (text: string): ConfirmSpec['facts']['chips'][number] => ({ kind: 'caution', text })

it('draws a one-line message in the band main gave it, with no scrollbar beside it', async () => {
  holdsAll(await bandOf(message('"hello from the site"')))
}, QA_TEST_TIMEOUT_MS)

it('draws a one-line message of a site with no score and a short origin in the band main gave it', async () => {
  holdsAll(await bandOf(message('"gm"', { asker: { kind: 'site', origin: 'https://a.eth', scoreLevel: null } })))
}, QA_TEST_TIMEOUT_MS)

it('draws a message of two lines, and one with a line of the browser\'s own beside the message, in the band main gave it', async () => {
  holdsAll(await bandOf(message(`"${'a short sentence, '.repeat(5)}"`)))
  holdsAll(await bandOf(message('"hello from the site"', { facts: { headline: 'Sign a message', rows: [{ label: 'Network', value: 'Ethereum' }, { label: 'Message', value: '"hello from the site"', payload: true }], chips: [] } })))
}, QA_TEST_TIMEOUT_MS * 2)

it('draws a transaction, with its chip, its rows and the memo that came out of the request, in the band main gave it', async () => {
  holdsAll(await bandOf(PANEL_SPEC))
  holdsAll(await bandOf({ ...PANEL_SPEC, facts: { ...PANEL_SPEC.facts, chips: [caution('New address'), caution('Sends to a contract'), caution('Large amount'), caution('First time')] } }))
}, QA_TEST_TIMEOUT_MS * 2)

it('draws every line of the head in the band main gave it: whom the asker works for, the step, a badge that has a row of its own, and a headline of two lines', async () => {
  holdsAll(await bandOf(message('"hello"', { onBehalfOf: 'https://shop.eth' })))
  holdsAll(await bandOf(message('"hello"', { asker: { kind: 'internal', label: 'A payment in progress' } })))
  holdsAll(await bandOf(message('"hello"', { step: 'Step 1 of 2: sign the swap' })))
  holdsAll(await bandOf(message('"hello"', { asker: { kind: 'site', origin: 'https://bisq.eth', scoreLevel: 4, provider: 'A provider that names itself with a long name' } })))
  const headline = 'Sign a message that has a headline long enough to take a second line in the facts strip of the sheet'
  holdsAll(await bandOf(message('"hello"', { facts: { headline, rows: [{ label: 'Message', value: '"hello"', payload: true }], chips: [] } })))
}, QA_TEST_TIMEOUT_MS * 3)

it('draws the facts of the browser\'s own lines and of typed data of a few fields in the band main gave it', async () => {
  holdsAll(await bandOf(message('"x"', { facts: { headline: 'Send 0.50 ETH', rows: [{ label: 'Network', value: 'Ethereum' }, { label: 'Fee', value: '0.0004 ETH' }, { label: 'To', value: '0x12ab...90ef' }, { label: 'Nonce', value: '7' }], chips: [] } })))
  holdsAll(await bandOf(message('"x"', { facts: { headline: 'Sign typed data', rows: ROWS(5, 'a value'), chips: [] } })))
}, QA_TEST_TIMEOUT_MS * 2)

it('draws the note about a page nothing checked and the words of an AI agent in the band main gave it', async () => {
  holdsAll(await bandOf(message('"hello"', { unprotected: true })))
  holdsAll(await bandOf(message('"hello"', { agentWords: 'The agent wants to sign in to the exchange.' })))
  holdsAll(await bandOf(message('"hello"', { agentWords: '' })))
  holdsAll(await bandOf(message('"hello"', { agentWords: 'The agent wants to sign in to the exchange so that it can place the offer you asked it for, and it needs a signature that proves you own this address, which it will keep for the session.' })))
}, QA_TEST_TIMEOUT_MS * 4)

it('draws a provider\'s block of one line, then with its parameters and tags, with its items and with its note, in the band main gave it', async () => {
  const explained = { by: 'Attila', signature: 'deposit(amount)', sentence: [{ text: 'Move ' }, { value: '1,000 USDC' }, { text: ' from your account into the exchange' }], params: [], more: 0, movesValue: false, grantsPower: false }
  const params = [{ name: 'label', value: 'alice' }, { name: 'owner', value: '0x12ab...90ef' }, { name: 'duration', value: '31,536,000' }, { name: 'resolver', value: '0x4976fb03C32e5B8cfe2b6cCB31c09Ba78EBaBa41' }]
  const items = { sentences: [[{ text: 'Call ' }, { value: 'commit(bytes32)' }, { text: ' on the controller' }]], more: 2 }
  const note = 'A longer note from the provider that says the name is registered through the controller and the fee is taken at once.'
  holdsAll(await bandOf(message('"hello"', { explained })))
  // What a block wraps over is counted from its characters, and the count leans high, so the band may be a line or two taller than what it holds, never shorter.
  holdsAll(await bandOf(message('"hello"', { explained: { ...explained, params, movesValue: true, grantsPower: true } })), 40)
  holdsAll(await bandOf(message('"hello"', { explained: { ...explained, items } })), 40)
  holdsAll(await bandOf(message('"hello"', { explained: { ...explained, note } })), 40)
}, QA_TEST_TIMEOUT_MS * 4)

it('makes the band the cap and lets it scroll when a message or typed data is longer than the room', async () => {
  scrollsAtCap(await bandOf(message(`"${'a long message that goes on and on, '.repeat(40)}"`)))
  scrollsAtCap(await bandOf({ ...message('"x"'), facts: { headline: 'Sign typed data', rows: ROWS(9, WRAPPING_VALUE), chips: [] } }))
  const long = { by: 'Attila', signature: 'register(label, owner)', sentence: [{ text: 'Register the name for a year, which moves the fee in ETH from your account to the registrar' }], params: [], more: 0, movesValue: true, grantsPower: false, items: { sentences: [1, 2, 3, 4, 5].map((at) => [{ text: `Call step${String(at)}() on the controller, which takes the fee and keeps the name for the person who asked` }]), more: 4 }, note: 'The note.' }
  scrollsAtCap(await bandOf(message('"hello"', { explained: long })))
}, QA_TEST_TIMEOUT_MS * 3)

it('makes the band of a series with its steps the cap, and lets it scroll to them', async () => {
  const spec = { ...seriesSpec(), body: { kind: 'series' as const, title: 'List my offer on the exchange', steps: SERIES_STEPS, panel: { origin: PANEL_ORIGIN, path: PANEL_PATH } } }
  scrollsAtCap(await bandOf(spec))
}, QA_TEST_TIMEOUT_MS)
