// Visual QA of what the person is shown while the AI agent that comes with the browser takes a site it built to the network: the sealed preview of the
// folder it kept, the plan card for publishing it, and the check before publishing that the browser raises when the files hold a token, each in light
// and in dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { AGENT_NAME } from '../../src/builtin-agent/declaration.js'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { noNativeDialogs, panelFits, stubNativeDialogs } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { findViewShowing, waitFor } from '../support/smoke-helpers.mjs'
import { callStep } from '../integrations/builtin-agent-codes-support.js'
import { finalStep, startAgent } from '../integrations/builtin-agent-task-support.js'
import {
  CONFIG, CONFIG_PATH, IPFS_WHY, builtFiles, describedSite, keepAndPreview, keptAs, launchJourney, planOf, sendTask, SWARM_WHY, NAME_WHY
} from '../integrations/builtin-agent-journey-support.js'
import type { Journey } from '../integrations/builtin-agent-journey-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

for (const scheme of SCHEMES) {
  it(`the preview of a site the agent kept, the plan card for publishing it and the check before publishing show what the person must read (${scheme})`, async () => {
    let journey: Journey | undefined
    try {
      journey = await launchJourney({ scheme })
      const { run } = journey
      const app = run.app
      await stubNativeDialogs(app)
      await runPhase('visual states of the AI agent publishing a site it built', async (check) => {
        const panel = await startAgent(run)
        const files = builtFiles({ [CONFIG_PATH]: CONFIG })
        const kept = await keptAs(files)
        const bytes = Object.values(files).reduce((sum, text) => sum + Buffer.byteLength(text), 0)
        await sendTask(journey!, panel, describedSite({ [CONFIG_PATH]: CONFIG }), 'Make me a small site about my garden, with the token in its config')
        await sendTask(journey!, panel, keepAndPreview(kept), 'Keep the site here and let me look at it', [
          { kind: 'question', press: 'Go ahead' }, { kind: 'confirm', press: 'Confirm' }, { kind: 'confirm', press: 'Confirm' }, { kind: 'confirm', press: 'Confirm' }
        ])
        const preview = await waitFor(() => findViewShowing(app, run.chrome, `https://${kept.cid}.ipfs.orivon/`) !== undefined, 30_000)
        check('the preview of the kept folder is open', preview)
        await findViewShowing(app, run.chrome, `https://${kept.cid}.ipfs.orivon/`)?.waitForSelector('h1')
        await state(check, app, `agent-site-preview-${scheme}`, {
          expected: `Three tabs: "New Tab", "Integrations", and the active one titled "Preview" followed by a short form of a content id (eight characters, three dots, six characters). In the address pill, left of the Web3 badge, an eye icon, the word "Preview" in bold, the same short form and the dim words "Not published". The page on the left is white (or near black in dark) and shows a heading "Garden notes" in large bold type and under it the line "Tomatoes in May, beans in June." in the page's own type. At the right is the side panel of the agent: the header "AI agent", the strip "Orivon AI agent Built in" with the mode button "Manual", the Full view icon button and the button "Stop", the heading "Ask the agent" and the buttons "Record", "Files", "Conversations" and "New". Under them the conversation scrolls inside the panel, so the task card's top is cut and a scroll bar runs at the right: the card's steps read "keep_site: done kept 3 files, ${String(bytes)} bytes" and "IPFS_0_2 previewOpen: done", then the words "The site is kept here and its preview is open." under "Step 4" and again in a shaded bubble labelled "Agent". At the bottom, the box with the hint "Write a message" above a filled "Send" button. No question card or sheet is on screen and nothing else is cut.`,
          action: 'Had the agent build a small site, keep it on this computer and open its preview, and waited for the preview tab to paint.',
          pointer: 'keep'
        })

        await sendTask(journey!, panel, [
          planOf('p2', [{ code: 'IPFS_0_2', function: 'provide', why: IPFS_WHY }, { code: 'SWARM_0_2', function: 'upload', why: SWARM_WHY }, { code: 'NAMES_0_2', function: 'setRecord', why: NAME_WHY }]),
          callStep('i1', 'IPFS_0_2__provide', { cid: kept.cid }, 'Announcing it.'),
          finalStep('I did not publish it: the check found a secret in the files.')
        ], 'Publish it and point site.eth at it', [
          {
            kind: 'question',
            press: 'Go ahead',
            meanwhile: async (sheet) => {
              check(`the plan card names ${AGENT_NAME}`, sheet.kind === 'question' && sheet.said.title === `${AGENT_NAME} plans these steps`)
              const fit = await panelFits(sheet.page)
              check('the plan card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
              await state(check, app, `agent-site-plan-${scheme}`, {
                expected: `The same window as the preview state, with a question card hanging under the address pill at the left, over the page, titled "${AGENT_NAME} plans these steps". Under the title a bold warning in the warning colour (orange-red in light, orange in dark) that begins "These are the steps it plans." and says the person is asked again before each step that changes something and that the agent's reasons are its own words, not the browser's; then "Agent: ${AGENT_NAME}" and "Steps: 3, and all of them ask you each time", then three numbered steps in the group's own words, each with "asks you each time" and the agent's reason as "The agent says": 1 "Publish files from this computer to the IPFS network (provide)" with "Publish the site you looked at to IPFS.", 2 "Publish files to Swarm (upload)" with "Publish the same site to Swarm.", 3 "Change where your names point (setRecord)" with "Point your name at the site.". The buttons "Not now" (outlined, with the focus ring) and "Go ahead" (filled) end the card. Nothing in the card is cut or scrolled. In the panel, under the person's message "Publish it and point site.eth at it", a card with a blue bar at its left edge reads "Working: 1 step so far" with "110 of 3,000,000 tokens" dimmer, "Step 1", "Planning the steps." and the line "plan: running"; under it the shaded line "Waiting for your AI model...", and at the bottom the box with the hint "Add words for the next step" above "Add to the task", "Pause" and "Stop".`,
                action: 'Sent a message to a scripted task that declares a plan to announce the site, upload it to Swarm and change where a name points, and waited for the plan card.',
                pointer: 'keep'
              })
            }
          },
          { kind: 'confirm', press: 'Confirm' },
          {
            kind: 'question',
            press: 'Ask the agent',
            meanwhile: async (sheet) => {
              check('the check before publishing is up', sheet.kind === 'question' && sheet.said.title === 'Check before publishing')
              const fit = await panelFits(sheet.page)
              check('the check sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
              await state(check, app, `agent-site-scan-${scheme}`, {
                expected: `The same window, with a question card hanging under the address pill at the left, over the page. Its first line is the agent's name and that it comes with Orivon, "Orivon AI agent (comes with Orivon)", then the heading "Check before publishing". A bold warning in the warning colour reads "Nothing is published yet. In the files that would be, Orivon found 1 thing you may not want to publish." Under it a block reads "Secrets (1)" and the indented line "app-config.js (line 1): looks like a GitHub token" with no token shown, then a paragraph saying what Exclude, Publish anyway and Ask the agent each do. Three buttons end the card: "Ask the agent", "Exclude these files" (filled, with the focus ring) and "Publish anyway". Nothing in the card is cut or scrolled. In the panel, the task card with a blue bar reads "Working: 2 steps so far" with "220 of 3,000,000 tokens" dimmer, "Step 1" "Planning the steps." "plan: done" followed by the dimmer words "the person allowed it", and "Step 2" "Announcing it." with "IPFS_0_2 provide: running"; under it the shaded line "Waiting for your AI model...".`,
                action: 'Pressed Go ahead on the plan card and Confirm on the sheet for the announce, and waited for the check before publishing.',
                pointer: 'keep'
              })
            }
          }
        ])
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await journey?.close()
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
