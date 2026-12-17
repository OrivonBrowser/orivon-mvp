// What the Account's panel in the confirmation sheet is told, what it may do and what it cannot: it learns the operation and nothing of who
// asks, it is in its host's session and no other, it reaches no network, it can reject and nothing else, a height it asks for restarts
// the guard and the height it asks for is the sheet's, one that never asks is the height of what its page draws, and anything that is not a panel the sheet may draw leaves the shell's own body.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-confirm-sheet-panel-answers.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { askConfirm, confirmResults, finishConfirm, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { delay, popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { PANEL_ORIGIN, PANEL_SPEC, PANEL_URL, hostHeard, launchPanelSite, pageAt, sheetLayout, waitForPageAt, windowViews } from './panel-support.js'
import type { ConfirmSpec } from '../../src/main/shell/confirm-sheet/confirm-spec.js'
import { BODY_CHROME_PX, FOOT_PX, LABEL_PX, MIN_SIDE_PX } from '../../src/main/shell/confirm-sheet/panel-layout.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The site that asks and the provider that scores it and the operation: the words the panel is never told. */
const ASKING_HOST = 'fixture-site.eth'
const SCORING_PROVIDER = 'Fixture provider'
const SPEC: ConfirmSpec = {
  ...PANEL_SPEC,
  asker: { kind: 'site', origin: `https://${ASKING_HOST}`, scoreLevel: 4, provider: SCORING_PROVIDER },
  operationScore: { level: 3, provider: SCORING_PROVIDER }
}

interface PanelFacts {
  readonly context: { readonly code?: string, readonly facts?: unknown, readonly operationId?: string, readonly error?: string } | null
  readonly heard: boolean
  readonly local: string | null
  readonly heights: number[]
  readonly hasBridge: boolean
  readonly bridgeKeys: string[]
}

const panelFacts = async (panel: Page): Promise<PanelFacts> => await panel.evaluate(() => {
  const state = (window as unknown as { __panelState: () => Omit<PanelFacts, 'bridgeKeys'> }).__panelState()
  const bridge = (window as unknown as { orivonPanel?: object }).orivonPanel
  return { ...state, bridgeKeys: bridge === undefined ? [] : Object.keys(bridge).sort() }
})

async function openPanelSheet (app: ElectronApplication, ready = true): Promise<{ sheet: Page, panel: Page, n: number }> {
  const n = await askConfirm(app, SPEC)
  const sheet = await waitConfirm(app, ready)
  expect(await waitFor(async () => (await windowViews(app)).panel?.visible === true, 30_000)).toBe(true)
  const panel = await waitForPageAt(app, PANEL_URL)
  await panel.waitForLoadState('load')
  return { sheet, panel, n }
}

it('tells the panel the operation and nothing of who asks, and gives it five members and no way to confirm', async () => {
  const run = await launchPanelSite()
  try {
    const { panel, n } = await openPanelSheet(run.app)
    expect(await waitFor(async () => (await panelFacts(panel)).context?.code !== undefined)).toBe(true)
    const facts = await panelFacts(panel)
    expect(facts.context).toEqual({ code: SPEC.code, facts: SPEC.facts, operationId: 'op-7' })
    expect(Object.keys(facts.context ?? {}).sort()).toEqual(['code', 'facts', 'operationId'])
    const told = JSON.stringify(facts.context)
    for (const private_ of [ASKING_HOST, SCORING_PROVIDER, 'scoreLevel', 'onBehalfOf']) expect(told).not.toContain(private_)
    expect(facts.bridgeKeys).toEqual(['context', 'onClose', 'reject', 'secrets', 'setHeight'])
    expect(await confirmResults(run.app)).toEqual([])
    await finishConfirm(run.app, n)
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('answers a rejection from the panel with a rejection, closes the sheet and its panel, and a click on the panel\'s fake Confirm answers nothing', async () => {
  const run = await launchPanelSite()
  try {
    const { panel } = await openPanelSheet(run.app)
    await panel.locator('#fake-confirm').click()
    await delay(500)
    expect(await confirmResults(run.app)).toEqual([])
    await panel.locator('#reject').click()
    expect(await waitFor(async () => (await confirmResults(run.app)).length === 1)).toBe(true)
    expect(await confirmResults(run.app)).toEqual(['reject'])
    expect(await waitFor(async () => !(await popoverShown(run.app, 'overlay=confirm-sheet')) && (await windowViews(run.app)).panel === null)).toBe(true)
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('opens the panel in the host\'s own session: it hears the host and reads what the host stored', async () => {
  const run = await launchPanelSite()
  try {
    const { panel, n } = await openPanelSheet(run.app)
    expect(await waitFor(async () => (await panelFacts(panel)).heard)).toBe(true)
    expect((await panelFacts(panel)).local).toBe('yes')
    await finishConfirm(run.app, n)
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('tells the panel the sheet is over before its view goes, so the host hears it close', async () => {
  const run = await launchPanelSite()
  try {
    const { panel, n } = await openPanelSheet(run.app)
    expect(await waitFor(async () => (await panelFacts(panel)).heard)).toBe(true)
    await finishConfirm(run.app, n)
    expect(await waitFor(async () => (await hostHeard(run.app)).includes('closing'), 10_000)).toBe(true)
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('reaches no network from the panel and cannot navigate or open a window', async () => {
  const run = await launchPanelSite()
  try {
    const { panel, n } = await openPanelSheet(run.app)
    const answered: string[] = []
    panel.on('response', (response) => { if (!response.url().startsWith(PANEL_URL.replace('/panel.html', '/'))) answered.push(response.url()) })
    const outcome = await panel.evaluate(async () => await (window as unknown as { __panelProbe: () => Promise<Record<string, string>> }).__panelProbe())
    await delay(1_500)
    // Nothing a hostile page tried (a fetch, a beacon, a socket, a prefetch) was answered by anyone but the Account's own bundle.
    expect(answered).toEqual([])
    expect(outcome['fetchSelf']).toBe('ok')
    expect(outcome['fetchOther']).toMatch(/^failed/)
    expect(outcome['fetchLoopback']).toMatch(/^failed/)
    expect(outcome['websocket']).toMatch(/^failed/)
    expect(outcome['webrtc']).toBe('no candidates')

    const windowsBefore = run.app.windows().length
    const opened = await panel.evaluate(() => window.open('https://example.org/', '_blank') === null).catch(() => true)
    expect(opened).toBe(true)
    await panel.evaluate(() => { location.href = 'https://example.org/away' }).catch(() => {})
    await delay(1_000)
    expect(pageAt(run.app, PANEL_URL)).toBeDefined()
    expect(run.app.windows().some((page) => page.url().startsWith('https://example.org'))).toBe(false)
    expect(run.app.windows().length).toBe(windowsBefore)
    await finishConfirm(run.app, n)
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:account-panel-fits-its-content-in-the-signature-sheet] gives the panel the height it asks for, restarts the guard, and leaves the rows of the request where they were', async () => {
  const run = await launchPanelSite()
  try {
    const { sheet, panel, n } = await openPanelSheet(run.app)
    // The fixture's page is far taller than the room, so the sheet starts at the most the window gives it; the page's own measure moves nothing.
    expect(await waitFor(async () => (await panelFacts(panel)).heights.length === 0)).toBe(true)
    expect(await waitFor(async () => await sheet.evaluate(() => document.querySelector('.cs')?.classList.contains('arming') === false), 20_000)).toBe(true)
    const before = await sheetLayout(sheet)
    const frame = (await windowViews(run.app)).sheet
    await panel.locator('#continue').click()
    expect(await waitFor(async () => (await panelFacts(panel)).heights.length === 1)).toBe(true)
    expect(await waitFor(async () => await sheet.evaluate(() => document.querySelector('.cs')?.classList.contains('arming') === true), 5_000)).toBe(true)
    expect(await waitFor(async () => await sheet.evaluate(() => document.querySelector('.cs')?.classList.contains('arming') === false), 20_000)).toBe(true)
    // The page asked for 60 pixels, which is less than a page can be: the panel is the least, the sheet is as tall as its rows, the label, that panel and the buttons, and the rows kept their place and size.
    expect(await waitFor(async () => (await windowViews(run.app)).panel?.height === MIN_SIDE_PX, 20_000)).toBe(true)
    const after = await sheetLayout(sheet)
    expect(after.top).toEqual(before.top)
    expect(after.slot.height).toBe(MIN_SIDE_PX + 2 * 3)
    expect(after.root.height).toBe(after.top.height + LABEL_PX + MIN_SIDE_PX + BODY_CHROME_PX + FOOT_PX)
    expect(after.root.height).toBeLessThan(before.root.height)
    expect((await windowViews(run.app)).sheet?.height).toBeLessThan(frame?.height ?? 0)
    expect(await confirmResults(run.app)).toEqual([])
    await finishConfirm(run.app, n)
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

/** The facts of a High-risk send by name, the longest of the wallet's: five rows the shell wrote, the request's own five, a pill and a headline. */
const SEND_FACTS: ConfirmSpec['facts'] = {
  headline: 'Send 0.01 ETH to 0x5aAe...eAed',
  rows: [
    { label: 'Paid to', value: 'shop.fixturens' },
    { label: 'Account', value: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed' },
    { label: 'Answered by', value: 'Fixture names (a name resolver you installed)' },
    { label: 'Proof', value: 'Not proven: the answer is the word of whoever answered' },
    { label: 'Network', value: 'Ethereum (1)', payload: true },
    { label: 'To', value: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed', payload: true },
    { label: 'Amount', value: '0.01 ETH', payload: true },
    { label: 'Fee', value: 'up to 0.0000394 ETH', payload: true },
    { label: 'Nonce', value: '5', payload: true }
  ],
  chips: [{ kind: 'caution', text: 'Name answer not proven' }]
}

it('[app:account-panel-fits-its-content-in-the-signature-sheet] gives a panel that never asks the height of what its page draws, so every row of the request is in view and the sheet is no taller than it needs', async () => {
  const run = await launchPanelSite({ panel: 'short.html' })
  try {
    const url = `${PANEL_ORIGIN}/short.html`
    const n = await askConfirm(run.app, { ...SPEC, facts: SEND_FACTS, body: { kind: 'integration', origin: PANEL_ORIGIN, path: '/short.html' } })
    const sheet = await waitConfirm(run.app, true)
    expect(await waitFor(async () => (await windowViews(run.app, url)).panel?.visible === true, 30_000)).toBe(true)
    const panel = await waitForPageAt(run.app, url)
    await panel.waitForLoadState('load')
    const drawn = await panel.evaluate(() => Math.ceil(document.documentElement.getBoundingClientRect().height))
    expect(drawn).toBeGreaterThan(MIN_SIDE_PX)
    expect(drawn).toBeLessThan(200)
    // The browser measured the page and the panel is the height of what it draws (to the pixel the zoom rounds away), not the box the sheet had for it.
    expect(await waitFor(async () => Math.abs(((await windowViews(run.app, url)).panel?.height ?? 0) - drawn) <= 2, 30_000)).toBe(true)
    expect(await waitFor(async () => await sheet.evaluate(() => document.querySelector('.cs')?.classList.contains('arming') === false), 20_000)).toBe(true)
    const layout = await sheetLayout(sheet)
    const views = await windowViews(run.app, url)
    expect(layout.slot.height).toBeLessThan(drawn + 20)
    expect(views.sheet?.height).toBeLessThan(views.contentSize.height - 100)
    // Every row of the request is in view: nothing in the band scrolls, and the panel sits between the band and the buttons.
    const scrolls = await sheet.evaluate(() => ['.cs-top', '.cs-facts-scroll'].map((selector) => { const box = document.querySelector(selector) as HTMLElement | null; return box !== null && box.scrollHeight > box.clientHeight + 1 }))
    expect(scrolls).toEqual([false, false])
    const rows = await readConfirm(sheet)
    expect(rows.shellRows.length + rows.payloadRows.length).toBe(SEND_FACTS.rows.length)
    expect(layout.slot.y).toBeGreaterThanOrEqual(layout.top.y + layout.top.height)
    expect(layout.confirm.y).toBeGreaterThanOrEqual(layout.slot.y + layout.slot.height)
    expect(await confirmResults(run.app)).toEqual([])
    await finishConfirm(run.app, n)
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('ends the panel with the sheet when the window is closed under it', async () => {
  const run = await launchPanelSite()
  try {
    await openPanelSheet(run.app)
    await run.app.evaluate(({ BaseWindow }) => { BaseWindow.getAllWindows()[0]?.close() })
    expect(await waitFor(async () => pageAt(run.app, PANEL_URL) === undefined, 20_000)).toBe(true)
    expect(mainOutput(run.app)).not.toContain('uncaught exception')
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('draws the shell\'s body, with Reject and Confirm in view, when the window shrinks under an open panel', async () => {
  const run = await launchPanelSite()
  try {
    const { sheet, n } = await openPanelSheet(run.app)
    await run.app.evaluate(({ BaseWindow }) => { BaseWindow.getAllWindows()[0]?.setContentSize(900, 560) })
    expect(await waitFor(async () => (await windowViews(run.app)).panel === null, 20_000)).toBe(true)
    expect(await waitFor(async () => await sheet.evaluate(() => {
      const confirm = document.querySelector('.cs-confirm')?.getBoundingClientRect()
      return document.querySelector('.cs[data-panel]') === null && confirm !== undefined && confirm.top >= 0 && confirm.bottom <= window.innerHeight
    }), 20_000)).toBe(true)
    await finishConfirm(run.app, n)
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('keeps the origin whole in the line that says whose page this is, however long the name the Account chose', async () => {
  const run = await launchPanelSite()
  try {
    const { sheet, n } = await openPanelSheet(run.app)
    const line = await sheet.evaluate(() => {
      const name = document.querySelector('.cs-shownby-name') as HTMLElement
      name.textContent = `Shown by ${'Ledger Live https://ledger.com '.repeat(3)}`
      const box = (selector: string): { left: number, right: number } => (document.querySelector(selector) as HTMLElement).getBoundingClientRect()
      return { line: box('.cs-shownby'), origin: box('.cs-shownby-origin'), text: (document.querySelector('.cs-shownby-origin') as HTMLElement).textContent }
    })
    expect(line.text).toContain('https://')
    expect(line.origin.left).toBeGreaterThanOrEqual(line.line.left)
    expect(line.origin.right).toBeLessThanOrEqual(line.line.right)
    await finishConfirm(run.app, n)
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

/** Asks for the panel's sheet and reads what the sheet drew in its place when the Account's panel is not allowed. */
async function shellBodyInstead (run: Awaited<ReturnType<typeof launchPanelSite>>): Promise<void> {
  await askConfirm(run.app, SPEC)
  const sheet = await waitConfirm(run.app, false)
  const text = await readConfirm(sheet)
  expect(text.shellRows.length + text.payloadRows.length).toBeGreaterThan(0)
  expect(await sheet.locator('.cs[data-panel]').count()).toBe(0)
  await delay(1_500)
  expect((await windowViews(run.app)).panel).toBeNull()
  expect(pageAt(run.app, PANEL_URL)).toBeUndefined()
  await pressReject(await waitConfirm(run.app))
  expect(await waitFor(async () => (await confirmResults(run.app)).length === 1)).toBe(true)
}

it('draws the shell\'s own body when the Account names no panel page', async () => {
  const run = await launchPanelSite({ panel: null })
  try {
    await shellBodyInstead(run)
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('draws the shell\'s own body when keys on a device sit beside a tunnel of the same site', async () => {
  const tunnel = { type: 'tunnel', id: 'relay', name: 'Relay tunnel', kinds: ['tcp'], entry: 'index.html' }
  const run = await launchPanelSite({ others: [tunnel], ids: ['ledger', 'relay'] })
  try {
    await shellBodyInstead(run)
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('draws the shell\'s own body when the window has no room for the sheet at its full height', async () => {
  const run = await launchPanelSite()
  try {
    await run.app.evaluate(({ BaseWindow }) => { BaseWindow.getAllWindows()[0]?.setContentSize(900, 560) })
    await delay(500)
    await shellBodyInstead(run)
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)
