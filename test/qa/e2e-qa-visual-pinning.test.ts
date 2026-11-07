// Visual QA of the pinning service section of Settings, in light and in dark, audited, compared with a machine-local pixel baseline and written to
// qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). The states: the form before a service is named; the form after a service
// did not take the token, with the refusal under the token and what was typed in the address kept; and the section once a service is connected.
// The service is a stand-in of the suite.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startFixturePinningService } from '../apps/pinning-service/service.mjs'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, SCHEMES } from '../support/qa-visual.js'
import type { Check, Rect, StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { openSettings } from '../support/web3sites-kept-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const TALL = { width: 1280, height: 1000 }

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app, TALL)
  checkState(check, await captureState(app, name, spec))
}

/** An element's box in window coordinates: the Settings page is a view of the window, so its own coordinates are moved by the view's. */
async function rectOf (app: ElectronApplication, settings: Page, selector: string): Promise<Rect> {
  const box = await settings.locator(selector).first().boundingBox() as Rect
  const view = await app.evaluate(({ BaseWindow }) => {
    const [win] = BaseWindow.getAllWindows()
    const views = (win?.contentView.children ?? []) as unknown as Array<{ getBounds: () => { x: number, y: number }, webContents?: { getURL: () => string } }>
    return views.find((v) => (v.webContents?.getURL() ?? '').startsWith('orivon://settings'))?.getBounds() ?? { x: 0, y: 0 }
  })
  const x = Math.floor(view.x + box.x)
  const y = Math.floor(view.y + box.y)
  return { x, y, width: Math.ceil(view.x + box.x + box.width) - x, height: Math.ceil(view.y + box.y + box.height) - y }
}

/** The section at the top of the page, nothing focused and the pointer in the empty margin, so no control wears its hover or focus look. */
async function rest (settings: Page): Promise<void> {
  await settings.evaluate(() => { window.scrollTo(0, 0); const active = document.activeElement; if (active instanceof HTMLElement) active.blur() })
  await settings.mouse.move(1270, 20)
}

for (const scheme of SCHEMES) {
  it(`Settings > Pinning service shows the form, a refused token and the connected service (${scheme})`, async () => {
    const service = await startFixturePinningService()
    const { app, chrome } = await launchShell({ scheme, env: { ORIVON_TEST_PASSWORD_KEYRING: '1' } })
    try {
      await runPhase('visual states of the form, the refusal and the connection', async (check) => {
        const settings = await openSettings(app, chrome, '/pinning')
        await settings.waitForSelector('#pinning-connect')
        await prepareWindow(app, TALL)
        await rest(settings)
        await state(check, app, `pinning-setting-empty-${scheme}`, {
          expected: 'orivon://settings/pinning is open with "Pinning service" selected in the navigation, directly under "Swarm storage". The section has an intro sentence that says a pinning service keeps a copy of a site you published so it stays reachable while this computer is off, that you choose it and pay it, and that Orivon asks it nothing until you connect one. The row "Pinning service" has a long help paragraph, and under it a form with three labelled fields: "Service address", "Gateway address, if the service has one" and "Access token" (its characters would show as dots), each empty with a grey placeholder, and a primary button "Connect". The row "Which service" follows with its help, which names two example services. Nothing is cut off or overlapping.',
          action: 'Opened orivon://settings/pinning in a test build with no pinning service connected.'
        })

        await settings.fill('#pinning-url', service.url)
        await settings.fill('#pinning-gateway-url', service.url)
        await settings.fill('#pinning-token', 'a-token-this-service-never-made')
        await settings.click('#pinning-connect')
        check('the refusal is drawn under the token', await waitFor(async () => (await settings.locator('#pinning-token-problem').textContent()) === 'the service did not accept the token'))
        check('the address and the gateway the person typed are kept', (await settings.inputValue('#pinning-url')) === service.url && (await settings.inputValue('#pinning-gateway-url')) === service.url)
        check('the token field is empty again', (await settings.inputValue('#pinning-token')) === '')
        await rest(settings)
        await state(check, app, `pinning-setting-refused-${scheme}`, {
          expected: 'The same section. The "Service address" and "Gateway address" fields hold the same http://127.0.0.1 address, the "Access token" field is empty again, and under it, in the problem colour, the line "the service did not accept the token". The Connect button is enabled. No field is outlined as a mistake that the problem line does not name.',
          action: 'Typed the stand-in service\'s address as both addresses and a token it never made, then pressed Connect. The port, which the OS picks, is left out of the comparison.',
          ignore: [await rectOf(app, settings, '#pinning-url'), await rectOf(app, settings, '#pinning-gateway-url')]
        })

        await settings.fill('#pinning-token', service.token)
        await settings.click('#pinning-connect')
        check('the service is connected', await waitFor(async () => (await settings.locator('#pinning-host').count()) === 1))
        await rest(settings)
        await state(check, app, `pinning-setting-connected-${scheme}`, {
          expected: 'The same section with the form replaced by the connection: a line "Connected to 127.0.0.1:" and the port, a muted line "Its gateway, used to check a folder is served: 127.0.0.1:" and the port, a muted line "The token is kept in this computer\'s system keyring.", a muted line that forgetting the service does not remove what it holds, and a small button "Forget this service". No field and no token are shown.',
          action: 'Pressed Connect again with the token the stand-in service takes. The port, which the OS picks, is left out of the comparison.',
          ignore: [await rectOf(app, settings, '#pinning-host'), await rectOf(app, settings, '#pinning-gateway')]
        })
      })
    } finally {
      await closeElectron(app)
      await service.close()
    }
  }, QA_TEST_TIMEOUT_MS)
}
