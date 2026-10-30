// Visual QA of where a person chooses the tunnel an installed tunnel integration carries: Settings > Tunnels, whose default tunnel
// lists it as a third choice named with the site it came from and asks first what Orivon's own requests then depend on, and the
// site info popover's tunnels page, which lists it beside Nym and the proxy. The name is the longest a declaration may carry. Light
// and dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader
// (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { openSettings } from '../support/web3sites-kept-support.js'
import { closeSiteInfo, NAMED_HOST_RULES, startAppServer, underName } from '../integrations/use-support.js'
import { activateTunnel, LONG_TUNNEL_NAME, openTunnelPopup, seedInstalledTunnel, TUNNEL_FROM } from '../integrations/third-party-tunnel-support.js'

/** The address text of a page on a mapped name: its port changes on every run. */
const NAMED_ADDRESS: Rect = { x: 240, y: 44, width: 300, height: 24 }
/** The line under the popup's title that names the page's origin, port included. */
const POPUP_ORIGIN: Rect = { x: 900, y: 106, width: 200, height: 20 }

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
  it(`Settings > Tunnels names the installed tunnel with the site it came from, and asks first what Orivon's own requests then depend on (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, seedProfile: seedInstalledTunnel(true) })
    try {
      await runPhase('visual states of the default tunnel with an installed tunnel', async (check) => {
        await activateTunnel(app)
        const settings = await openSettings(app, chrome, 'tunnels')
        await settings.waitForSelector('#row-route-kind select')
        const label = `${LONG_TUNNEL_NAME} \u00b7 from ${TUNNEL_FROM}`
        check('the choice lists the two built in and the installed tunnel named with its site', (await settings.locator('#row-route-kind option').allTextContents()).join('|') === `Nym (built in)|Your own SOCKS5 address|${label}`)
        check('the saved choice shows it selected', await settings.locator('#row-route-kind select').inputValue() === 'integration')
        check('its row does not run past the page', await settings.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth))
        await prepareWindow(app)
        await settings.mouse.move(1180, 300)
        checkState(check, await captureState(app, `settings-tunnels-integration-${scheme}`, {
          expected: 'orivon://settings is open on Tunnels. The first row, "Default tunnel", has its help text on the left and, at its right, a drop-down that shows the installed tunnel selected: its long name, "Onion relay that gives every tab a circuit of its own, wider", then a middle dot and "from https://tunnels.long-named-site.example" (the drop-down is narrower than the text, so the text is cut at its right edge or wraps inside the control, and nothing spills over the help text). There is no notice under the help text. The rows below it (the browser-wide switch, Nym, your proxy) are drawn as usual with nothing overlapping or cut.',
          action: 'Started with a profile that had a tunnel installed from a site and the default tunnel already set to it, made it the active one, and opened Settings > Tunnels.'
        }))
        await settings.selectOption('#row-route-kind select', 'nym')
        await settings.selectOption('#row-route-kind select', 'integration')
        await settings.waitForSelector('#row-route-kind .route-confirm')
        await settings.mouse.move(1180, 300)
        checkState(check, await captureState(app, `settings-tunnels-integration-ask-${scheme}`, {
          expected: 'orivon://settings on Tunnels, the "Default tunnel" row now showing "Nym (built in)" in its drop-down because nothing was saved yet. Under the help text sits a tinted rounded box holding a paragraph in dim type that starts "While all of Orivon\'s traffic goes through the default tunnel, Orivon\'s own requests depend on Onion relay that gives every tab a circuit of its own, wider" and goes on to say that the list that can switch integrations off goes through it and that there is no other tunnel and no direct connection to fall back to. Under the paragraph two buttons: Cancel and "Use Onion relay that gives..." (the long name wraps inside the button or the box). The text wraps inside the box and nothing is cut at its edges.',
          action: 'Picked Nym, then picked the installed tunnel again in the Default tunnel drop-down, without pressing Use.'
        }))
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 2)

  it(`the site info tunnel page lists the installed tunnel beside Nym and the proxy, with its long name wrapping in its row (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme, args: [NAMED_HOST_RULES], seedProfile: seedInstalledTunnel() })
    const served = await startAppServer()
    try {
      await runPhase('visual state of the site-info tunnel page with an installed tunnel', async (check) => {
        await activateTunnel(app)
        await visit(app, chrome, `${underName(served).origin}/`)
        const popup = await openTunnelPopup(app, chrome)
        check('three tunnels, the installed one last, named with the site it came from', (await popup.locator('.tunnel-row').evaluateAll((rows) => rows.map((row) => `${(row as HTMLElement).dataset['tunnel'] ?? ''}`))).join('|') === 'nym|socks5|integration' && await popup.locator('.tunnel-row[data-tunnel="integration"] .tunnel-label').textContent() === LONG_TUNNEL_NAME && await popup.locator('.tunnel-row[data-tunnel="integration"] .tunnel-from').textContent() === `from ${TUNNEL_FROM}`)
        check('the popup does not scroll sideways', await popup.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth))
        await popup.mouse.move(1, 1)
        await state(check, app, `site-info-tunnels-integration-${scheme}`, {
          expected: 'The tunnel popup under the tunnel button of the address bar is open on its Tunnels page: a bold title "Tunnels" over the page\'s address, then three rounded rows, each with a round icon at the left, its name and a switch at the right, every switch off. The first reads "Nym" with its logo, the second "Your proxy" with the generic tunnel icon. The third has the generic tunnel icon and its long name "Onion relay that gives every tab a circuit of its own, wider" wrapped over several lines inside the row, with the dim line "from https://tunnels.long-named-site.example" under it; the switch stays at the right end, in its place, and no text runs under it or past the popup\'s edge. Under the rows a rule and the dim hint with the link to enforce a tunnel browser-wide. Nothing overlaps or is cut.',
          action: 'Visited a website on a mapped name in a profile that had a tunnel installed and active, and pressed the tunnel button.',
          ignore: [NAMED_ADDRESS, POPUP_ORIGIN]
        })
        await closeSiteInfo(app, popup)
      })
    } finally {
      await closeElectron(app)
      await served.close()
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
