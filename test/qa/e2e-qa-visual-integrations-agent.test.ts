// Visual QA of the AI agent page of orivon://settings/integrations: the page with only the agent that comes with the browser, the question that asks
// before an agent a site offers replaces it, the question that asks before a second agent replaces the one in use (with the line that
// says Replace needs two presses), and the page after the answer, where the one chosen reads Default and the others read Idle, each in
// light and in dark, audited, compared with a machine-local pixel baseline and written to
// qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, panelFits, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase } from '../web3/app-update-support.js'
import { addFrom, AGENT_NAMES, AGENT_OWNERS, BUILT_IN_NAME, installedOutcomes, NAME_A, NAME_B, ORIGIN_A, ORIGIN_B, REPLACE_TITLE, startAgentSites } from '../integrations/ai-agent-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The address text, which a question hangs over: it is not what the state is about. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }

const row = (page: Page, name: string) => page.locator('.irow', { hasText: name })

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}


for (const scheme of SCHEMES) {
  it(`the AI agent page lists the browser's own agent, asks before an agent replaces the one in use, and lists the three with the chosen one marked (${scheme})`, async () => {
    const rig = await startAgentSites()
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: AGENT_NAMES, owners: AGENT_OWNERS, scheme })
      const running = app
      const chrome = findChrome(app) as Page
      await stubNativeDialogs(app)
      await runPhase('visual states of the AI agent page', async (check) => {
        const page = await openIntegrations(app!, chrome, '/type/ai-agent')
        await page.waitForSelector('.type-title:text-is("AI agent")')
        check(`the page lists ${BUILT_IN_NAME} as the one in use and nothing else`, await waitFor(async () => await row(page, BUILT_IN_NAME).locator('.default-badge').isVisible().catch(() => false) && await page.locator('.irow').count() === 1, 20_000))
        await state(check, running, `integration-ai-agent-builtin-${scheme}`, {
          expected: `orivon://settings/integrations is open on "AI agent", the item in the sidebar that is marked as the page shown, with the count 1 beside its label. Under the title a line reads "An AI agent turns what you ask into calls to the standards you let it use. One is in use at a time; the others stay idle." Below it a bordered box holds the bold words "AI agents", a grey line that says no agent runs while the switch is off, and the switch at its right, off. Under the box one row for "${BUILT_IN_NAME}" with the status of the row and the badge "Default"; there is no block that says none is installed, no "Nothing here yet" and no "Make default" button. Nothing overlaps, nothing is cut at a side, and the dim text is readable in this colour scheme.`,
          action: 'Opened the AI agent page of a fresh profile.',
          pointer: 'keep'
        })

        await addFrom(running, ORIGIN_A)
        await waitQuestion(running)
        await answerQuestion(running, 'Add to browser')
        const taking = await waitQuestion(running)
        await taking.waitForSelector('.q:not(.arming)')
        const takes = await readQuestion(taking)
        check(`the question names ${NAME_A} and the agent of the browser, each with its site`, takes.title === REPLACE_TITLE && takes.message.includes(NAME_A) && takes.message.includes(`${BUILT_IN_NAME} from agent.orivon.eth.`), JSON.stringify(takes))
        const takeFit = await panelFits(taking)
        check('the card sits inside its view, uncut and unscrolled', takeFit.fits, takeFit.detail)
        await state(check, running, `integration-replace-builtin-${scheme}`, {
          expected: `orivon://settings/integrations is open on AI agent, with ${BUILT_IN_NAME} and ${NAME_A} listed behind a question panel that hangs under the address pill at the left and does not dim the page. The panel is in the warning style: the title reads "${REPLACE_TITLE}", the message "${NAME_A} from agenta.eth would take the place of ${BUILT_IN_NAME} from agent.orivon.eth. ${BUILT_IN_NAME} stays installed but idle, so you can go back in one click (Integrations > AI agent)." sits in red beside a "High" chip, and a grey line below says ${NAME_A} would turn what you ask into calls to the standards you allowed it that it has no network of its own, and that anything that signs or pays still asks each time. Above two buttons a line reads "Press Replace twice: ${NAME_A} would act for you through the standards you allowed it." The buttons are "Keep ${BUILT_IN_NAME}", outlined and focused, and "Replace", filled. Nothing is cut or scrolled.`,
          action: 'Added the first agent from a site and answered Add to browser.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(running, 'Replace')
        expect(await waitFor(async () => (await installedOutcomes(running)).length === 1, 90_000)).toBe(true)

        await addFrom(running, ORIGIN_B)
        await waitQuestion(running)
        await answerQuestion(running, 'Add to browser')
        const panel = await waitQuestion(running)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the question names both agents and says the old one stays', said.title === REPLACE_TITLE && said.message.includes(NAME_B) && said.message.includes(NAME_A) && said.message.includes('stays installed but idle'), JSON.stringify(said))
        check('a line above the buttons says Replace needs two presses', said.doubleNote === `Press Replace twice: ${NAME_B} would act for you through the standards you allowed it.`, said.doubleNote)
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
        await state(check, running, `integration-replace-agent-builtin-${scheme}`, {
          expected: `orivon://settings/integrations is open on AI agent, with ${BUILT_IN_NAME}, ${NAME_A} and ${NAME_B} listed behind a question panel that hangs under the address pill at the left and does not dim the page. The panel is in the warning style: the title reads "${REPLACE_TITLE}", the message "${NAME_B} from agentb.eth would take the place of ${NAME_A} from agenta.eth. ${NAME_A} stays installed but idle, so you can go back in one click (Integrations > AI agent)." sits in red beside a "High" chip, and a grey line below says ${NAME_B} would turn what you ask into calls to the standards you allowed it that it has no network of its own, and that anything that signs or pays still asks each time. Above two buttons a line reads "Press Replace twice: ${NAME_B} would act for you through the standards you allowed it." The buttons are "Keep ${NAME_A}", outlined and focused, and "Replace", filled. Nothing is cut or scrolled.`,
          action: 'Added the first agent, then added the second from another site and answered Add to browser.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await answerQuestion(running, 'Replace')
        expect(await waitFor(async () => (await installedOutcomes(running)).length === 2, 60_000)).toBe(true)
        check(`${NAME_B} reads Default and ${BUILT_IN_NAME} and ${NAME_A} Idle`, await waitFor(async () => await row(page, NAME_B).locator('.default-badge').count() === 1 && await row(page, NAME_A).locator('.row-idle').count() === 1 && await row(page, BUILT_IN_NAME).locator('.row-idle').count() === 1, 20_000))
        await state(check, running, `integration-ai-agent-list-builtin-${scheme}`, {
          expected: `orivon://settings/integrations is open on AI agent, with the count 3 beside the item in the sidebar. Three rows under the type's line: "${BUILT_IN_NAME}" with the status "Not the one in use", the small grey word "Idle" and a button "Make default"; "${NAME_A}" with the dim host "agenta.eth", the status "Not the one in use", the small grey word "Idle" and a button "Make default"; and "${NAME_B}" with the dim host "agentb.eth", the status "Working" and the badge "Default". Nothing overlaps, nothing is cut at a side, and the dim text is readable in this colour scheme.`,
          action: 'Answered Replace on the question that follows the second agent.',
          pointer: 'keep'
        })
        check('no native message box was opened', (await noNativeDialogs(running)).length === 0)
      })
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
