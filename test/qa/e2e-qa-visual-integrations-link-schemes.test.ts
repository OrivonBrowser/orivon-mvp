// Visual QA of orivon://settings/integrations/type/link-scheme, the Link schemes page: the schemes at the left each with its choice in words, the
// chosen scheme at the right with the three choices as a radio group, the integration that opens it and the PATH strip over both, in a wide window and
// in a narrow one, in light and in dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader
// (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import type { Integration } from '../../src/contracts/index.js'
import { choiceInUse, choiceRadio, showScheme } from '../integrations/link-scheme-support.js'
import { runPhase } from '../support/e2e-helpers.js'
import { builtIn, describeBuiltIns, installedRow, openIntegrations, seedInstalled } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The window width at which the page is one column. */
const NARROW = { width: 700, height: 800 }

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

for (const scheme of SCHEMES) {
  it(`orivon://settings/integrations/type/link-scheme lists the schemes at the left and the chosen one with its three choices at the right, wide and narrow (${scheme})`, async () => {
    const seedbox: Integration = { type: 'link-scheme', id: 'seedbox', name: 'Seedbox', schemes: ['magnet'] }
    const relay: Integration = { type: 'link-scheme', id: 'relay-client', name: 'Relay client', schemes: ['nostr'] }
    const { app, chrome } = await launchShell({
      scheme,
      seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(seedbox, 'magnet'), installedRow(relay, 'nostr', 'https://relay.example')], [], [builtIn('Torrents in Orivon', 'link-scheme', 'magnet')]) }
    })
    try {
      await runPhase('visual state of the Link schemes page', async (check) => {
        await describeBuiltIns(app, [builtIn('Torrents in Orivon', 'link-scheme', 'magnet')])
        const page = await openIntegrations(app, chrome, '/type/link-scheme')
        const magnet = await showScheme(page, 'magnet')
        check('magnet: asks each time to begin with', await choiceInUse(magnet) === 'Ask each time')
        await choiceRadio(magnet, 'magnet', 'Open through Orivon').click()
        check('Open through Orivon is the choice in use, and Seedbox the integration that opens the links', await waitFor(async () => await choiceInUse(await showScheme(page, 'magnet')) === 'Open through Orivon' && (await page.locator('.ls-ix-name').allTextContents()).join() === 'Seedbox'))
        const bitcoin = await showScheme(page, 'bitcoin')
        check('bitcoin: opens through the payment sheet from the start, which is the choice marked Default', await choiceInUse(bitcoin) === 'Open through Orivon' && (await bitcoin.locator('.ls-opt', { hasText: 'Default' }).locator('.ls-ox b').allTextContents()).join() === 'Open through Orivon', await choiceInUse(bitcoin))
        const nostr = await showScheme(page, 'nostr')
        check('nostr: asks, and Open through Orivon is open to the one installed integration', await choiceInUse(nostr) === 'Ask each time' && await choiceRadio(nostr, 'nostr', 'Open through Orivon').getAttribute('aria-disabled') === 'false')
        await showScheme(page, 'magnet')
        await page.mouse.move(1270, 20)
        await state(check, app, `integrations-link-schemes-${scheme}`, {
          expected: 'PENDING',
          action: 'Described one built-in for the magnet scheme, started with an installed integration for magnet and one for nostr, opened the Link schemes page and chose Open through Orivon for magnet:.'
        })
        await prepareWindow(app, NARROW)
        check('nothing is cut at 700 px: the page is one column', await waitFor(async () => await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)))
        await page.mouse.move(690, 20)
        checkState(check, await captureState(app, `integrations-link-schemes-narrow-${scheme}`, {
          expected: 'PENDING',
          action: 'Made the window 700 by 800 with the Link schemes page open on magnet:.'
        }))
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}
