// Visual QA of the Gnosis Chain servers form on the Helios package's page (orivon://integrations/GUI/orivon.helios), in light and in dark, audited, compared with a machine-local pixel baseline and
// written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). The states: the choice on its own while Orivon's servers are asked; Your own servers with an execution address
// and a beacon address saved, their keys hidden in the line that says what the page asks; and the form refusing an address in the validator's words. Nothing reads the chain, so nothing is asked of
// any server.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import type { Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { captureState, checkState, prepareWindow, SCHEMES, type Check, type StateSpec } from '../../../../test/support/qa-visual.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import type { ElectronApplication } from 'playwright'
import { openHeliosPage } from './helios-page-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const KEY = 'FAKE-KEY-0123456789abcdef'
const RPCS = `https://rpc.gnosis.example/v3/${KEY}`
const BEACON = `https://beacon.gnosis.example/${KEY}`
const REFUSED_SCHEME = 'An address starts with https://, or http:// for a computer of yours.'

/** The package's page is drawn only while its light client is on, which a test build starts with this. */
const LIGHT_CLIENT_ON = { ORIVON_ETH_LIGHT_CLIENT: 'on' }

/** The window is taller than the default, so the whole of the form is in the picture. */
const TALL = { width: 1280, height: 1000 }

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app, TALL)
  checkState(check, await captureState(app, name, spec))
}

/** Shows the page with the Gnosis Chain form at its top, nothing focused and the pointer in the empty margin, so no control wears its hover or focus look. */
async function showForm (page: Page): Promise<void> {
  await page.evaluate(() => { document.getElementById('gnosis-servers')?.previousElementSibling?.scrollIntoView({ block: 'start' }); const active = document.activeElement; if (active instanceof HTMLElement) active.blur() })
  await page.mouse.move(1270, 20)
}

for (const scheme of SCHEMES) {
  it(`the Helios page shows the Gnosis Chain choice on its own while Orivon's servers are asked (${scheme})`, async () => {
    const { app } = await launchShell({ scheme, env: LIGHT_CLIENT_ON })
    try {
      await runPhase('visual state of the Gnosis Chain choice', async (check) => {
        const page = await openHeliosPage(app, 'gnosis')
        await prepareWindow(app, TALL)
        await showForm(page)
        check('the choice reads Orivon\'s servers, no field is shown and nothing is said to be asked', await page.locator('input[name="gnosis-choice"][value="orivon"]').isChecked() && await page.locator('#gnosis-own').isHidden() && (await page.locator('#gnosis-saved').textContent()) === '')
        await state(check, app, `helios-page-gnosis-servers-orivon-${scheme}`, {
          expected: 'orivon://integrations/GUI/orivon.helios is open with the package\'s own page drawn under its header, scrolled to the heading "Gnosis Chain servers": a group "Gnosis Chain servers" with its help text, which says Orivon\'s servers are the ones asked by default, that with your own they are asked instead and Orivon\'s are not tried when yours fail, that every answer is still checked on this computer, and what a server learns, and two choices, "Orivon\'s servers" selected and "Your own servers". No address field is drawn under them; a Save button follows, then the heading "Orivon\'s Gnosis Chain servers" with the execution servers and the consensus server Orivon asks.',
          action: 'Opened the package page of Helios on a fresh profile and scrolled the Gnosis Chain servers form to the top.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)

  it(`the Helios page says the person's own Gnosis Chain servers with their keys hidden, and the form refuses a bad address in words (${scheme})`, async () => {
    const { app } = await launchShell({ scheme, env: LIGHT_CLIENT_ON })
    try {
      await runPhase('visual states of the Gnosis Chain servers form', async (check) => {
        const page = await openHeliosPage(app, 'gnosis')
        await prepareWindow(app, TALL)
        await page.locator('input[name="gnosis-choice"][value="custom"]').check()
        await page.waitForSelector('#gnosis-own', { state: 'visible' })
        await page.locator('#gnosis-rpcs').fill(RPCS)
        await page.locator('#gnosis-beacon').fill(BEACON)
        await page.locator('#gnosis-servers button[type="submit"]').click()
        let saved = ''
        await waitFor(async () => { saved = (await page.locator('#gnosis-saved').textContent()) ?? ''; return saved !== '' })
        check('the page says what it asks and shows no key', saved === 'Asking: https://rpc.gnosis.example/••••, https://beacon.gnosis.example/••••' && !(await page.locator('body').innerText()).includes('FAKE-KEY'), saved)
        await showForm(page)
        await state(check, app, `helios-page-gnosis-servers-own-${scheme}`, {
          expected: 'The package page of Helios scrolled to the heading "Gnosis Chain servers". "Your own servers" is selected and the group is followed by two labelled fields: "Your Gnosis Chain servers" with its help (up to four addresses, asked in the order listed) over a text area holding "https://rpc.gnosis.example/v3/FAKE-KEY-0123456789abcdef", and "Your Gnosis Chain beacon server" with its help (optional, the only server asked for a checkpoint) over a field holding "https://beacon.gnosis.example/FAKE-KEY-0123456789abcdef". Under them and above the Save button, the line "Asking: https://rpc.gnosis.example/••••, https://beacon.gnosis.example/••••" with no key in it. Both fields are the person\'s own, which is the one place a whole address is shown.',
          action: 'Chose Your own servers on the package page of Helios, typed an execution address and a beacon address and pressed Save.'
        })

        await page.locator('#gnosis-rpcs').fill('ftp://gnosis.example/key')
        await page.locator('#gnosis-servers button[type="submit"]').click()
        check('the form refuses the address with the validator\'s words', await waitFor(async () => (await page.locator('#gnosis-problem').textContent()) === REFUSED_SCHEME))
        await showForm(page)
        await state(check, app, `helios-page-gnosis-servers-refused-${scheme}`, {
          expected: 'The same page as the previous state, with the execution field holding "ftp://gnosis.example/key" and, under the fields, one line reading "An address starts with https://, or http:// for a computer of yours." Below it, above the Save button, the line that says what the page asks still reads the two masked addresses saved before. No other part of the page changed.',
          action: 'Typed ftp://gnosis.example/key into the execution field and pressed Save.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
