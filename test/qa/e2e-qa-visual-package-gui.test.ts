// Visual QA of the package page, orivon://integrations/GUI/<name>: a built-in package's module, an installed package whose own page the browser draws under the header, an installed package that has no page, a
// package only a catalogue lists (a card for each entry, one that cannot be added) and a name nothing holds, each in light and in dark, audited, compared with a machine-local pixel baseline and written to
// qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { addSite, drawnPage, ORIGIN_GUI, ORIGIN_PLAIN, openPackagePage, PACKAGE_NAMES, PAGE_URL, PKG_GUI, PKG_LISTED, PKG_PLAIN, seedCatalogue, startPackageSites } from '../support/package-gui-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type StateSpec } from '../support/qa-visual.js'
import { stubNativeDialogs } from '../support/question-support.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher } from '../web3/app-update-support.js'
import { originOf } from '../../src/main/integrations/install-entry-points.js'
import { IPFS_GUI } from '../../src/packages/ipfs/gui/paths.js'
import { IPFS_PACKET } from '../../src/packages/ipfs/listing.js'

const IPFS_GUI_URL = `${originOf(IPFS_PACKET)}/${IPFS_GUI}`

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

const TAB_NOTE = 'The window is one tab on the package page: its address bar reads the address of the package, and there is no Settings sidebar, only a thin header across the top of the page and a body under it.'

for (const scheme of SCHEMES) {
  it(`orivon://integrations/GUI/<name> draws the package a name stands for, in each state it can be in (${scheme})`, async () => {
    const rig = await startPackageSites()
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: PACKAGE_NAMES, owners: ownedByPublisher(...Object.keys(PACKAGE_NAMES)), seed: seedCatalogue, scheme,
        // The IPFS package's page is drawn by its node's declaration, which a test build leaves off unless a stand-in node is named: the rig's gateway, which holds the sites the run adds.
        env: { ORIVON_TEST_IPFS_NODE: rig.gateway.url } })
      const running = app
      await stubNativeDialogs(running)
      const chrome = findChrome(running)
      await runPhase('visual states of the package page', async (check) => {
        check('the first site is added', await addSite(running, ORIGIN_GUI, 1))
        check('the second site is added', await addSite(running, ORIGIN_PLAIN, 2))

        await openPackagePage(running, chrome, 'orivon.ipfs')
        check('the IPFS package\'s own page is drawn with its pinning section', await waitFor(async () => (await drawnPage(running, IPFS_GUI_URL)?.locator('#pinning-form').count()) === 1, 60_000))
        await state(check, running, `package-gui-built-in-${scheme}`, {
          expected: `${TAB_NOTE} The header, on a panel-coloured band with a thin line under it, has a round-cornered tile with the IPFS mark at its left, then the bold title "IPFS", under it the name "orivon.ipfs" in a monospace face and the grey words "From ipfs.orivon.eth" with its verified mark, and at the right end two small buttons, "Info" and "Integrations". Under the header the top of the body is the own page of the package, laid over it, with the heading "Your IPFS node" (its heading, a grey sentence that the settings are kept by this package, a smaller muted line under it that names by host the public gateways and the IPNS name services the package asks, and three rows in a card: the lookup service switch, the relay text box and the keep-announced switch) and the page goes on below the part in view, as the scrollbar at the right edge of the body shows: its section "Pinning service" follows the card, out of sight until the page scrolls. The page scrolls by itself under the header, in a column no wider than a reading column and starting at the left, with nothing cut and nothing over the header.`,
          action: 'Opened orivon://integrations/GUI/orivon.ipfs from the shell.'
        })

        await openPackagePage(running, chrome, PKG_GUI)
        check('the package\'s own page is drawn', await waitFor(() => drawnPage(running, PAGE_URL) !== undefined, 60_000) && (await drawnPage(running, PAGE_URL)?.locator('#package-page').count()) === 1)
        await state(check, running, `package-gui-installed-${scheme}`, {
          expected: `${TAB_NOTE} The header shows the letter tile or mark of the package "Paged", its name "${PKG_GUI}" in monospace and the words "From pkgguia.eth" with the site name in bolder text, and the buttons "Info" and "Integrations" at the right. Under it, filling the rest of the page edge to edge and starting right under the header's line, is the package's own page: white or dark as the fixture draws it (a plain white page), with the heading "The page of the package" and the line "Drawn from the bundle its site pinned." at its top left. Nothing of the package page's body shows around it and the header is not covered.`,
          action: 'Added two fixture sites, one that pins a page of its own and one that does not, then opened orivon://integrations/GUI/com.example.withpage.'
        })

        const plain = await openPackagePage(running, chrome, PKG_PLAIN)
        await plain.waitForSelector('.gui-state .btn')
        await state(check, running, `package-gui-no-gui-${scheme}`, {
          expected: `${TAB_NOTE} The header shows the package "Plain", its name "${PKG_PLAIN}" and "From pkgguib.eth", with the buttons "Info" and "Integrations". Under it, at the top left of the body, the sentence "This package has no GUI" and under it one filled button "Go back to Integrations". Nothing else is drawn and nothing overlaps or is cut.`,
          action: 'Opened orivon://integrations/GUI/com.example.nopage, the package of an installed site that pins no page.'
        })

        const listed = await openPackagePage(running, chrome, PKG_LISTED)
        await listed.waitForSelector('.gui-card')
        await state(check, running, `package-gui-listed-${scheme}`, {
          expected: `${TAB_NOTE} The header shows a letter tile, the name "${PKG_LISTED}" as its title, the name again in monospace and the grey words "Not installed", and only the button "Integrations" at the right. Under it the sentence "This package exists but is not installed yet on your browser" over two framed cards of the same width, one under the other. The first has a round-cornered letter tile, the bold title "Listed package", the grey line "A package only a catalogue lists." and the line "From Fixture catalogue", a dot, the address "pkgguic.eth" in monospace, a dot and "Web3 Score: not rated", and at its right end a filled button "Install". The second has the title "Listed by content", the line "A copy that has no name to be added from.", the catalogue, an "ipfs://bafy" address that wraps inside the card and "Web3 Score: not rated", and at its right the grey words "Cannot be added from here" instead of a button. Cards share the same left and right edges and nothing overlaps or is cut.`,
          action: 'Opened orivon://integrations/GUI/com.example.listed, a package that a catalogue in the profile lists twice and no site installed.'
        })

        const none = await openPackagePage(running, chrome, 'com.example.nothing')
        await none.waitForSelector('.gui-message')
        await state(check, running, `package-gui-unlisted-${scheme}`, {
          expected: `${TAB_NOTE} The header shows a letter tile, the name "com.example.nothing" as its title and in monospace and the grey words "Not installed", with only the button "Integrations" at the right. Under it, at the top left of the body, the one sentence "No package of this name is installed or listed in your catalogues." and no card.`,
          action: 'Opened orivon://integrations/GUI/com.example.nothing, a name that no installed package has and no catalogue lists.'
        })
      })
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  }, QA_TEST_TIMEOUT_MS * 6)
}
