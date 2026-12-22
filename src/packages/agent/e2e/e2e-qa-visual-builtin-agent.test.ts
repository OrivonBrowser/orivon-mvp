// Visual QA of the panel of the AI agent that comes with the browser: the question that asks what it may use when its panel first opens (its list
// of rows at the top and scrolled to the end), the empty chat once the person has allowed it, a conversation whose answer was written by the
// scripted model, the list of kept conversations, and the entry after its data was deleted, each in light and in dark, audited, compared with
// a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { AGENT_NAME } from '../integration/declaration.js'
import { waitOverlay } from '../../../../test/support/auth-support.js'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { entryPath, openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, panelFits, readAmounts, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { windowGeometry } from '../../../../test/support/qa-evidence.mjs'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../../../../test/support/qa-visual.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { framedOverlay, panelPage, toggleAgent } from '../../../../test/integrations/ai-agent-panel-support.js'
import { AGENT_PANEL_URL, AGENT_ROW, connected, lastAnswer, pressAgentSwitch, say } from './builtin-agent-support.js'
import { rowsOf } from './builtin-agent-codes-support.js'
import { launchModels } from '../../../../test/integrations/model-support.js'
import type { ModelRun } from '../../../../test/integrations/model-support.js'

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
          expected: `The same question card, its list of rows scrolled to the end: the scroll bar at the right of the list is at its bottom and its last two rows are shown, each with a risk chip, a switch and the code SWARM_0_4 with the words that say which node answers it: "Read files from Swarm" with a grey "Low" chip and a blue switch that is on, and "Can send data out through Swarm (upload a folder, update a feed)" over "Publish files to Swarm" with a red "High" chip and a grey switch that is off. The row above them is cut by the top edge of the list. The red line, "Not now" and "Allow" are in place under the list, the card itself is not cut and the dim text is readable in this colour scheme.`,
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
        check('its entry states the day\'s use with no limit and an empty box', /^[\d,]+ tokens used today \(no limit\)$/.test((await detail.locator('#section-uses li.budget .budget-use').textContent()) ?? '') && await detail.locator('#section-uses .budget-input').inputValue() === '', String(await detail.locator('#section-uses li.budget .budget-use').textContent()))
        await detail.getByRole('button', { name: 'Delete its data' }).click()
        await detail.getByRole('button', { name: 'Press again to delete its data' }).click()
        const overlay = await waitOverlay(app, 'side-panel')
        await overlay.waitForSelector('.sp-notice:not([hidden])')
        check('the entry says what the agent kept was deleted', await waitFor(async () => ((await overlay.locator('.sp-notice-text').textContent()) ?? '').includes('was deleted'), 20_000))
        const groups = await detail.locator('#section-uses .use-row').evaluateAll((items) => Object.fromEntries(items.map((item) => {
          const toggle = item.querySelector('.switch')
          return [item.getAttribute('title') ?? '', `${item.querySelector('.risk-chip')?.textContent ?? ''} ${toggle === null ? item.querySelector('.grant-state')?.textContent ?? '' : toggle.getAttribute('aria-checked') === 'true' ? 'on' : 'off'}`.trim()]
        })))
        check('each group of each code is a row as the popup draws a site\'s, with a risk chip only on a high group and a switch that is on only for the groups that read, and the model\'s group is a label', groups['Use your AI model'] === 'Required' && groups['Read files from IPFS'] === 'on' && groups['Keep files on this computer through IPFS'] === 'off' && groups['Publish files from this computer to the IPFS network'] === 'off' && groups['Read files from Swarm'] === 'on' && groups['Publish files to Swarm'] === 'High off', JSON.stringify(groups))
        await state(check, app, `builtin-agent-panel-deleted-codes-${scheme}`, {
          expected: `The window shows orivon://settings/integrations on the entry of "${AGENT_NAME}", scrolled to its end, so that the list of what it uses from the browser is above the window: the first thing in view is the foot of the card "Chosen for this integration", whose one rounded row, "AI model:" in dim type followed by "Browser default (Scripted model A)", has an underlined link "Change" at the right end. Under it, one under another across the narrow pane, the cards "Health" with a small green "Default" chip and a green dot with "Working" in bold, "Updates" (which reads "Ships with Orivon", not a version or a date), "Private windows" with an unchecked box, "Allow in private windows" in bold and a dim paragraph, and "Actions", whose heading stands over the button "Delete its data" across the card, outlined in red because the pointer was left on it. Beside it the side panel is open at the right with "AI agent" in its header and no strip with a name or Stop. In the panel's body a sentence says that what "${AGENT_NAME}" kept was deleted and that what it was doing has ended, and that it starts again, fresh, when opened; one link-style button reads "Start it again". The agent's page is gone. Nothing is cut or overlaps.`,
          action: 'Pressed Delete its data twice on the agent\'s page of orivon://settings/integrations.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await detail.locator('#section-uses').evaluate((section) => { section.scrollIntoView({ block: 'start' }) })
        await state(check, app, `builtin-agent-entry-uses-${scheme}`, {
          expected: `The window shows orivon://settings/integrations on the entry of "${AGENT_NAME}", its content column scrolled so that the card "Uses from your browser" starts at the top of the pane, its heading in capital letters in the condensed face, with the side panel open at the right as before; the pane is narrow, so the cards stand one under another across it. Under the heading a dim intro line reads "Switch off anything you do not want this integration to use. It can ask again.", and, in a well coloured as the site-info popup is, one rounded row stands for each group of each code, drawn as the site-info popup draws a site\'s rows: a small outline glyph at the left, the words with chips after them, the code and who answers it in dim small type under them, a dim line of what the integration uses it for under the first row of a code, and a control at the right end. "AI model (respond)" ("LLM_0_1 \u00b7 Scripted model A", reason "Asks your AI model to answer what you write.") has a small grey "Required" label in place of a switch and, under its lines, the muted line "712 tokens used today (no limit)" and a line of the muted words "Up to", an empty box that shows the grey words "No limit", "tokens a day (empty means no limit)" and a faded "Set" button. "Web page reading (read)" ("WEB_FETCH_0_1 \u00b7 Orivon") has a switch that is on; "Names (resolve)" ("NAMES_0_2 \u00b7 Orivon\'s ENS resolver") a switch that is on, and "Names (manage)" a red "High" chip after its "Optional" chip, a switch that is off and dimmer words; "IPFS (read)", "IPFS (store)" and "IPFS (preview)" ("IPFS_0_2 \u00b7 No provider yet") have switches that are on, off and on, and "IPFS (publish)", the row at the window foot, a switch that is off. Every row but the first has a small grey "Optional" chip after its words. A switch that is on has a blue track and its knob at the right, one that is off a grey track and its knob at the left, so the two are told apart by more than colour. The next rows begin below the foot of the window. Nothing overlaps or is cut at a side, the chips and the dim text are readable in this colour scheme, and no row is lit as if the pointer were on it.`,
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
