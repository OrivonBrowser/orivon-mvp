// The panel every question to the person is drawn in, in the running shell: it opens inside the window, across the
// toolbar line and above the chrome, a click that lands in its first half second and a key typed at the page answer
// nothing, Escape is a refusal, a question for a tab that is not in front waits for it, and no native box opens.
// The question here is "Email link", which the shell asks itself; the rows, the risk chips, the double press and the
// pick-one list are asked through the e2e build's test hook (`question-test-hook.ts`), which can also change the open question,
// as the switch for an address of its own reaches a wallet question. Set ORIVON_UI_SHOTS_DIR to also write screenshots of the
// panel in both colour schemes.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { runCommand, safely, shoot } from '../support/auth-support.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { answerQuestion, askDevQuestion, devQuestionResults, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, switchRow, waitDoubleNote, waitQuestion } from '../support/question-support.js'
import type { QuestionSpec } from '../../src/main/shell/question/question-spec.js'
import { html, launchShell, startServer, visit } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, delay, waitFor } from '../support/smoke-helpers.mjs'

const E2E_TIMEOUT_MS = 120_000
const servers: FixtureServer[] = []

afterAll(async () => {
  for (const server of servers) await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function serve (title: string): Promise<string> {
  const server = await startServer((_request, response) => { html(response, `<!doctype html><title>${title}</title><body style="font:16px sans-serif"><h1>${title}</h1></body>`) })
  servers.push(server)
  return server.origin
}

/** Replaces the mail program with a recorder, so nothing reaches the machine. */
async function stubOpenExternal (app: ElectronApplication): Promise<void> {
  await app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { __opened: string[] }
    g.__opened = []
    shell.openExternal = (async (url: string) => { g.__opened.push(url) }) as typeof shell.openExternal
  })
}
const opened = async (app: ElectronApplication): Promise<string[]> => await app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened)

interface Geometry { panel: { x: number, y: number, width: number, height: number } | null, chromeHeight: number, onTop: boolean }

/** Where the panel's view sits in the window, how tall the chrome is, and whether nothing is stacked above the panel. */
async function geometry (app: ElectronApplication): Promise<Geometry> {
  return await app.evaluate(({ BaseWindow }) => {
    const [win] = BaseWindow.getAllWindows()
    const children = (win?.contentView.children ?? []) as unknown as Array<{ getBounds: () => { x: number, y: number, width: number, height: number }, webContents?: { getURL: () => string } }>
    const urlOf = (child: (typeof children)[number]): string => child.webContents?.getURL() ?? ''
    const panel = children.find((child) => urlOf(child).includes('overlay=question'))
    const chrome = children.find((child) => urlOf(child).includes('index.html') && !urlOf(child).includes('overlay='))
    return {
      panel: panel?.getBounds() ?? null,
      chromeHeight: chrome?.getBounds().height ?? 0,
      onTop: panel !== undefined && children.indexOf(panel) === children.length - 1
    }
  })
}

it('opens in the window across the toolbar line, ignores a rushed click and a key at the page, and Escape refuses', async () => {
  const origin = await serve('Panel fixture')
  const { app, chrome } = await launchShell()
  try {
    await stubNativeDialogs(app)
    await stubOpenExternal(app)
    const view = await visit(app, chrome, `${origin}/`)

    await runCommand(chrome, 'share.email')
    const panel = await waitQuestion(app)
    // A press in the first half second. The page's own look-ready class is cleared first, so what refuses it is main's guard,
    // which counts from the page drawing the question and so is still running however slowly the page loaded.
    await panel.evaluate(() => {
      document.querySelector('.q')?.classList.remove('arming')
      document.querySelector<HTMLButtonElement>('.q .btn.primary')?.click()
    })
    await delay(100)
    expect(await questionGone(app)).toBe(false)
    expect(await opened(app)).toEqual([])
    // The page's class is gone, so the page no longer says when main's guard has run out: wait it out before a real answer.
    await delay(500)
    const said = await readQuestion(panel)
    expect(said.message).toBe('Open your mail program with this page\'s link?')
    expect(said.buttons).toEqual(['Cancel', 'Allow'])
    expect(await panel.getAttribute('.q', 'role')).toBe('alertdialog')

    // Inside the window, its top edge in the toolbar (below the tab strip) and above the chrome view.
    const where = await geometry(app)
    expect(where.panel).not.toBeNull()
    expect(where.panel?.y).toBeGreaterThan(36)
    expect(where.panel?.y).toBeLessThan(where.chromeHeight)
    expect(where.onTop).toBe(true)

    // Focus is on the panel, never a button; a key typed at the page answers nothing.
    expect(await panel.evaluate(() => document.activeElement?.classList.contains('q'))).toBe(true)
    await view.keyboard.press('Enter')
    await view.keyboard.press('Space')
    await delay(300)
    expect(await questionGone(app)).toBe(false)
    expect(await opened(app)).toEqual([])

    await shoot(app, chrome, panel, 'question-panel')

    // Escape is a refusal.
    await safely(panel.keyboard.press('Escape'))
    expect(await waitFor(async () => await questionGone(app))).toBe(true)
    await delay(ABSENCE_SETTLE_MS)
    expect(await opened(app)).toEqual([])

    // The same question again, answered with the real button once the guard has passed.
    await runCommand(chrome, 'share.email')
    await answerQuestion(app, 'Allow')
    expect(await waitFor(async () => (await opened(app)).length === 1)).toBe(true)
    expect(await noNativeDialogs(app)).toEqual([])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)

it('keeps a question for a tab that is not in front until its tab comes back', async () => {
  const origin = await serve('Waiting fixture')
  const { app, chrome } = await launchShell()
  try {
    await stubNativeDialogs(app)
    await stubOpenExternal(app)
    await visit(app, chrome, `${origin}/`)
    await runCommand(chrome, 'share.email')
    const panel = await waitQuestion(app)
    expect(await panel.locator('.q').count()).toBe(1)

    // A tab switch hides the panel; coming back shows it again, and it is still unanswered.
    await runCommand(chrome, 'tab.new')
    expect(await waitFor(async () => await questionGone(app))).toBe(true)
    await runCommand(chrome, 'tab.close')
    const again = await waitQuestion(app)
    expect((await readQuestion(again)).message).toBe('Open your mail program with this page\'s link?')
    expect(await opened(app)).toEqual([])

    await answerQuestion(app, 'Cancel')
    expect(await waitFor(async () => await questionGone(app))).toBe(true)
    await delay(ABSENCE_SETTLE_MS)
    expect(await opened(app)).toEqual([])
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)

const RISK_ROWS: QuestionSpec = {
  kind: 'consent',
  origin: 'bisq.eth',
  badge: { level: 4, by: 'Fixture provider' },
  message: 'bisq.eth wants to use things from your browser',
  choices: [
    { id: 'read', icon: 'fs', message: 'Read what the fixture node holds', tag: 'FIXTURE_READ_0_1', detail: 'Answered by the fixture node (on this computer) \u00b7 Integration L2 \u00b7 Orivon', risk: 'low', on: true },
    { id: 'send', icon: 'fs', message: 'Send transactions you have signed', risk: 'high' },
    { id: 'wipe', icon: 'fs', message: 'Erase everything this site keeps', risk: 'severe' }
  ],
  facts: ['What it learns: the addresses and contracts this site asks about'],
  buttons: ['Not now', 'Only this time', 'Allow on this site'],
  cancelId: 0,
  guarded: [1, 2],
  doublePressWhenRisky: [1, 2],
  focus: 'dialog'
}

const ALLOW_SITE = '.q .btn-row .btn[data-button="2"]'

it('shows each row\'s risk and the asker\'s score, and turns Allow into a double press while a high-risk row is on and back when it is off', async () => {
  const origin = await serve('Risk rows fixture')
  const { app, chrome } = await launchShell()
  try {
    await stubNativeDialogs(app)
    await visit(app, chrome, `${origin}/`)
    await askDevQuestion(app, RISK_ROWS)
    const panel = await waitQuestion(app)
    await panel.waitForSelector('.q:not(.arming)')

    const said = await readQuestion(panel)
    expect(said.risks).toEqual(['Low', 'High', 'Severe'])
    expect(said.badge).toBe('L4 \u00b7 Fixture provider')
    expect(said.facts).toEqual(['What it learns: the addresses and contracts this site asks about'])
    expect(said.doubleNote).toBe('')
    expect(await panel.locator('.q-chip[data-risk="severe"] .icon').count()).toBe(1)

    // A high-risk row on: the buttons that grant say they need two presses, and the first press only waits for the second.
    await switchRow(panel, 'send')
    expect(await waitDoubleNote(panel, 'Press Only this time or Allow on this site twice: a high-risk row is on.')).toBe('Press Only this time or Allow on this site twice: a high-risk row is on.')
    const allow = panel.locator(ALLOW_SITE)
    await panel.locator('.q-message').hover()
    await allow.hover()
    await allow.click()
    expect(await waitFor(async () => (await allow.textContent()) === 'Press again')).toBe(true)
    expect(await devQuestionResults(app)).toEqual([])

    // Switching the row off puts the buttons back to one press, with their own words.
    await switchRow(panel, 'send', false)
    expect(await waitFor(async () => (await allow.textContent()) === 'Allow on this site')).toBe(true)
    expect(await waitDoubleNote(panel, '')).toBe('')

    await answerQuestion(app, 'Allow on this site')
    expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
    expect((await devQuestionResults(app))[0]).toMatchObject({ response: 2, clicked: true, chosen: ['read'] })
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)

it('answers a double press made with the keyboard alone: Tab onto the button, then Enter twice', async () => {
  const origin = await serve('Risk keyboard fixture')
  const { app, chrome } = await launchShell()
  try {
    await stubNativeDialogs(app)
    await visit(app, chrome, `${origin}/`)
    await askDevQuestion(app, { ...RISK_ROWS, choices: (RISK_ROWS.choices ?? []).map((row) => row.id === 'send' ? { ...row, on: true } : row) })
    const panel = await waitQuestion(app)
    await panel.waitForSelector('.q:not(.arming)')
    expect(await waitDoubleNote(panel, 'Press Only this time or Allow on this site twice: a high-risk row is on.')).toContain('twice')

    // The panel starts on itself; Tab walks the switches, then Not now, Only this time and Allow on this site.
    for (let step = 0; step < 6; step += 1) {
      await panel.keyboard.press('Tab')
      if (await panel.evaluate(() => document.activeElement?.getAttribute('data-button') === '2')) break
    }
    expect(await panel.evaluate(() => document.activeElement?.getAttribute('data-button'))).toBe('2')
    // The keyboard has to be quiet for the guard before a press counts.
    await delay(700)
    await panel.keyboard.press('Enter')
    expect(await waitFor(async () => (await panel.locator(ALLOW_SITE).textContent()) === 'Press again')).toBe(true)
    expect(await devQuestionResults(app)).toEqual([])
    await panel.keyboard.press('Enter').catch(() => undefined)
    expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
    expect((await devQuestionResults(app))[0]).toMatchObject({ response: 2, chosen: ['read', 'send'] })
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)

it('draws a pick-one list with exactly one selected, moves it with the arrow keys and answers with the pick', async () => {
  const origin = await serve('Options fixture')
  const { app, chrome } = await launchShell()
  try {
    await stubNativeDialogs(app)
    await visit(app, chrome, `${origin}/`)
    await askDevQuestion(app, {
      kind: 'consent',
      origin: 'bisq.eth',
      message: 'bisq.eth needs Monero support (XMR_0_1). Your browser has none yet.',
      options: [
        { id: 'own', message: 'Use the site\'s own', detail: 'Runs only inside bisq.eth', tag: 'Score L3' },
        { id: 'xmr', message: 'Monero by xmr.eth', detail: 'Added to the browser from Explore', tag: 'Score L4' },
        { id: 'cake', message: 'Cake by cake.eth', detail: 'Added to the browser from Explore', tag: 'Score L3' }
      ],
      buttons: ['Not now', 'Use'],
      cancelId: 0,
      guarded: [1],
      focus: 'dialog'
    })
    const panel = await waitQuestion(app)
    await panel.waitForSelector('.q:not(.arming)')
    const said = await readQuestion(panel)
    expect(said.options).toEqual(['Use the site\'s own', 'Monero by xmr.eth', 'Cake by cake.eth'])
    expect(said.picked).toBe('Use the site\'s own')
    expect(await panel.locator('.q-option[aria-checked="true"]').count()).toBe(1)

    await panel.locator('.q-option[data-option="xmr"]').click()
    expect((await readQuestion(panel)).picked).toBe('Monero by xmr.eth')
    await panel.locator('.q-option[data-option="xmr"]').press('ArrowDown')
    expect((await readQuestion(panel)).picked).toBe('Cake by cake.eth')
    expect(await panel.locator('.q-option[aria-checked="true"]').count()).toBe(1)

    await answerQuestion(app, 'Use')
    expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
    expect((await devQuestionResults(app))[0]).toMatchObject({ response: 1, clicked: true, option: 'cake' })
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)

const SEPARATE_WORDS = 'Use a separate address for this site'

it('draws the switch a change adds to an open question, ignores a click that lands on it as the panel arms, and answers a tick made after the guard', async () => {
  const origin = await serve('Switch fixture')
  const { app, chrome } = await launchShell()
  try {
    await stubNativeDialogs(app)
    await visit(app, chrome, `${origin}/`)
    await askDevQuestion(app, {
      kind: 'consent',
      origin: 'bisq.eth',
      message: 'bisq.eth wants to connect your wallet',
      buttons: ['Not now', 'Only this time'],
      cancelId: 0,
      guarded: [1],
      focus: 'dialog'
    }, { detail: undefined, facts: ['Account: the first one'], options: undefined, optionsLabel: undefined, checkboxLabel: SEPARATE_WORDS })
    const panel = await waitQuestion(app)

    // The change reaches the panel as a redraw, which puts the switch where the buttons were a moment before. A click on it the moment it is drawn is
    // made from inside the page, so it lands in the guard the redraw started, however quickly the test would otherwise have got there.
    const landed = await panel.evaluate(async () => await new Promise<{ arming: boolean, checked: boolean }>((resolve) => {
      const land = (): boolean => {
        const label = document.querySelector<HTMLElement>('.q .q-check')
        if (label === null) return false
        const arming = document.querySelector('.q')?.classList.contains('arming') === true
        label.click()
        resolve({ arming, checked: label.querySelector('input')?.checked === true })
        return true
      }
      if (land()) return
      const watch = new MutationObserver(() => { if (land()) watch.disconnect() })
      watch.observe(document.body, { childList: true, subtree: true })
    }))
    expect(landed, 'the click came while the panel armed, and ticked nothing').toEqual({ arming: true, checked: false })
    expect((await readQuestion(panel)).facts).toEqual(['Account: the first one'])
    expect(await panel.locator('.q-check span').textContent()).toBe(SEPARATE_WORDS)
    expect(await devQuestionResults(app)).toEqual([])

    // After the guard a tick is the person's, and the answer carries it.
    await panel.waitForSelector('.q:not(.arming)')
    expect(await panel.locator('.q-check input').isChecked()).toBe(false)
    await panel.locator('.q-check').click()
    expect(await panel.locator('.q-check input').isChecked()).toBe(true)
    await answerQuestion(app, 'Only this time')
    expect(await waitFor(async () => (await devQuestionResults(app)).length === 1)).toBe(true)
    expect((await devQuestionResults(app))[0]).toMatchObject({ response: 1, clicked: true, checkboxChecked: true })
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await closeElectron(app)
  }
}, E2E_TIMEOUT_MS)
