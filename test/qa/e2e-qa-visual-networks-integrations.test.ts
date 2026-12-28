// Visual QA of the Integrations card in the Available networks popup: an installed integration that has struck out is named with
// what it is and why it fails, beside a button that opens the Integrations page. Light and dark, audited, compared with a machine-local
// pixel baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { integrationCardsOf, launchSites, openNetworks } from '../integrations/lifetime-support.js'
import { seam } from '../integrations/channel-support.js'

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
  it(`the Available networks popup lists an installed integration that fails, with why and a button into the Integrations page (${scheme})`, async () => {
    // The Helios package's row is off in a test launch, so the packages the browser carries that need an Ethereum node are listed beside the failing one, each as needing setup.
    const run = await launchSites({ nodeBackground: false, scheme })
    try {
      await runPhase('visual state of the Integrations card in the Available networks popup', async (check) => {
        const { app } = run
        // Three strikes of the kind a node that does not answer earns, counted at once so the state does not wait on a deadline.
        for (let miss = 0; miss < 3; miss++) await seam(app, 'strike', run.node, 'deadline')
        const popup = await openNetworks(app)
        const nodeId = `${run.nodeOrigin}#node`
        expect(await waitFor(async () => (await integrationCardsOf(popup)).some((card) => card.id === nodeId))).toBe(true)
        const cards = await integrationCardsOf(popup)
        const failing = cards.filter((card) => card.state.startsWith('Failing'))
        check('one card names the integration, what it is, why it fails and the button, and it is the only one that fails', failing.length === 1 && failing[0]?.id === nodeId && failing[0]?.name === 'Chain node' && failing[0].type === 'network node' && failing[0].state === 'Failing: did not answer 3 times' && failing[0].button === 'Open in Integrations', JSON.stringify(cards))
        // The window is short for five groups of cards, so the popup scrolls inside itself: it is read at its end, where the group is.
        await popup.evaluate(() => { const page = document.querySelector('.page'); page?.scrollTo(0, page.scrollHeight) })
        await popup.mouse.move(1, 1)
        const seen = await popup.evaluate((id) => {
          const own = Array.from(document.querySelectorAll<HTMLElement>('#integrations .integration-card')).find((each) => each.dataset['id'] === id)
          const card = own?.getBoundingClientRect()
          const button = own?.querySelector('.open-integrations')?.getBoundingClientRect()
          return { whole: card !== undefined && button !== undefined && card.top >= 0 && button.bottom <= window.innerHeight }
        }, nodeId)
        check('the card and its button are whole inside the popup once it is scrolled to its end', seen.whole, JSON.stringify(seen))
        await state(check, app, `networks-integrations-card-${scheme}`, {
          expected: 'The Available networks popup hangs under the toolbar button and is scrolled to its end, so its own scrollbar thumb sits at the bottom of the right edge and the first line of the popup heading is above its top edge. The three node cards (Orivon\'s IPFS node, Swarm node, Nym tunnel) are as in the plain popup, and there is no Helios card. Under them a heading "Integrations" with the grey line "Installed from a site, and not working now." and a column of cards: first those of the packages the browser carries that need an Ethereum node a test launch does not run, each with its name on the left and its type in grey on the right, under them in bold amber "Needs setup: no Ethereum node", and under that an outlined button in the accent colour, "Open in Integrations"; last the card of the failing node: the name "Chain node" on the left and "network node" in grey on the right, under them in bold red "Failing: did not answer 3 times", a "Report this problem" link, and under that the same outlined button, whole and above the popup\'s bottom edge. The toolbar button of the popup carries an amber dot. Nothing overlaps and no text is cut.',
          action: 'Installed a site\'s network node, counted three missed deadlines against it through the test build\'s seam, opened the Available networks popup from the toolbar and scrolled it to its end.',
          pointer: 'keep'
        })
      })
    } finally {
      await run.close()
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}
