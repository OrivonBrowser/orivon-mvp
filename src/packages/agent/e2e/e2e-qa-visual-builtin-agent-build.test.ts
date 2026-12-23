// Visual QA of a task that builds a site in the panel of the AI agent that comes with the browser: the card of a task that started a site from a
// template and built it, and the card of a build that failed on an import outside the curated set, each in light and in dark, audited, compared with
// a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../../../../test/support/qa-visual.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { say } from './builtin-agent-support.js'
import { BUILD_PROMPT, buildScripts, lodashScripts } from './builtin-agent-build-support.js'
import { cardIn, queueScripts, startAgent } from './builtin-agent-task-support.js'
import { launchModels } from '../../../../test/integrations/model-support.js'
import type { ModelRun } from '../../../../test/integrations/model-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** The address text, which the fixture page behind the panel puts there: it is not what the state is about. */
const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }
/** The scroll bar of the Settings sidebar behind the panel: its thumb is as long as the sidebar is short of the window, so it moves whenever Settings gains an entry. */
const SETTINGS_SCROLL: Rect = { x: 262, y: 72, width: 12, height: 728 }

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

for (const scheme of SCHEMES) {
  it(`the panel of the agent that comes with the browser shows a task that built a site and a task whose build failed (${scheme})`, async () => {
    let run: ModelRun | undefined
    try {
      run = await launchModels({ scheme })
      const { app } = run
      await stubNativeDialogs(app)
      await runPhase('visual build states of the built-in AI agent panel', async (check) => {
        const panel = await startAgent(run!)

        // ---- a task that started a site and built it ----
        await run!.reset()
        await queueScripts(run!, buildScripts())
        await say(panel, BUILD_PROMPT)
        const built = await cardIn(panel, 'done')
        check(`the card shows the site started and built (${built?.heading ?? ''})`, built?.heading === 'Done in 3 steps' && built.steps[0]?.calls[0]?.startsWith('new_site: done') === true && built.steps[1]?.calls[0]?.startsWith('build: done') === true)
        check('and the answer is its last words', await waitFor(async () => (await panel.locator('#messages').textContent())?.includes('The site is built.') === true, 20_000))
        await state(check, app, `builtin-agent-build-passed-${scheme}`, {
          expected: `The agent's page in the side panel shows the message "Make me a small site" in an outlined bubble. Under it a card with a grey bar at its left edge reads "Done in 3 steps" in bold and "330 tokens" dimmer, then three steps: "Step 1" with "Starting the site." and the line "new_site: done" with the dimmer words listing site.json, index.html, style.css and src/main.jsx in mysite; "Step 2" with "Building it." and the line "build: done" with dimmer words saying mysite was built into 3 files in mysite/dist (index.html, style.css, main.js); "Step 3" with "The site is built." Under the card a shaded bubble labelled "Agent" reads "The site is built." The text box shows the hint "Write a message" and a filled "Send" button. Nothing overlaps and nothing is cut; the conversation scrolls inside its area.`,
          action: 'Sent "Make me a small site" and waited for the scripted task to start a site from the app template and build it.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS, SETTINGS_SCROLL]
        })

        // ---- a build that fails on an import outside the curated set ----
        await panel.locator('#new').click()
        await run!.reset()
        await queueScripts(run!, lodashScripts())
        await say(panel, 'Use lodash in the site')
        const failed = await cardIn(panel, 'done')
        check(`the card shows the build that failed (${failed?.steps[1]?.calls[0] ?? ''})`, failed?.steps[1]?.calls[0]?.startsWith('build: failed The build failed, and nothing was written.') === true)
        check('and the answer is its last words', await waitFor(async () => (await panel.locator('#messages').textContent())?.includes('The build failed.') === true, 20_000))
        await state(check, app, `builtin-agent-build-failed-${scheme}`, {
          expected: `The agent's page shows a new conversation, scrolled so a card with a grey bar at its left edge is in view: "Done in 3 steps", "330 tokens", "Step 1" with "Using a package." and "write_file: done" ("Replaced mysite/src/main.jsx"), "Step 2" with "Building it." and the line "build: failed" in red with dimmer words saying the build failed, nothing was written, and the package "lodash" is not in the set of packages the agent builds with (preact, preact/hooks) because a build has no network, and "Step 3" with "The build failed." Under the card a shaded bubble labelled "Agent" reads "The build failed." The text box shows the hint "Write a message" and a filled "Send" button. Nothing overlaps and nothing is cut.`,
          action: 'Started a new conversation, sent "Use lodash in the site" and waited for the scripted task to import a package outside the set and build.',
          pointer: 'keep',
          ignore: [FIXTURE_ADDRESS, SETTINGS_SCROLL]
        })
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await run?.close().catch(() => {})
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
