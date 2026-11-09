// Visual QA of what an AI agent's plan and writes put to the person: the plan card for a plan, the card for a call outside the plan, and the
// confirmation of one call with the agent's reason apart from the facts, with and without a reason, in light and in dark, audited, compared with
// a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import { planCardSpec } from '../../src/main/agent-floor/plan-card.js'
import type { PlanCard } from '../../src/main/agent-floor/plan-card.js'
import type { ConfirmSpec } from '../../src/main/shell/confirm-sheet/confirm-spec.js'
import { askConfirm, finishConfirm, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { closeElectron, assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { runPhase } from '../support/e2e-helpers.js'
import { captureState, checkState, prepareWindow, type Rect } from '../support/qa-visual.js'
import { popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { answerQuestion, askDevQuestion, devQuestionResults, noNativeDialogs, panelFits, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

const servers: FixtureServer[] = []
afterAll(async () => {
  for (const server of servers) await server.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The address text of the fixture page: its port changes on every run. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }

const PAGE = `<!doctype html><meta charset="utf-8"><title>Notes</title>
<body style="margin:0;font:16px sans-serif;background:#f4f1ea;color:#222"><h1 style="padding:24px">Notes</h1><p style="padding:0 24px">Your notes appear here.</p>
<div style="margin:24px;padding:24px;background:#fff;border:1px solid #ccc;width:420px">Shopping list, 4 items</div></body>`

const PLAN: PlanCard = {
  agent: 'Notes helper',
  changed: false,
  steps: [
    { words: 'Keep files on this computer through IPFS', fn: 'add', why: 'Save the notes you asked me to keep.', asks: true },
    { words: 'Read files from IPFS', fn: 'get', why: 'Read the notes back to check them.', asks: false },
    { words: 'Keep files on this computer through IPFS', fn: 'pin', why: '', asks: true }
  ]
}
const CHANGED: PlanCard = {
  agent: 'Notes helper',
  changed: true,
  steps: [{ words: 'Keep files on this computer through IPFS', fn: 'unpin', why: '', asks: true, added: true }]
}

const CONFIRM: ConfirmSpec = {
  asker: { kind: 'internal', label: 'AI agent: Notes helper' },
  verb: 'keep files on this computer through IPFS',
  code: 'IPFS_0_1',
  facts: {
    headline: 'Add 24 bytes to IPFS',
    rows: [{ label: 'Pinned', value: 'Yes, on this computer' }, { label: 'Content', value: 'Shopping list: milk, eggs, bread, tea', payload: true }],
    chips: []
  },
  operationScore: 'not rated',
  risk: 'low',
  body: { kind: 'shell' },
  confirmLabel: 'Allow',
  agentWords: 'Saving the shopping list you asked me to keep.'
}

const PLAN_EXPECTED = 'A question panel under the address pill with no origin line. Its bold title reads "Notes helper plans these steps". Under it, in the warning colour and bold, the sentence "These are the steps it plans. You are asked again before each step that changes something. The agent\'s reasons below are its own words, not the browser\'s." Then two short lines, "Agent: Notes helper" and "Steps: 3, and 2 of them ask you each time". Then a list in small grey text of three numbered steps in the words of their group: "1. Keep files on this computer through IPFS (add), asks you each time" with "The agent says: "Save the notes you asked me to keep."" under it, "2. Read files from IPFS (get)" with "The agent says: "Read the notes back to check them."", and "3. Keep files on this computer through IPFS (pin), asks you each time" with "The agent gave no reason.". At the right of the card two buttons, an outlined "Not now" holding the focus ring and an accent-coloured "Go ahead". Nothing is cut off and the text wraps inside the card.'
const CHANGED_EXPECTED = 'A question panel under the address pill with the bold title "Notes helper wants to do something outside its plan". Under it, in the warning colour and bold, the sentence "This call is not in the plan you accepted. Go ahead adds it, and you are asked again before it happens. The agent\'s reasons below are its own words, not the browser\'s." Then "Agent: Notes helper" and "Steps: 1, and it asks you each time", and one grey step "1. Keep files on this computer through IPFS (unpin), asks you each time, not in the plan before" with "The agent gave no reason." under it. An outlined "Not now" holding the focus ring and an accent-coloured "Go ahead" at the right. Nothing is cut off.'
const CONFIRM_EXPECTED = 'The page "Notes" is dimmed under a translucent wash that stops at the address bar and the tab strip. On it one sheet centred in the tab area. Header: the bold line "AI agent: Notes helper" (no letter mark and no score badge), under it "asks you to keep files on this computer through IPFS", and at the right "Operation not rated". The framed facts strip has a thin dark stripe on its left edge and holds the bold headline "Add 24 bytes to IPFS" with a grey "Low risk" pill, then a dashed box captioned "FROM THE REQUEST" with the monospace rows "Pinned  Yes, on this computer" and "Content  Shopping list: milk, eggs, bread, tea". Under it, still inside the strip and apart from the dashed box, a second box with a solid thin border captioned "THE AI AGENT SAYS (ITS WORDS, NOT THE BROWSER\'S)" and holding, in italics, "Saving the shopping list you asked me to keep.". A "Details" block reads "Asked by AI agent: Notes helper" and "Through IPFS_0_1". The footer has "Only Reject and Allow here answer" and two buttons, an outlined "Reject" and an accent-coloured "Allow". Nothing overlaps or is cut off.'
const NO_REASON_EXPECTED = 'The same sheet as with a reason, except that the agent\'s box, under the same caption, holds in italics "The agent gave no reason." in place of a sentence. Nothing else differs.'

for (const scheme of SCHEMES) {
  it(`the plan card, the card for a call outside the plan and the agent's confirmation look right (${scheme})`, async () => {
    const server = await startServer((_request, response) => { html(response, PAGE) })
    servers.push(server)
    const { app, chrome } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await visit(app, chrome, `${server.origin}/`)
      await runPhase('visual states of an AI agent\'s plan card and confirmation', async (check) => {
        const cards: Array<{ name: string, card: PlanCard, expected: string, action: string, title: string }> = [
          { name: `ai-agent-plan-card-${scheme}`, card: PLAN, expected: PLAN_EXPECTED, action: 'Put the plan card of an AI agent with three steps to the person, through the test hook, and waited out the guard of Go ahead.', title: 'Notes helper plans these steps' },
          { name: `ai-agent-plan-changed-card-${scheme}`, card: CHANGED, expected: CHANGED_EXPECTED, action: 'Put the card of a call outside the accepted plan to the person, through the test hook.', title: 'Notes helper wants to do something outside its plan' }
        ]
        for (const shape of cards) {
          await askDevQuestion(app, planCardSpec(shape.card))
          const panel = await waitQuestion(app)
          await panel.waitForSelector('.q:not(.arming)', { timeout: 20_000 }).catch(() => {})
          const said = await readQuestion(panel)
          check(`${shape.name}: the card names the agent and offers Not now and Go ahead`, said.title === shape.title && said.buttons.join('|') === 'Not now|Go ahead', JSON.stringify(said))
          const fit = await panelFits(panel)
          check(`${shape.name}: the card sits inside its view, uncut`, fit.fits, fit.detail)
          await prepareWindow(app)
          checkState(check, await captureState(app, shape.name, {
            expected: shape.expected,
            action: shape.action,
            audit: { pages: [panel], verticalScroll: 'forbid' },
            ignore: [FIXTURE_ADDRESS]
          }))
          const before = (await devQuestionResults(app)).length
          await answerQuestion(app, 'Not now')
          check(`${shape.name}: Not now answers the card`, await waitFor(async () => (await devQuestionResults(app)).length === before + 1))
        }
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)

        const sheets: Array<{ name: string, spec: ConfirmSpec, expected: string, reason: string }> = [
          { name: `ai-agent-confirm-sheet-${scheme}`, spec: CONFIRM, expected: CONFIRM_EXPECTED, reason: 'Saving the shopping list you asked me to keep.' },
          { name: `ai-agent-confirm-sheet-no-reason-${scheme}`, spec: { ...CONFIRM, agentWords: '' }, expected: NO_REASON_EXPECTED, reason: '' }
        ]
        for (const shape of sheets) {
          const n = await askConfirm(app, shape.spec)
          const sheet = await waitConfirm(app)
          check(`${shape.name}: the sheet and its wash are on screen`, await waitFor(async () => await popoverShown(app, 'overlay=confirm-cover')) && (await readConfirm(sheet)).headline.length > 0)
          const agentBox = (await sheet.locator('.cs-agent').textContent()) ?? ''
          check(`${shape.name}: the agent's words sit in their own box under a caption that says they are the agent's`, agentBox.includes('The AI agent says') && agentBox.includes(shape.reason === '' ? 'The agent gave no reason.' : shape.reason), agentBox)
          await prepareWindow(app)
          checkState(check, await captureState(app, shape.name, {
            expected: shape.expected,
            action: 'Put the confirmation of one call of an AI agent to the person, with and without the reason the agent gave, then waited out the sheet\'s guard.',
            audit: { pages: [sheet], verticalScroll: 'forbid' },
            ignore: [FIXTURE_ADDRESS]
          }))
          await finishConfirm(app, n)
          check(`${shape.name}: the sheet and its wash are gone`, await waitFor(async () => !(await popoverShown(app, 'overlay=confirm-sheet')) && !(await popoverShown(app, 'overlay=confirm-cover'))))
        }
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}
