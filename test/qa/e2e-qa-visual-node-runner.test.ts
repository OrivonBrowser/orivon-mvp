// Visual QA of the node runner: the sheet the browser draws over the Integrations tab, with the runner page of a node that is a page laid
// in its body, showing the node's sync progress, its peers and the disk it uses. Light and dark, audited, compared with a machine-local
// pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { NODE_STATUS } from '../apps/integrations/runner-node/site.mjs'
import { drawn, launchRunnerSite, openRunner, sheetOf } from '../integrations/runner-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

/** The address text after "orivon://settings/integrations/entry/": the node's site is reached by the address of its own content, which changes with every file of the fixture. */
const ENTRY_ADDRESS: Rect = { x: 496, y: 44, width: 610, height: 24 }

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

for (const scheme of SCHEMES) {
  it(`the runner sheet shows a node's sync progress, peers and disk use in the integration's own page (${scheme})`, async () => {
    const run = await launchRunnerSite({ scheme })
    try {
      await runPhase('visual state of the node runner', async (check) => {
        await prepareWindow(run.app)
        const entry = await run.openEntry()
        const panel = await openRunner(run, entry)
        check('the runner page has drawn the node\'s status', await waitFor(async () => (await drawn(panel)).percent === String(NODE_STATUS.percent)))
        await run.chrome.mouse.move(1230, 420)
        await state(check, run.app, `integrations-node-runner-${scheme}`, {
          expected: 'The Integrations tab with its sidebar showing; in the main area the page\'s top line, the link "Integrations" at the left and the button "All integrations of this kind" at the right, and the hero panel under it, and over them a centred, bordered sheet about 720 wide with a head and a body. The head reads "Chain node · Node runner" in bold, with the dim line "Running" under it, and a Close button at the right that shows a keyboard focus ring. The body is a framed area filled by the node\'s own page: the title "Chain node", the word "Syncing" dim beneath, then three plates side by side. The first, "SYNC", shows 39 with a small % and a blue bar filled a little more than a third of the way, and "7,410,000 of 19,000,000 blocks" under it. The second, "PEERS", shows 12 and "Other nodes this one is talking to". The third, "DISK USE", shows 4.2 GB over a bar filled about a fifth of the way, and "of 20.0 GB it may use". Below the plates is a button "Pause syncing", and the rest of the body is empty. Around the sheet the entry page behind it shows its cards: at the foot of the window the heading "What it may do" over the top of its card, and at the right of the sheet\'s edge the switch of the card "Health", the card "Node runner" with its sentence and a button "Open node runner", and the top of "Used by". Everything inside the body is whole: no word is cut at an edge, nothing overlaps, and the page has no scrollbar. The text is readable in this colour scheme: dark on light plates in light, light on dark plates in dark, and each bar is visible against its track.',
          action: 'Installed a site that offers a network node with a runner, opened the node\'s page in orivon://settings/integrations and pressed Open node runner.',
          audit: { pages: [run.chrome, sheetOf(run.app) ?? run.chrome, panel] },
          ignore: [ENTRY_ADDRESS]
        })
      })
    } finally {
      await run.close()
    }
  }, QA_TEST_TIMEOUT_MS)
}
