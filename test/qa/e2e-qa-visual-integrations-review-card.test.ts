// Visual QA of the key popup of a Web3site that was never let in: the card that says its permissions are not granted, with
// the codes its manifest declares under it and the button that gives the first-visit question back. The site is a real
// first visit to an app published to the fixture gateway, whose question is closed with every switch off. In light and in
// dark, audited, compared with a machine-local pixel baseline and written to qa-artifacts/latest/states/ for a reader
// (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { closeSiteInfo, openSiteInfo } from '../integrations/use-support.js'
import { clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { withDeclaredTree } from '../web3/first-visit-support.js'

/** The address text of the site: the root of its files, which is the same on every run. */
const ADDRESS_TEXT: Rect = { x: 240, y: 44, width: 460, height: 24 }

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
  it(`the key popup of an app that was never let in lists the codes it declares under its review card (${scheme})`, async () => {
    const gateway = await startNamedGateway({
      refused: await withDeclaredTree({
        'index.html': '<!doctype html><meta charset="utf-8"><title>Refused app</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>Refused app</body>',
        '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id: 'review.card.codes', name: 'Refused app', version: '1.0.0', entry: 'index.html', capabilities: { fs: { quotaBytes: 1_048_576 } }, standards: ['ETH_NET_0_1', 'WEB3_SCORE_0_1'] })
      })
    })
    const { app, chrome } = await launchShell({ scheme, env: { ORIVON_TEST_ETH_FIXTURES: '{}', ...ipfsGatewayEnv(gateway), ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: '600000' } })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the review card of an app that was never let in', async (check) => {
        const listening = await waitFor(async () => await app.evaluate(() => {
          const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures
          seam?.start?.()
          return seam?.listening === true
        }), 30_000)
        check('the verifier host is listening', listening)
        const root = gateway.roots['refused']!
        await clickAddressBarRetrying(chrome, `ipfs://${root}`)
        const asked = await waitQuestion(app, 60_000)
        await asked.waitForSelector('.q:not(.arming)')
        await answerQuestion(app, 'Close')
        const opened = await waitForTab(chrome, { address: `ipfs://${root}/`, title: 'Refused app' }, 60_000)
        check(`the app opened as a plain website (${JSON.stringify(opened.info)})`, opened.ok)
        const popup = await openSiteInfo(app, chrome)
        const card = await popup.locator('.review-card .review-text').allTextContents()
        check(`the card says the permissions are not granted and lists the declared codes (${JSON.stringify(card)})`, card[0]?.includes('They are not granted') === true && card[1] === 'It also asks to use: Ethereum network (ETH_NET_0_1), Web3 Score (WEB3_SCORE_0_1)')
        check('Review permissions is offered under it', await popup.locator('.review-card #review-permissions').count() === 1)
        await popup.mouse.move(1, 1)
        await state(check, app, `site-info-review-card-codes-${scheme}`, {
          expected: 'The site info popup under the key button is open on its main page, a column on the left under the toolbar: the site\'s address in bold, wrapped onto two lines, then a rounded card with a warm tint (amber in light, brown in dark). The card holds two paragraphs of plain text, each wrapping onto two lines, "This Web3site asked for permissions. They are not granted, so parts of it may not work." and under it "It also asks to use: Ethereum network (ETH_NET_0_1), Web3 Score (WEB3_SCORE_0_1)", and below them a filled button "Review permissions". Under the card come the rows the popup always has: "Connection is secure"; a framed box that reads "Served by IPFS from ipfs.orivon.eth" (the name in green, a small shield after it) over "IPFS from ipfs.orivon.eth and IPFS Public gateways are not rated by any Web3 Score provider, so a page they serve shows at most Level 2." on three lines and, in small grey type, "the address ipfs://..., which it says reads cid:..." with each whole address broken onto two lines; "Certificate", with the small grey line "IPFS from ipfs.orivon.eth served ipfs://..., and IPFS Public gateways says it checked every byte against the address, just now" under it, its address broken onto two lines; and a Permissions heading with the line "No permissions are set for this site." and "Add a permission...". The popup is taller than the window, so it scrolls down to "Cookies and site data" and "Site settings", which are below the edge. The key in the toolbar wears a small dot. Every word of the card is whole, wraps inside the card and is readable in this colour scheme, the button sits inside the card with room around it, and nothing in the popup is cut at its side or scrolls sideways.',
          action: 'Visited a published Web3site that asks for a permission and declares two codes, switched nothing on in its first-visit question and pressed Close, then opened the key.',
          ignore: [ADDRESS_TEXT]
        })
        await closeSiteInfo(app, popup)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
      await gateway.close()
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
