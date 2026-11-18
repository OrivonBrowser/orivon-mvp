// Visual QA of the panel of the AI agent that comes with the browser: the question that asks what it may use when its panel first opens (its list
// of rows at the top and scrolled to the end), the empty chat once the person has allowed it, a conversation whose answer was written by the
// scripted model, the list of kept conversations, and the entry after its data was deleted, each in light and in dark, audited, compared with
// a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { AGENT_NAME } from '../../src/builtin-agent/declaration.js'
import { waitOverlay } from '../support/auth-support.js'
import { runPhase } from '../support/e2e-helpers.js'
import { entryPath, openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, panelFits, readAmounts, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { windowGeometry } from '../support/qa-evidence.mjs'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { framedOverlay, panelPage, toggleAgent } from '../integrations/ai-agent-panel-support.js'
import { AGENT_PANEL_URL, AGENT_ROW, connected, lastAnswer, pressAgentSwitch, say } from '../integrations/builtin-agent-support.js'
import { rowsOf } from '../integrations/builtin-agent-codes-support.js'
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
/** The words after the stamp on a conversation's line: they are fixed, and compared. */
const AFTER_STAMP = / - 2 messages$/

/**
 * The date and time a conversation was last changed, which differs on every run: its box in the picture of the window with a margin around it, and the words
 * of the line it stands in. Only the stamp is left out of the comparison, never the words after it. The box is read from the line as it is drawn, so a change of
 * layout above or beside it cannot uncover the stamp or leave the mask over something else.
 */
async function stampOfConversation (app: ElectronApplication, panel: Page): Promise<{ words: string, mask: Rect | null }> {
  const view = (await windowGeometry(app))[0]?.views.find((candidate) => candidate.visible && candidate.url === panel.url())
  if (view === undefined) throw new Error('the agent\'s page is not in the window')
  const line = await panel.evaluate(() => {
    const node = document.querySelector('#conversations .when')?.firstChild
    const words = node?.textContent ?? ''
    const end = words.lastIndexOf(' - ')
    if (node === undefined || node === null || node.nodeType !== Node.TEXT_NODE || end <= 0) return { words, box: null }
    const stamp = document.createRange()
    stamp.setStart(node, 0)
    stamp.setEnd(node, end)
    const { x, y, width, height } = stamp.getBoundingClientRect()
    return { words, box: { x, y, width, height } }
  })
  return {
    words: line.words,
    mask: line.box === null ? null : { x: Math.floor(view.bounds.x + line.box.x) - 3, y: Math.floor(view.bounds.y + line.box.y) - 3, width: Math.ceil(line.box.width) + 6, height: Math.ceil(line.box.height) + 6 }
  }
}

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

for (const scheme of SCHEMES) {
  it(`the panel of the agent that comes with the browser asks before it starts, shows an empty chat, a streamed answer, the kept conversations and the notice after its data was deleted (${scheme})`, async () => {
    let run: ModelRun | undefined
    try {
      run = await launchModels({ scheme })
      const { app, chrome } = run
      await stubNativeDialogs(app)
      await runPhase('visual states of the built-in AI agent panel', async (check) => {
        await pressAgentSwitch(app, chrome)
        await toggleAgent(app)
        const asked = await waitQuestion(app)
        await asked.waitForSelector('.q:not(.arming)')
        const question = await readQuestion(asked)
        check(`the question names ${AGENT_NAME} and has a row for the AI model it asks to use`, question.title.includes(AGENT_NAME) && question.choices.some((row) => row.includes('your AI model')), JSON.stringify(question))
        check('the limit box of the AI model row starts empty, with the words that say an empty box is no limit', JSON.stringify((await readAmounts(asked)).map((amount) => [amount.before, amount.value, amount.after])) === JSON.stringify([['Up to', '', 'tokens a day (empty means no limit)']]), JSON.stringify(await readAmounts(asked)))
        const fit = await panelFits(asked)
        check('the card sits inside its view, uncut and unscrolled; its list of rows scrolls inside it', fit.fits, fit.detail)
        const rows = (await rowsOf(asked)).map((row) => row.text)
        check(`the list has a row for each group of the standards the agent may use, from reading web pages to publishing to Swarm (${rows.length} rows)`, rows.some((text) => text.includes('Read web pages as text')) && rows.some((text) => text.includes('Publish files to Swarm')))
        check('and it scrolls inside the card', await asked.evaluate(() => { const el = document.querySelector('.q-choice-list'); return el !== null && el.scrollHeight > el.clientHeight }))
        await state(check, app, `builtin-agent-question-codes-${scheme}`, {
          expected: `Settings is open on Integrations, with the side panel open at the right under the header "AI agent" and the single line "Starting ${AGENT_NAME}..." in its body. Hanging under the address pill at the left is a question card titled "Let ${AGENT_NAME} use what you allow?". Its bold message says the agent comes with Orivon, has no network of its own, that a row that only reads starts on and each that writes, changes a name or publishes starts off until it is turned on, here or later in the agent's entry under Integrations in Settings, and that it can use nothing until something is allowed; a grey line reads "Web3 Score: Not rated"; then a list of rows that scrolls inside the card, with a thin scroll bar at its right edge, showing its first rows: "AI agent: acts for you through the standards you let it use" with a red "High" chip and a grey "Required", and "Can send what it sees out through your AI model" with a yellow "Medium" chip, a grey "Required", the code LLM_0_1, the words "Use your AI model", the models that answer it and a line "Up to", an empty box that shows the grey words "No limit", and "tokens a day (empty means no limit)" that the list cuts at its bottom edge; a red line says to press Allow twice; the buttons "Not now" and "Allow" close the card, "Allow" filled. The card itself is not cut or scrolled and the dim text is readable in this colour scheme.`,
          action: 'Turned AI agents on and opened the agent of the side panel for the first time.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })

        await asked.evaluate(() => { const el = document.querySelector('.q-choice-list'); if (el !== null) el.scrollTop = el.scrollHeight })
        check('the list scrolls to its last row', await asked.evaluate(() => { const el = document.querySelector('.q-choice-list'); return el !== null && el.scrollTop + el.clientHeight >= el.scrollHeight - 1 }))
        await state(check, app, `builtin-agent-question-codes-end-${scheme}`, {
          expected: `The same question card, its list of rows scrolled to the end: the scroll bar at the right of the list is at its bottom and its last two rows are shown, each with a risk chip, a switch and the code SWARM_0_2 with the words that say which node answers it: "Read files from Swarm" with a grey "Low" chip and a blue switch that is on, and "Can send data out through Swarm (upload a folder, update a feed)" over "Publish files to Swarm" with a red "High" chip and a grey switch that is off. The row above them is cut by the top edge of the list. The red line, "Not now" and "Allow" are in place under the list, the card itself is not cut and the dim text is readable in this colour scheme.`,
          action: 'Scrolled the list of the first question to its last row.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })

        await answerQuestion(app, 'Allow')
        const panel = await panelPage(app, AGENT_PANEL_URL)
        check('the panel connects to its hidden page', await connected(panel))
        const frame = await framedOverlay(app)
        check(`the browser's frame names the agent and says it is built in (${(await frame.locator('.sp-frame-site').textContent()) ?? ''})`, (await frame.locator('.sp-frame-name').textContent()) === AGENT_NAME && (await frame.locator('.sp-frame-site').textContent()) === 'Built in')
        await state(check, app, `builtin-agent-panel-empty-codes-${scheme}`, {
          expected: `The side panel is open at the right of the window with "AI agent" in its header. Directly under the header a strip drawn by the browser holds "${AGENT_NAME}" in bold with "Built in" dimmer beside it and, at its right, a small outlined mode button reading "Manual" with a chevron, an icon button for Full view (a square with corner brackets) and a red-outlined "Stop". Under the strip the agent's page fills the panel: the heading "Ask the agent" with four buttons, "Record", "Files", "Conversations" and "New", under it; a dim line that says to write a message, that the agent asks the AI model you connected and answers here, that it uses only what you allowed it and that it asks you before it writes, spends or acts as you; and at the bottom a text box with the hint "Write a message" above a filled "Send" button. No "Stop" button of the page is shown and no error line. The strip and the page do not overlap and nothing is cut.`,
          action: 'Answered Allow on the first question; the panel opened with no conversation.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })

        await run!.reset()
        await say(panel, 'script:plain')
        check('the scripted answer is written', await waitFor(async () => (await lastAnswer(panel)) === 'Hello, world' && !(await panel.locator('#stop').isVisible()), 30_000))
        await state(check, app, `builtin-agent-panel-answer-${scheme}`, {
          expected: `The agent's page under the browser's strip shows the conversation: a message of the person with the words "script:plain" in an outlined bubble, and under it the agent's answer "Hello, world" in a shaded bubble with a small dim label naming the agent. The text box below is empty and the "Send" button is filled; no "Stop" button of the page is shown. The dim line that explained what to write is gone. Nothing overlaps and nothing is cut.`,
          action: 'Sent "script:plain" to the scripted model and waited for its answer.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })

        await panel.locator('#history').click()
        check('the list names the conversation by its first words', await waitFor(async () => await panel.locator('#conversations li').count() === 1 && ((await panel.locator('#conversations .title').first().textContent()) ?? '') === 'script:plain', 20_000))
        check('and says how much is kept against what may be kept', await waitFor(async () => ((await panel.locator('#usage').textContent()) ?? '').includes('conversations'), 20_000))
        await prepareWindow(app)
        const stamp = await stampOfConversation(app, panel)
        check('the line under the title ends with " - 2 messages" after the stamp, and the stamp alone is masked', AFTER_STAMP.test(stamp.words) && stamp.mask !== null, JSON.stringify(stamp))
        await state(check, app, `builtin-agent-panel-history-${scheme}`, {
          expected: `The agent's page under the browser's strip shows the list of kept conversations: one outlined row whose title reads "script:plain" and, under it, a dimmer line with when it was last changed and "2 messages", and a "Delete" button at its right; under the list, at the bottom, a dim line that reads "1 of 40 conversations, 208 B of 4 MiB". The chat box is not shown. Beside the heading the buttons are "Record", "Files", "Back" and "New". Nothing overlaps and nothing is cut.`,
          action: 'Pressed Conversations in the agent\'s page.',
          pointer: 'keep',
          ignore: stamp.mask === null ? [FIXTURE_ADDRESS] : [FIXTURE_ADDRESS, stamp.mask]
        })

        const detail = await openIntegrations(app, chrome, entryPath(AGENT_ROW))
        check('its entry states the day\'s use with no limit and an empty box', /^[\d,]+ tokens used today \(no limit\)$/.test((await detail.locator('#section-budgets li.budget .budget-use').textContent()) ?? '') && await detail.locator('#section-budgets .budget-input').inputValue() === '', String(await detail.locator('#section-budgets li.budget .budget-use').textContent()))
        await detail.getByRole('button', { name: 'Delete its data' }).click()
        await detail.getByRole('button', { name: 'Press again to delete its data' }).click()
        const overlay = await waitOverlay(app, 'side-panel')
        await overlay.waitForSelector('.sp-notice:not([hidden])')
        check('the entry says what the agent kept was deleted', await waitFor(async () => ((await overlay.locator('.sp-notice-text').textContent()) ?? '').includes('was deleted'), 20_000))
        const groups = await detail.locator('#section-uses .entry-group').evaluateAll((items) => Object.fromEntries(items.map((item) => {
          const input = item.querySelector<HTMLInputElement>('.switch input')
          return [item.querySelector('.entry-group-words > span')?.textContent ?? '', `${item.querySelector('.risk-chip')?.textContent ?? ''} ${input === null ? item.querySelector('.badge')?.textContent ?? '' : input.checked ? 'on' : 'off'}`]
        })))
        check('each group of each code is a line under its use, with its risk and a switch that is on only for the groups that read, and the model\'s group is a label', groups['Use your AI model'] === 'Medium Required' && groups['Read files from IPFS'] === 'Low on' && groups['Keep files on this computer through IPFS'] === 'Medium off' && groups['Publish files from this computer to the IPFS network'] === 'Medium off' && groups['Read files from Swarm'] === 'Low on' && groups['Publish files to Swarm'] === 'High off', JSON.stringify(groups))
        await state(check, app, `builtin-agent-panel-deleted-codes-${scheme}`, {
          expected: `The window shows orivon://settings/integrations on the entry of "${AGENT_NAME}", scrolled to its end, so that the top of the list of what it uses from the browser is above the window: one row for each of the AI model ("AI model (respond) · answered by Scripted model A" with a "Change" link), web page reading ("no provider yet"), names, IPFS and Swarm, each of the last three naming only the groups the first question left on ("Names (resolve)", "IPFS (read, preview)", "Swarm (read)"), each of the last four with a grey "Optional" chip and a dim line of what it does, and, under the dim line of each code, indented a little, one line for each of its groups in the code's own words: the words, a chip for the group's risk and a switch at the right end. The AI model's one group, "Use your AI model" with a "Medium" chip, has a grey "Required" label in place of a switch. The switches are on for the groups that only read and off for the rest: under IPFS "Read files from IPFS" (Low, on), "Keep files on this computer through IPFS" (Medium, off), "Show you a preview of a site it keeps on this computer" (Low, on), "Publish files from this computer to the IPFS network" (Medium, off) and "Keep a lasting IPFS address for your site" (Medium, off); under Swarm "Read files from Swarm" (Low, on) and "Publish files to Swarm" (a red "High" chip, off). A switch that is on has a blue track and its knob at the right, one that is off a grey track and its knob at the left; the line "Daily limits" over a card for the AI model with a count of tokens and "tokens used today (no limit)", the words "Up to", an empty box that shows the grey words "No limit", the words "tokens a day (empty means no limit)" and a faded "Set" button; "Updates" (which reads "Ships with Orivon", not a version or a date), "Private windows" and the red-outlined button "Delete its data". Beside it the side panel is open at the right with "AI agent" in its header and no strip with a name or Stop. In the panel's body a sentence says that what "${AGENT_NAME}" kept was deleted and that what it was doing has ended, and that it starts again, fresh, when opened; one link-style button reads "Start it again". The agent's page is gone. Nothing is cut or overlaps.`,
          action: 'Pressed Delete its data twice on the agent\'s page of orivon://settings/integrations.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await detail.locator('#section-uses').evaluate((section) => { section.scrollIntoView({ block: 'start' }) })
        await state(check, app, `builtin-agent-entry-uses-${scheme}`, {
          expected: `The window shows orivon://settings/integrations on the entry of "${AGENT_NAME}", its content column scrolled so that the heading "Uses from your browser" is at the top of the pane, with the side panel open at the right as before. One boxed list holds five rows divided by thin lines: each a line of words with its code's name and who answers it, a dim line of what it does, and under that, indented a little, one line for each of its groups in the code's own words with a chip for its risk and a control at the right end. "AI model (respond) \u00b7 answered by Scripted model A" with a "Change" link has the one line "Use your AI model" with a yellow "Medium" chip and a small grey "Required" label in place of a switch. "Web page reading (read) \u00b7 answered by Orivon" has "Read web pages as text" (Medium, switch on). "Names (resolve) \u00b7 answered by Orivon\'s ENS resolver" has "Look up names such as bisq.eth and what they point to" (grey "Low", switch on) and "Change where your names point" (a red "High" chip, switch off). "IPFS (read, preview) \u00b7 answered by Orivon\'s IPFS node" has five lines: "Read files from IPFS" (Low, on), "Keep files on this computer through IPFS" (Medium, off), "Show you a preview of a site it keeps on this computer" (Low, on), "Publish files from this computer to the IPFS network" (Medium, off) and "Keep a lasting IPFS address for your site" (Medium, off). "Swarm (read) \u00b7 answered by Orivon\'s Swarm node" has "Read files from Swarm" (Low, on) and "Publish files to Swarm" (High, off). Each of the last four rows has a small grey "Optional" chip at the right end of its first line. A switch that is on has a blue track and its knob at the right, one that is off a grey track and its knob at the left, so the two are told apart by more than colour. The heading "Daily limits" begins at the foot of the window. Nothing overlaps or is cut at a side, the chips and the dim text are readable in this colour scheme, and no row is lit as if the pointer were on it.`,
          action: 'Scrolled the agent\'s page of orivon://settings/integrations so that "Uses from your browser" starts at the top of the pane.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await run?.close().catch(() => {})
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
