// Visual QA of the mode control in the frame the browser draws around the AI agent's panel: the frame while the agent is in Manual, the open menu of the four modes
// (the agent's page steps aside so the menu is not hidden behind it), the question the browser asks the first time Auto is picked, the frame once the agent is in
// Auto (the loosest mode, in the warning tone), and the narrowest side panel with the longest mode name, closed and open, each in light and in dark, audited, compared with
// a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { AGENT_NAME } from '../../src/packages/agent/integration/declaration.js'
import { MODE_WORDS } from '../../src/main/agent-floor/modes.js'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, panelFits, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { framedOverlay, sidePanel, viewAt } from '../integrations/ai-agent-panel-support.js'
import { AGENT_PANEL_URL } from '../../src/packages/agent/e2e/builtin-agent-support.js'
import { startAgent } from '../../src/packages/agent/e2e/builtin-agent-task-support.js'
import { launchModels } from '../integrations/model-support.js'
import type { ModelRun } from '../integrations/model-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The address text, which a question hangs over: it is not what the state is about. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

/** What the strip's mode control shows and whether anything in the strip spills past the panel's edge, read from the page as drawn. */
async function stripFacts (overlay: Page): Promise<{ label: string, title: string, cut: boolean, loose: boolean, expanded: string, fits: boolean, detail: string }> {
  return await overlay.evaluate(() => {
    const frame = document.querySelector('.sp-frame') as HTMLElement | null
    const button = document.querySelector('.sp-mode-button') as HTMLElement | null
    if (frame === null || button === null) return { label: '', title: '', cut: false, loose: false, expanded: '', fits: false, detail: 'no frame or no mode button' }
    const box = frame.getBoundingClientRect()
    const spill = Array.from(frame.querySelectorAll('button, .sp-frame-who')).filter((el) => {
      const rect = el.getBoundingClientRect()
      return rect.width > 0 && (rect.left < box.left - 0.5 || rect.right > box.right + 0.5)
    }).map((el) => el.className)
    const label = button.querySelector('.sp-mode-label') as HTMLElement | null
    return {
      label: label?.textContent ?? '',
      title: button.title,
      cut: label !== null && label.scrollWidth > label.clientWidth,
      loose: button.classList.contains('loose'),
      expanded: button.getAttribute('aria-expanded') ?? '',
      fits: spill.length === 0 && frame.scrollWidth <= frame.clientWidth + 1,
      detail: JSON.stringify({ frame: [Math.round(box.left), Math.round(box.right)], scroll: [frame.scrollWidth, frame.clientWidth], spill })
    }
  })
}

/** Whether the agent's own page fits its panel as drawn: no sideways scroll and each of the buttons of its top row inside it, and the dim line of an empty conversation. */
async function pageFacts (panel: Page): Promise<{ fits: boolean, buttons: number, empty: string, detail: string }> {
  return await panel.evaluate(() => {
    const width = document.documentElement.clientWidth
    const row = Array.from(document.querySelectorAll('.bar button')) as HTMLElement[]
    const out = row.filter((button) => { const box = button.getBoundingClientRect(); return box.left < -0.5 || box.right > width + 0.5 })
    return {
      fits: document.documentElement.scrollWidth <= width + 1 && out.length === 0,
      buttons: row.length,
      empty: document.getElementById('empty')?.textContent ?? '',
      detail: JSON.stringify({ scroll: document.documentElement.scrollWidth, width, out: out.map((button) => button.textContent), lines: new Set(row.map((button) => Math.round(button.getBoundingClientRect().top))).size })
    }
  })
}

const modeNow = async (overlay: Page): Promise<string> => await overlay.evaluate(() => (document.querySelector('.sp-mode-button') as HTMLElement | null)?.dataset['mode'] ?? '')

/** Opens the menu with the pointer, waits for it to be drawn and for the agent's page to step aside. */
async function openMenu (app: ElectronApplication, overlay: Page): Promise<void> {
  await overlay.locator('.sp-mode-button').click()
  await overlay.waitForSelector('.sp-mode-list:not([hidden])')
  expect(await waitFor(async () => (await viewAt(app, AGENT_PANEL_URL)) === null, 20_000)).toBe(true)
}

async function pick (overlay: Page, label: string): Promise<void> {
  await overlay.locator(`.sp-mode-item:has(.sp-mode-name:text-is("${label}"))`).click()
}

for (const scheme of SCHEMES) {
  it(`the frame of the agent that comes with the browser carries the mode control: Manual, the open menu, the question Auto asks, Auto, and the narrowest panel (${scheme})`, async () => {
    let run: ModelRun | undefined
    try {
      run = await launchModels({ scheme })
      const { app } = run
      await stubNativeDialogs(app)
      await runPhase('visual states of the mode control of the built-in AI agent panel', async (check) => {
        const panel = await startAgent(run!)
        const overlay = await framedOverlay(app)

        // ---- the frame in Manual ----
        const manual = await stripFacts(overlay)
        check(`the strip's mode button says Manual, outside the warning tone, and nothing in the strip spills past the panel (${manual.detail})`, manual.label === 'Manual' && !manual.loose && manual.expanded === 'false' && manual.fits)
        await state(check, app, `agent-mode-frame-manual-${scheme}`, {
          expected: `The side panel is open at the right of the window with "AI agent" in its header. Directly under the header a strip drawn by the browser holds "${AGENT_NAME}" in bold with "Built in" dimmer beside it and, at its right, a small outlined button reading "Manual" with a small chevron pointing down, then an icon button for Full view (a square with corner brackets, no words) and a red-outlined "Stop". The "Manual" button is in the panel's ordinary text colour, with no warning colour and no icon. The name and "Built in" are whole. Under the strip the agent's page fills the panel as it does when it has no conversation: the heading "Ask the agent" with its four buttons, a dim line about what to write, a text box and a filled "Send" button. Nothing in the strip overlaps, is cut or is pushed past the panel's right edge.`,
          action: 'Turned AI agents on, opened the agent of the side panel and answered Allow on its first question; the agent starts in Manual.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })

        // ---- the open menu ----
        await openMenu(app, overlay)
        const open = await stripFacts(overlay)
        check('the menu is open: the button says it is expanded, and the strip still fits', open.expanded === 'true' && open.fits)
        const rows = await overlay.evaluate(() => Array.from(document.querySelectorAll('.sp-mode-item')).map((item) => ({
          label: item.querySelector('.sp-mode-name')?.textContent ?? '',
          line: item.querySelector('.sp-mode-line')?.textContent ?? '',
          checked: item.getAttribute('aria-checked') === 'true'
        })))
        check(`it lists Manual, Edit automatically, Plan and Auto with their lines, and Manual is the checked one (${rows.map((row) => row.label).join(', ')})`, JSON.stringify(rows.map((row) => [row.label, row.line])) === JSON.stringify((['manual', 'edits', 'plan', 'auto'] as const).map((id) => [MODE_WORDS[id].label, MODE_WORDS[id].line])) && rows.filter((row) => row.checked).map((row) => row.label).join() === 'Manual')
        await state(check, app, `agent-mode-menu-open-${scheme}`, {
          expected: `The side panel is open with the browser's strip under its header, the "Manual" button in it a little darker than before because the menu is open, with its chevron. Hanging under the strip, over the panel's body, is a menu of four rows in a bordered card with rounded corners: "Manual" with a check mark at its left and under it the dim line "${MODE_WORDS.manual.line}"; "Edit automatically" with "${MODE_WORDS.edits.line}"; "Plan" with "${MODE_WORDS.plan.line}"; and "Auto" with a small warning triangle before its name, its name in the warning colour, and "${MODE_WORDS.auto.line}". Each line wraps inside the card, nothing is cut and no row touches the card's edge. The agent's own page is not shown behind or through the menu: the body of the panel around the menu is the panel's plain background. The first row is highlighted as the one the keyboard is on.`,
          action: 'Pressed the mode button in the strip.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })

        // ---- the question Auto asks ----
        await pick(overlay, 'Auto')
        const asked = await waitQuestion(app)
        await asked.waitForSelector('.q:not(.arming)')
        const question = await readQuestion(asked)
        check(`the browser asks first, in its own words, naming the agent (${question.title})`, question.title === `Turn on Auto for ${AGENT_NAME}?` && question.warning && question.buttons.join() === 'Cancel,Turn on Auto')
        const fit = await panelFits(asked)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        check('until the person answers the strip still says Manual and the menu is closed', await modeNow(overlay) === 'manual' && (await stripFacts(overlay)).expanded === 'false')
        await state(check, app, `agent-mode-question-auto-${scheme}`, {
          expected: `Settings is open on Integrations, AI agent, with the side panel open at the right under the header "AI agent" and the strip under it still reading "${AGENT_NAME}", "Built in" and the "Manual" button, the agent's page below it as before. Hanging under the address pill at the left is a question card titled "Turn on Auto for ${AGENT_NAME}?". Its bold message, in a warning red-orange, reads "In Auto, ${AGENT_NAME} goes ahead with no question when it changes something, reads a website, publishes, or reads an address it wrote itself."; a grey line reads "Agent: ${AGENT_NAME} from agent.orivon.eth"; under it four dimmer lines say that a page it reads can steer it into sending what it knows or publishing what you did not mean, that the browser runs no check of what is published and a check before publishing is the publishing integration's own, if it runs one, that signing with your Account and paying still ask you each time, and that you can switch it back from the panel at any time. Two buttons close the card: "Cancel", outlined and carrying the keyboard focus ring, and "Turn on Auto", filled in the accent blue. The card itself is not cut or scrolled and the dim text is readable in this colour scheme.`,
          action: 'Chose Auto in the menu, the first time for this agent.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })

        // ---- the frame in Auto ----
        await answerQuestion(app, 'Turn on Auto')
        check('the strip says Auto, in the warning tone, once main has saved it', await waitFor(async () => await modeNow(overlay) === 'auto', 20_000) && (await stripFacts(overlay)).label === 'Auto' && (await stripFacts(overlay)).loose)
        check('and the agent\'s page is back in place', await waitFor(async () => (await viewAt(app, AGENT_PANEL_URL))?.visible === true, 20_000))
        check('and its dim line says Auto, in the browser\'s words, rather than that the agent asks before it writes', await waitFor(async () => (await pageFacts(panel)).empty.includes(`Mode: ${MODE_WORDS.auto.label}. ${MODE_WORDS.auto.line}`), 20_000))
        const auto = await stripFacts(overlay)
        check(`nothing in the strip spills past the panel in Auto (${auto.detail})`, auto.fits)
        await state(check, app, `agent-mode-frame-auto-${scheme}`, {
          expected: `The side panel is open with the browser's strip under its header: "${AGENT_NAME}" in bold, "Built in" dimmer, then the mode button now reading "Auto" in the warning colour (amber text, an amber-tinted outline and wash; no icon), its chevron beside it; then the Full view icon button and the red-outlined "Stop". The word "Auto" is fully visible in the button. Under the strip the agent's page fills the panel as before, except that its dim line now reads "Mode: Auto." and "${MODE_WORDS.auto.line}" after what the agent uses, instead of saying it asks before it writes. The question is gone. Nothing is cut or pushed past the panel's edge.`,
          action: 'Answered Turn on Auto on the question.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })

        // ---- the narrowest panel, with the longest mode name ----
        await openMenu(app, overlay)
        await pick(overlay, 'Edit automatically')
        check('the strip names Edit automatically, the longest of the four', await waitFor(async () => await modeNow(overlay) === 'edits', 20_000))
        await overlay.focus('.sp-edge')
        await overlay.keyboard.press('Home')
        check('the panel is at its narrowest, 280 pixels', await waitFor(async () => (await sidePanel(app)).width === 280, 20_000), JSON.stringify(await sidePanel(app)))
        expect(await waitFor(async () => (await viewAt(app, AGENT_PANEL_URL))?.visible === true, 20_000)).toBe(true)
        const narrow = await stripFacts(overlay)
        check(`at 280 pixels nothing in the strip spills past the panel (${narrow.detail})`, narrow.label === 'Edit automatically' && narrow.fits)
        check(`the longest mode name is cut with an ellipsis there, and whole in the button's tooltip (${narrow.title})`, narrow.cut && narrow.title.startsWith('Edit automatically: '))
        const page = await pageFacts(panel)
        check(`the agent's page does not scroll sideways at 280 pixels, and its four buttons are whole inside it (${page.detail})`, page.fits && page.buttons === 4)
        check(`and its dim line says the mode the agent is in (${page.empty})`, await waitFor(async () => (await pageFacts(panel)).empty.includes(`Mode: ${MODE_WORDS.edits.label}. ${MODE_WORDS.edits.line}`), 20_000))
        await state(check, app, `agent-mode-narrow-${scheme}`, {
          expected: `The side panel is at its narrowest, a little over a fifth of the window's width at the right, with a thicker accent line along its left edge (the resize edge has the focus). Its strip holds the agent's name cut with an ellipsis ("Orivon..."), no "Built in", the mode button reading "Edit auto..." cut with an ellipsis and followed by its chevron, the Full view icon button and the red-outlined "Stop". Everything is on one line inside the panel, nothing overlaps and nothing is pushed past the panel's right edge or hidden under another control. Under the strip the agent's page fills the narrow body: its row of four buttons (Record, Files, Conversations, New) wraps onto a second line, so every button is whole and no scroll bar runs along the foot of the page; its dim line reads "Mode: Edit automatically." and "${MODE_WORDS.edits.line}" after what the agent uses.`,
          action: 'Chose Edit automatically, then pressed Home on the panel\'s edge to make the panel as narrow as it goes.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })

        await openMenu(app, overlay)
        const narrowOpen = await stripFacts(overlay)
        const listFits = await overlay.evaluate(() => {
          const list = document.querySelector('.sp-mode-list') as HTMLElement | null
          const root = document.querySelector('.sp') as HTMLElement | null
          if (list === null || root === null) return { fits: false, detail: 'no menu' }
          const box = list.getBoundingClientRect()
          const outer = root.getBoundingClientRect()
          return { fits: box.left >= outer.left - 0.5 && box.right <= outer.right + 0.5 && list.scrollWidth <= list.clientWidth + 1, detail: JSON.stringify({ menu: [Math.round(box.left), Math.round(box.right)], panel: [Math.round(outer.left), Math.round(outer.right)], scroll: [list.scrollWidth, list.clientWidth] }) }
        })
        check(`the menu fits inside the narrow panel with its lines wrapped (${listFits.detail})`, narrowOpen.expanded === 'true' && narrowOpen.fits && listFits.fits)
        await state(check, app, `agent-mode-narrow-menu-${scheme}`, {
          expected: `The same narrowest panel with its strip as before, the "Edit automatically" button a little darker because its menu is open. The menu hangs under the strip over the panel's body, as wide as the panel less its margins: the four rows "Manual", "Edit automatically" with a check mark at its left, "Plan" and "Auto" with its warning triangle, each with its dim line wrapped onto two or three lines inside the row. No row's text is cut at the right edge of the menu and the menu does not reach past the panel's edges. The agent's page is not shown behind the menu.`,
          action: 'Pressed the mode button in the narrowest panel.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await pick(overlay, 'Auto')
        check('Auto, which the person already turned on, is set with no question', await waitFor(async () => await modeNow(overlay) === 'auto', 20_000))
        const narrowAuto = await stripFacts(overlay)
        check(`and the strip shows its whole label at 280 pixels, in the warning tone (${narrowAuto.detail})`, narrowAuto.label === 'Auto' && !narrowAuto.cut && narrowAuto.loose && narrowAuto.fits)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await run?.close().catch(() => {})
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
