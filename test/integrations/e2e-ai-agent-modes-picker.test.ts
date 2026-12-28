// The person picks the AI agent's mode in the frame the browser draws around its panel. The built-in agent, over a scripted model and a fixture that stands in
// for the IPFS node, is put in each mode through the real control: the button in the frame, its menu (mouse and keyboard), the question the browser asks
// the first time Auto is picked (main asks it; Cancel and Escape leave the mode, a yes turns it on, and it is not asked again), and the mode every window's
// frame shows after a change made in another window or by the press on a Plan card. What the agent is then asked is read from the questions that do or do
// not appear: Manual asks for its plan, Edit automatically lets a change that stays on this computer go, Auto lets one that leaves it go. The agent's own page
// has no way to send the request, the overlay refuses a mode its frame does not offer, and the report counts the changes by where they came from.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ai-agent-modes-picker.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { AGENT_NAME } from '../../src/packages/agent/integration/declaration.js'
import { AGENT_MODES, MODE_WORDS } from '../../src/main/agent-floor/modes.js'
import { runCommand } from '../support/auth-support.js'
import { confirmGone } from '../support/confirm-support.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { delay, ABSENCE_SETTLE_MS, waitFor } from '../support/smoke-helpers.mjs'
import { profileOf } from '../web3/app-update-support.js'
import { framedOverlay, reportedAgent, sidePanel, toggleAgent, viewAt } from './ai-agent-panel-support.js'
import { AGENT_PANEL_URL, AGENT_PRINCIPAL, lastAnswer, say } from '../../src/packages/agent/e2e/builtin-agent-support.js'
import { NOTE, WHY, callStep, cidOf, launchWithNode, newCard, planCard, requestsTo } from '../../src/packages/agent/e2e/builtin-agent-codes-support.js'
import type { CodesRun } from '../../src/packages/agent/e2e/builtin-agent-codes-support.js'
import { cardsOf, finalStep, queueScripts, startAgent } from '../../src/packages/agent/e2e/builtin-agent-task-support.js'
import { holdsAgentWords } from './agent-leak-words-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 6 + 900_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** Each check is also printed as it is made, so a step that throws later still leaves the verdicts before it. */
const printing = (record: (name: string, pass: boolean, detail?: string) => void) => (name: string, pass: boolean, detail?: string): void => {
  console.log(`${pass ? 'ok    ' : 'NOT OK'} ${name}`)
  record(name, pass, detail)
}

const sidePanelPages = (app: ElectronApplication): Page[] => app.windows().filter((window) => window.url().includes('overlay=side-panel') && !window.isClosed())

/** The mode control as the person reads it: the button's words and mode, and whether it wears the warning tone. */
async function shownMode (overlay: Page): Promise<{ label: string, mode: string, loose: boolean, expanded: string }> {
  return await overlay.evaluate(() => {
    const button = document.querySelector('.sp-mode-button') as HTMLElement | null
    return {
      label: button?.querySelector('.sp-mode-label')?.textContent ?? '',
      mode: button?.dataset['mode'] ?? '',
      loose: button?.classList.contains('loose') === true,
      expanded: button?.getAttribute('aria-expanded') ?? ''
    }
  })
}

/** The menu's rows: the words, whether each is the checked one, the one the keyboard is on, and whether it is marked as the loosest. */
async function menuRows (overlay: Page): Promise<Array<{ id: string, label: string, line: string, checked: boolean, active: boolean, loose: boolean, warns: boolean }>> {
  return await overlay.evaluate(() => Array.from(document.querySelectorAll('.sp-mode-item')).map((item) => ({
    id: (item as HTMLElement).dataset['mode'] ?? '',
    label: item.querySelector('.sp-mode-name')?.textContent ?? '',
    line: item.querySelector('.sp-mode-line')?.textContent ?? '',
    checked: item.getAttribute('aria-checked') === 'true',
    active: item.classList.contains('active'),
    loose: item.classList.contains('loose'),
    warns: item.querySelector('.sp-mode-name svg') !== null
  })))
}

const menuOpen = async (overlay: Page): Promise<boolean> => await overlay.evaluate(() => (document.querySelector('.sp-mode-list') as HTMLElement | null)?.hidden === false)
const focusInMenu = async (overlay: Page): Promise<boolean> => await overlay.evaluate(() => document.activeElement === document.querySelector('.sp-mode-items'))
const focusOnButton = async (overlay: Page): Promise<boolean> => await overlay.evaluate(() => document.activeElement === document.querySelector('.sp-mode-button'))

/** Opens the menu with the pointer and chooses `label` with it, as a person does. */
async function pickWithMouse (overlay: Page, label: string): Promise<void> {
  await overlay.locator('.sp-mode-button').click()
  await overlay.waitForSelector('.sp-mode-list:not([hidden])')
  await overlay.locator(`.sp-mode-item:has(.sp-mode-name:text-is("${label}"))`).click()
}

/** Opens the menu with the keyboard (Down on the button) and walks to `label` with the arrow keys, then Enter. */
async function pickWithKeyboard (overlay: Page, label: string): Promise<void> {
  await overlay.locator('.sp-mode-button').focus()
  await overlay.keyboard.press('ArrowDown')
  await overlay.waitForSelector('.sp-mode-list:not([hidden])')
  for (let at = 0; at < AGENT_MODES.length; at += 1) {
    const rows = await menuRows(overlay)
    if (rows.find((row) => row.active)?.label === label) break
    await overlay.keyboard.press('ArrowDown')
  }
  await overlay.keyboard.press('Enter')
}

it('[app:ai-agent-mode-picker-puts-the-agent-in-the-mode-the-person-picks] [app:ai-agent-mode-picker-asks-auto-once-in-the-browsers-words] [app:ai-agent-mode-frame-follows-a-change-made-anywhere] [app:ai-agent-mode-request-is-the-panels-own] the person picks the mode in the frame of the built-in agent\'s panel: the menu is usable by mouse and keyboard, Edit automatically lets a change that stays here go, Auto is asked once and then lets one that leaves it go, Cancel leaves the mode, every window\'s frame follows a change made in another or by a Plan card, the agent\'s page cannot send the request, and the report counts the changes by where they came from', async () => {
  await runPhase('ai-agent-mode-picker', async (record) => {
    const check = printing(record)
    let launched: CodesRun | undefined
    try {
      launched = await launchWithNode()
      const { run, node } = launched
      const app = run.app
      await stubNativeDialogs(app)
      const userData = profileOf(app)
      const panel = await startAgent(run)
      const overlay = await framedOverlay(app)
      const noteCid = await cidOf(Buffer.from(NOTE))
      const sent = Buffer.from(NOTE).toString('base64')
      const added = (): number => requestsTo(node, '/orivon/add')
      const pinned = (): number => requestsTo(node, '/orivon/pin/')
      /** What the profile keeps of the modes. */
      const kept = (): unknown => {
        const file = join(userData, 'agent-modes.json')
        return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { agents: unknown }).agents : undefined
      }
      const keptNothing = (): boolean => kept() === undefined || JSON.stringify(kept()) === '[]'
      const plan = (fn: string, why: string): Record<string, unknown> => ({ steps: [{ code: 'IPFS_0_2', function: fn, why }] })
      /** The task the model is scripted to do: plan one step, call it, say it is done. A plan the person turns down ends the task, so the call is not scripted. */
      const task = async (name: string, tool: string, args: Record<string, unknown>, fn: string, turnedDown = false): Promise<number> => {
        await run.reset()
        await queueScripts(run, [callStep(`plan-${name}`, 'plan', plan(fn, WHY), 'Planning.'), ...(turnedDown ? [] : [callStep(`call-${name}`, tool, args, 'Doing it.')]), finalStep('Done it.')])
        const before = (await cardsOf(panel)).length
        await say(panel, `Task ${name}`)
        return before
      }
      const keepNote = async (name: string, turnedDown = false): Promise<number> => await task(name, 'IPFS_0_2__add', { bytes: sent, name: 'note.txt' }, 'add', turnedDown)
      const pinNote = async (name: string): Promise<number> => await task(name, 'IPFS_0_2__pin', { cid: noteCid }, 'pin')
      const modeIs = async (page: Page, mode: string): Promise<boolean> => await waitFor(async () => (await shownMode(page)).mode === mode, 20_000)

      // ---- 1. the frame carries the control, and the agent starts in Manual with nothing kept for it ----
      const first = await shownMode(overlay)
      check(`the browser's frame carries a mode button that names Manual, a menu button (${JSON.stringify(first)})`, first.label === 'Manual' && first.mode === 'manual' && !first.loose && first.expanded === 'false' && await overlay.locator('.sp-frame .sp-mode-button[aria-haspopup="menu"]').count() === 1)
      check('and the profile keeps no mode for the agent', keptNothing())
      const placed = await viewAt(app, AGENT_PANEL_URL)
      check('the agent\'s page sits below the frame', placed !== null && placed.visible)

      // ---- 2. the menu: four modes in the browser's words, the current one checked, Auto marked, by mouse and keyboard ----
      await overlay.locator('.sp-mode-button').click()
      await overlay.waitForSelector('.sp-mode-list:not([hidden])')
      const rows = await menuRows(overlay)
      check(`the menu lists the four modes with the browser's label and line for each (${JSON.stringify(rows.map((row) => row.label))})`, JSON.stringify(rows.map((row) => [row.id, row.label, row.line])) === JSON.stringify(AGENT_MODES.map((mode) => [mode, MODE_WORDS[mode].label, MODE_WORDS[mode].line])))
      check('Manual is the checked one, and Auto, and only Auto, is marked as the loosest, with a warning mark', rows.filter((row) => row.checked).map((row) => row.id).join() === 'manual' && rows.filter((row) => row.loose).map((row) => row.id).join() === 'auto' && rows.filter((row) => row.warns).map((row) => row.id).join() === 'auto')
      check('the button says it is expanded and the focus is in the menu', (await shownMode(overlay)).expanded === 'true' && await focusInMenu(overlay))
      check('the agent\'s page steps aside so the menu is not hidden behind it', await waitFor(async () => (await viewAt(app, AGENT_PANEL_URL)) === null, 20_000))
      await overlay.keyboard.press('ArrowDown')
      check('Down moves to Edit automatically', (await menuRows(overlay)).find((row) => row.active)?.id === 'edits')
      await overlay.keyboard.press('End')
      check('End moves to Auto', (await menuRows(overlay)).find((row) => row.active)?.id === 'auto')
      await overlay.keyboard.press('Home')
      check('Home moves back to Manual', (await menuRows(overlay)).find((row) => row.active)?.id === 'manual')
      await overlay.keyboard.press('Escape')
      check('Escape closes the menu, returns the focus to the button and changes nothing', !(await menuOpen(overlay)) && await focusOnButton(overlay) && (await shownMode(overlay)).mode === 'manual' && keptNothing())
      check('and the agent\'s page is back in place', await waitFor(async () => (await viewAt(app, AGENT_PANEL_URL))?.visible === true, 20_000))
      await overlay.locator('.sp-mode-button').click()
      await overlay.waitForSelector('.sp-mode-list:not([hidden])')
      await overlay.locator('.sp-mode-button').click()
      check('a second press on the button closes the menu', !(await menuOpen(overlay)))
      await overlay.locator('.sp-mode-button').click()
      await overlay.locator('.sp-mode-item.active').first().click()
      check('choosing the mode it is in closes the menu and changes nothing', !(await menuOpen(overlay)) && keptNothing() && await questionGone(app))

      // ---- 3. Manual asks for the plan: the contrast the next steps are read against ----
      let cards = await keepNote('manual', true)
      const manual = await planCard(app)
      check(`in Manual the plan is a card (${JSON.stringify(manual.buttons)})`, manual.title === `${AGENT_NAME} plans these steps` && manual.buttons.join() === 'Not now,Go ahead')
      await answerQuestion(app, 'Not now')
      const declined = await newCard(panel, cards, 'done')
      check(`Not now ends the task with nothing done (${declined?.heading ?? ''}) and nothing was kept`, declined?.heading === 'Nothing done after 2 steps: you said no' && added() === 0)

      // ---- 4. Auto asked the first time, by the browser: Cancel and Escape leave the mode ----
      await pickWithMouse(overlay, 'Auto')
      const asked = await waitQuestion(app)
      await asked.waitForSelector('.q:not(.arming)')
      const said = await readQuestion(asked)
      check(`the browser asks first, in its own words, naming the agent (${said.title})`, said.title === `Turn on Auto for ${AGENT_NAME}?` && said.warning && said.buttons.join() === 'Cancel,Turn on Auto')
      check(`it says what goes ahead, what a page can do with that, what still asks and where to switch it back (${JSON.stringify([said.message, said.detail])})`,
        said.message === `In Auto, ${AGENT_NAME} goes ahead with no question when it changes something, reads a website, publishes, or reads an address it wrote itself.` &&
        said.detail.includes('A page it reads can steer it into sending what it knows or publishing') && said.detail.includes("The browser runs no check of what is published: a check before publishing is the publishing integration's own, if it runs one") && said.detail.includes('Signing with your Account and paying still ask you each time') && said.detail.includes('switch it back from the panel at any time'))
      check('and until the person answers, the frame still says Manual and the profile keeps nothing', (await shownMode(overlay)).mode === 'manual' && keptNothing())
      await answerQuestion(app, 'Cancel')
      check('Cancel leaves the agent in Manual and keeps nothing', await waitFor(async () => await questionGone(app), 20_000) && (await shownMode(overlay)).mode === 'manual' && keptNothing())
      await pickWithKeyboard(overlay, 'Auto')
      const again = await waitQuestion(app)
      await again.waitForSelector('.q:not(.arming)')
      check('a cancel is not a yes, so the question is asked again', (await readQuestion(again)).title === `Turn on Auto for ${AGENT_NAME}?`)
      // The page closes as Escape answers it, so the press itself may report the closed page.
      await again.keyboard.press('Escape').catch(() => undefined)
      check('Escape answers it as Cancel: the agent stays in Manual', await waitFor(async () => await questionGone(app), 20_000) && (await shownMode(overlay)).mode === 'manual' && keptNothing())

      // ---- 5. Edit automatically, picked with the keyboard: a change that stays on this computer goes with no card and no sheet ----
      await pickWithKeyboard(overlay, 'Edit automatically')
      check('the frame names Edit automatically once main has saved it', await modeIs(overlay, 'edits') && (await shownMode(overlay)).label === 'Edit automatically')
      check(`the profile keeps the mode for the agent, with no yes to Auto (${JSON.stringify(kept())})`, JSON.stringify(kept()) === JSON.stringify([{ principal: AGENT_PRINCIPAL, mode: 'edits', autoAccepted: false }]))
      check('and the menu closed and the page of the agent is back in place', !(await menuOpen(overlay)) && await waitFor(async () => (await viewAt(app, AGENT_PANEL_URL))?.visible === true, 20_000))
      cards = await keepNote('edits')
      const kept1 = await newCard(panel, cards, 'done')
      check(`the same task now goes with no card and no sheet, and the note is kept (${kept1?.heading ?? ''})`, kept1?.heading === 'Done in 3 steps' && added() === 1 && await questionGone(app) && await confirmGone(app))

      // ---- 6. Auto: the question once, a yes turns it on and is kept, and a change that leaves this computer goes with no question ----
      await pickWithMouse(overlay, 'Auto')
      await answerQuestion(app, 'Turn on Auto')
      check('Turn on Auto puts the agent in Auto, shown in the warning tone with its label kept in the button', await modeIs(overlay, 'auto') && (await shownMode(overlay)).label === 'Auto' && (await shownMode(overlay)).loose)
      check(`the profile keeps Auto and the person's yes (${JSON.stringify(kept())})`, JSON.stringify(kept()) === JSON.stringify([{ principal: AGENT_PRINCIPAL, mode: 'auto', autoAccepted: true }]))
      cards = await pinNote('auto')
      const pin = await newCard(panel, cards, 'done')
      check(`a pin, which leaves this computer, goes with no card and no sheet (${pin?.heading ?? ''})`, pin?.heading === 'Done in 3 steps' && pinned() === 1 && await questionGone(app) && await confirmGone(app))
      await pickWithMouse(overlay, 'Manual')
      check('Manual is set at once, with no question', await modeIs(overlay, 'manual') && await questionGone(app))
      await pickWithMouse(overlay, 'Auto')
      check('Auto again is not asked a second time: the person said yes for this agent', await modeIs(overlay, 'auto') && await questionGone(app))
      await delay(ABSENCE_SETTLE_MS)
      check('and still no question after it settled', await questionGone(app) && (await shownMode(overlay)).mode === 'auto')

      // ---- 7. every window's frame follows a change made in another ----
      await runCommand(run.chrome, 'window.new')
      expect(await waitFor(async () => { try { await sidePanel(app, 1); return true } catch { return false } }, 30_000)).toBe(true)
      await toggleAgent(app, 1)
      expect(await waitFor(() => sidePanelPages(app).length === 2, 30_000)).toBe(true)
      const second = sidePanelPages(app).at(-1) as Page
      await second.waitForSelector('.sp-frame:not([hidden])')
      expect(await waitFor(async () => (await shownMode(second)).mode === 'auto', 30_000)).toBe(true)
      check('a window opened later shows the mode the agent is in now', (await shownMode(second)).label === 'Auto')
      await pickWithMouse(second, 'Plan')
      check('Plan, picked in the second window, is shown by the first window\'s frame too', await modeIs(overlay, 'plan') && (await shownMode(overlay)).label === 'Plan' && !(await shownMode(overlay)).loose)
      check('and the profile keeps it', (kept() as Array<{ mode: string }>)[0]?.mode === 'plan')

      // ---- 8. the Plan card's Go ahead moves the agent, and every window's frame follows ----
      await run.reset()
      await queueScripts(run, [callStep('plan-card', 'plan', plan('add', WHY), 'Planning.'), finalStep('Planned.')])
      cards = (await cardsOf(panel)).length
      await say(panel, 'Plan the note')
      const planning = await planCard(app)
      check(`in Plan the card ends the plan with three presses (${JSON.stringify(planning.buttons)})`, planning.buttons.join() === 'Keep planning,Go ahead, ask each change,Go ahead, edit automatically')
      await answerQuestion(app, 'Go ahead, edit automatically')
      check('Go ahead, edit automatically moves the agent, and both windows\' frames say so', await modeIs(overlay, 'edits') && await modeIs(second, 'edits') && (await shownMode(second)).label === 'Edit automatically')
      await newCard(panel, cards, 'done')
      check(`the profile keeps Edit automatically, and the yes to Auto it already had (${JSON.stringify(kept())})`, JSON.stringify(kept()) === JSON.stringify([{ principal: AGENT_PRINCIPAL, mode: 'edits', autoAccepted: true }]))

      // ---- 9. the request is the panel's own: the agent's page has no way to send it, and the overlay refuses a mode its frame does not offer ----
      const reach = await panel.evaluate(() => ({
        overlay: typeof (window as unknown as { orivonOverlay?: unknown }).orivonOverlay,
        bridge: Object.keys((window as unknown as { orivonAgentPanel?: object }).orivonAgentPanel ?? {}).join()
      }))
      check(`the agent's own page has no overlay bridge, and the one it has can only save a folder (${JSON.stringify(reach)})`, reach.overlay === 'undefined' && reach.bridge === 'saveFolder')
      const odd = await overlay.evaluate(async () => {
        const bridge = (window as unknown as { orivonOverlay: { request: (command: unknown) => Promise<unknown> } }).orivonOverlay
        const sent: unknown[] = []
        for (const mode of ['bypass', 'Auto', ' auto', '', 4, null, ['auto'], 'constructor']) sent.push(await bridge.request({ type: 'guest', action: 'mode', mode }))
        sent.push(await bridge.request({ type: 'guest', action: 'mode' }))
        return sent
      })
      await delay(ABSENCE_SETTLE_MS)
      check(`a mode the frame does not offer is dropped by main: nothing answers, nothing is asked, the mode stays (${JSON.stringify(odd)})`, odd.every((answer) => answer === undefined || answer === null) && await questionGone(app) && (await shownMode(overlay)).mode === 'edits' && (kept() as Array<{ mode: string }>)[0]?.mode === 'edits')

      // ---- 10. the report counts the changes by where they came from and holds no more ----
      const report = await reportedAgent(app, run.chrome)
      const stated = report as unknown as { modes?: Array<{ id: string, mode: string }>, asks?: { modeChanges?: Record<string, number> } }
      check(`the report states the agent's mode and counts the changes by origin: five from the frame, one from the Plan card (${JSON.stringify([stated.modes, stated.asks?.modeChanges])})`,
        JSON.stringify(stated.modes) === JSON.stringify([{ id: 'agent', mode: 'edits' }]) && JSON.stringify(stated.asks?.modeChanges) === JSON.stringify({ frame: 5, 'plan-card': 1 }))
      const preview = JSON.stringify(report)
      check('and it names no principal, no address and no word of the task', !preview.includes(AGENT_PRINCIPAL) && !preview.includes(noteCid) && !holdsAgentWords(preview))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      expect(await lastAnswer(panel)).toBe('Planned.')
    } finally {
      await launched?.close()
    }
  })
}, TEST_TIMEOUT_MS)
