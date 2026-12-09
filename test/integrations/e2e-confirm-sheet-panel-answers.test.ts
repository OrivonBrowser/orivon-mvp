// What the Account's panel in the confirmation sheet is told, what it may do and what it cannot: it learns the operation and nothing of who
// asks, it is in its host's session and no other, it reaches no network, it can reject and nothing else, a height it asks for restarts
// the guard and moves nothing, and anything that is not a panel the sheet may draw leaves the shell's own body.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-confirm-sheet-panel-answers.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { askConfirm, confirmResults, finishConfirm, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { delay, popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { PANEL_SPEC, PANEL_URL, hostHeard, launchPanelSite, pageAt, sheetLayout, waitForPageAt, windowViews } from './panel-support.js'
import type { ConfirmSpec } from '../../src/main/shell/confirm-sheet/confirm-spec.js'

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

it('restarts the guard when the panel asks for a height, and moves neither Confirm nor the sheet', async () => {
  const run = await launchPanelSite()
  try {
    const { sheet, panel, n } = await openPanelSheet(run.app)
    const before = await sheetLayout(sheet)
    const frame = (await windowViews(run.app)).sheet
    expect(await sheet.evaluate(() => document.querySelector('.cs')?.classList.contains('arming') === true)).toBe(false)
    await panel.locator('#continue').click()
    expect(await waitFor(async () => (await panelFacts(panel)).heights.length === 1)).toBe(true)
    expect(await waitFor(async () => await sheet.evaluate(() => document.querySelector('.cs')?.classList.contains('arming') === true), 5_000)).toBe(true)
    expect(await waitFor(async () => await sheet.evaluate(() => document.querySelector('.cs')?.classList.contains('arming') === false), 20_000)).toBe(true)
    expect(await sheetLayout(sheet)).toEqual(before)
    expect((await windowViews(run.app)).sheet).toEqual(frame)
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
