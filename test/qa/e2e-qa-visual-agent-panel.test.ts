// Visual QA of the AI agent's panel in the side panel: the entry while AI agents are off and the browser's own agent is the one chosen,
// the panel with an added agent's page under the browser's frame, the same panel across the page area (full view), and the entry after
// Stop, each in light and in dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a
// reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { waitOverlay } from '../support/auth-support.js'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase } from '../web3/app-update-support.js'
import { addFrom, AGENT_NAMES, AGENT_OWNERS, BUILT_IN_NAME, installedOutcomes, NAME_A, ORIGIN_A, REPLACE_TITLE, startAgentSites } from '../integrations/ai-agent-support.js'
import { framedOverlay, panelPage, sidePanel, toggleAgent } from '../integrations/ai-agent-panel-support.js'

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

for (const scheme of SCHEMES) {
  it(`the AI agent's entry in the side panel says the browser's own agent is off, shows an added agent's page under the browser's frame, widens it, and says it was stopped (${scheme})`, async () => {
    const rig = await startAgentSites()
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: AGENT_NAMES, owners: AGENT_OWNERS, scheme })
      const running = app
      await stubNativeDialogs(app)
      await runPhase('visual states of the AI agent panel', async (check) => {
        await toggleAgent(running)
        const none = await waitOverlay(running, 'side-panel')
        await none.waitForSelector('.sp-notice:not([hidden])')
        check('the entry names the browser\'s own agent and says AI agents are off', ((await none.locator('.sp-notice-text').textContent()) ?? '').includes(`${BUILT_IN_NAME} is your AI agent, but AI agents are off`))
        await state(check, running, `agent-panel-off-builtin-${scheme}`, {
          expected: `The side panel is open at the right of the window, beside the page, with its header "AI agent" in the picker. Under the header, in the panel's body, a short sentence says that "${BUILT_IN_NAME}" is the AI agent, that AI agents are off, and to turn them on in Settings, Integrations. Under the sentence one link-style button reads "Open Settings". There is no frame strip with a name and no Stop. The page beside the panel is the new tab page, narrower by the panel's width, and nothing is cut or overlaps.`,
          action: 'Opened the AI agent entry of the side panel in a fresh profile, where AI agents are off and the agent that comes with the browser is the one chosen.',
          pointer: 'keep'
        })

        await toggleAgent(running)
        expect(await waitFor(async () => !(await sidePanel(running)).open, 10_000)).toBe(true)
        await addFrom(running, ORIGIN_A)
        await waitQuestion(running)
        await answerQuestion(running, 'Add to browser')
        const replacing = await waitQuestion(running)
        expect(await waitFor(async () => (await readQuestion(replacing).catch(() => ({ title: '' }))).title === REPLACE_TITLE, 20_000)).toBe(true)
        await answerQuestion(running, 'Replace')
        expect(await waitFor(async () => (await installedOutcomes(running)).length === 1, 90_000)).toBe(true)
        await toggleAgent(running)
        await panelPage(running)
        const overlay: Page = await framedOverlay(running)
        check('the frame names the agent', (await overlay.locator('.sp-frame-name').textContent()) === NAME_A)
        await state(check, running, `agent-panel-open-${scheme}`, {
          expected: `The side panel is open at the right of the window with "AI agent" in its header. Directly under the header a strip, drawn by the browser, holds "${NAME_A}" in bold with the site "agenta.eth" in a dimmer colour under or beside it, and at its right three buttons: a small outlined mode button reading "Manual" with a chevron, an icon button for Full view (a square with corner brackets) and a red-outlined "Stop". Under the strip the agent's own page fills the rest of the panel, with the heading "Ask the agent", a line that reads "The agent answered.", a text field and an "Ask" button, in the page's own style. The strip and the page do not overlap, and the page beside the panel is narrower by the panel's width.`,
          action: `Added ${NAME_A} from agenta.eth and answered Replace; AI agents turned on with the answer, and the panel, opened on the entry, showed the agent's page.`,
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })

        await overlay.locator('.sp-frame-full').click()
        expect(await waitFor(async () => (await sidePanel(running)).guest?.full === true, 20_000)).toBe(true)
        await state(check, running, `agent-panel-full-${scheme}`, {
          expected: `The panel is much wider: it covers most of the page area from the right edge, leaving a narrow strip of the page at the left. The browser's strip under the header still holds "${NAME_A}", "agenta.eth", the mode button "Manual", an icon button that now means "Back to side" (a panel with its right part filled) and the red-outlined "Stop". The agent's page fills the wider body below the strip. There is no resize handle on the panel's left edge, and nothing is cut.`,
          action: 'Pressed Full view in the frame.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        await overlay.locator('.sp-frame-full').click()
        expect(await waitFor(async () => (await sidePanel(running)).guest?.full === false, 20_000)).toBe(true)

        await overlay.locator('.sp-frame-stop').click()
        await overlay.waitForSelector('.sp-notice:not([hidden])')
        check('the entry says the agent was stopped', ((await overlay.locator('.sp-notice-text').textContent()) ?? '').includes(`${NAME_A} was stopped`))
        await state(check, running, `agent-panel-stopped-${scheme}`, {
          expected: `The side panel is open at the right with "AI agent" in its header and no strip with a name or Stop. In the body a sentence says "${NAME_A}" was stopped and that it starts again, fresh, when opened, and one link-style button reads "Start it again". The agent's page is gone. The page beside the panel is back to the narrower width it had, and nothing is cut.`,
          action: 'Pressed Stop in the frame.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS]
        })
        check('no native message box was opened', (await noNativeDialogs(running)).length === 0)
      })
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
