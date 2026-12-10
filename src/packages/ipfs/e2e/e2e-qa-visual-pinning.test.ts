// Visual QA of keeping a published site at a pinning service, in light and in dark, audited, compared with a machine-local pixel baseline and written to
// qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). The states: the form of the IPFS package's own page (drawn in the node declaration's session, its pinning
// section scrolled into view) before a service is named; the form after a
// service did not take the token, with the refusal under the token and what was typed in the address kept; and the section once a service is connected. The service and the IPFS node are stand-ins of the suite, and every place a port is drawn is left out of the comparison.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { startFixturePinningService } from '../../../../test/apps/pinning-service/service.mjs'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { captureState, checkState, prepareWindow, SCHEMES } from '../../../../test/support/qa-visual.js'
import type { Check, Rect, StateSpec } from '../../../../test/support/qa-visual.js'
import { answerQuestion } from '../../../../test/support/question-support.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { drawnPage, openPackagePage } from '../../../../test/support/package-gui-support.js'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import { IPFS_GUI } from '../gui/paths.js'
import { IPFS_PACKET } from '../listing.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const TALL = { width: 1280, height: 1000 }
const RELAY = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
const IPFS_GUI_URL = `${originOf(IPFS_PACKET)}/${IPFS_GUI}`

/** The package's own page, drawn in the node declaration's session over the package page's body: its pinning section is the form, once the pinning integration has said what it keeps. */
async function openSection (app: ElectronApplication, chrome: Page): Promise<Page> {
  await openPackagePage(app, chrome, 'orivon.ipfs')
  expect(await waitFor(() => drawnPage(app, IPFS_GUI_URL) !== undefined, 60_000)).toBe(true)
  const page = drawnPage(app, IPFS_GUI_URL) as Page
  await page.waitForSelector('#pinning-form, #pinning-connected', { state: 'attached' })
  await page.waitForSelector('#pinning-connect', { state: 'visible' })
  return page
}

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app, TALL)
  checkState(check, await captureState(app, name, spec))
}

/**
 * The box of every element `selector` matches, in window coordinates: a page is a view of the window, so its own coordinates are moved by those of the view
 * that shows it (the package page or Settings, whichever `settings` is: the two sit at different heights under the tab strip and the toolbar). The boxes are
 * read in one step of the page, because the section is drawn again each time main answers a status read: a node found before that redraw has no box after it,
 * and a box asked for node by node comes back null whenever a redraw falls between two of the asks. A page no view shows is an error, never an offset of zero.
 */
async function rectsOf (app: ElectronApplication, settings: Page, selector: string): Promise<Rect[]> {
  await settings.waitForSelector(selector, { state: 'attached' })
  const boxes = await settings.evaluate((found) => [...document.querySelectorAll(found)].map((element) => {
    const { x, y, width, height } = element.getBoundingClientRect()
    return { x, y, width, height }
  }), selector)
  if (boxes.length === 0) throw new Error(`nothing on the page matches ${selector}`)
  const view = await app.evaluate(({ BaseWindow }, url) => {
    const [win] = BaseWindow.getAllWindows()
    const views = (win?.contentView.children ?? []) as unknown as Array<{ getBounds: () => { x: number, y: number }, getVisible: () => boolean, webContents?: { getURL: () => string } }>
    return views.find((v) => v.getVisible() && v.webContents?.getURL() === url)?.getBounds() ?? null
  }, settings.url())
  if (view === null) throw new Error(`no view of the window shows ${settings.url()}, so its boxes cannot be placed in the window`)
  return boxes.map((box) => {
    const x = Math.floor(view.x + box.x)
    const y = Math.floor(view.y + box.y)
    return { x, y, width: Math.ceil(view.x + box.x + box.width) - x, height: Math.ceil(view.y + box.y + box.height) - y }
  })
}

/** The box of the first element `selector` matches, in window coordinates. */
async function rectOf (app: ElectronApplication, settings: Page, selector: string): Promise<Rect> {
  const [first] = await rectsOf(app, settings, selector)
  return first as Rect
}

/** The pinning section at the top of the package's own page, nothing focused and the pointer in the empty margin, so no control wears its hover or focus look. */
async function rest (settings: Page): Promise<void> {
  await settings.evaluate(() => {
    const heading = [...document.querySelectorAll('h2')].find((each) => each.textContent === 'Pinning service')
    if (heading === undefined) throw new Error('the page has no Pinning service heading')
    heading.scrollIntoView({ block: 'start' })
    const active = document.activeElement
    if (active instanceof HTMLElement) active.blur()
  })
  await settings.mouse.move(1270, 20)
}

for (const scheme of SCHEMES) {
  it(`the IPFS package page shows the pinning service form, a refused token and the connected service (${scheme})`, async () => {
    const service = await startFixturePinningService()
    // The node's declaration draws the package's page, and a test build leaves it off unless a stand-in node is named.
    const standIn = await startNamedGateway({})
    const { app, chrome } = await launchShell({ scheme, env: { ORIVON_TEST_PASSWORD_KEYRING: '1', ORIVON_TEST_IPFS_NODE: standIn.url } })
    try {
      await runPhase('visual states of the form, the refusal and the connection', async (check) => {
        const settings = await openSection(app, chrome)
        await prepareWindow(app, TALL)
        await rest(settings)
        await state(check, app, `pinning-setting-empty-${scheme}`, {
          expected: 'orivon://integrations/GUI/orivon.ipfs is open in the package page: no Settings sidebar, a thin header band with the IPFS mark in a round-cornered tile at its left, the bold title "IPFS", under it the name "orivon.ipfs" in code type and the words "From ipfs.orivon.eth" with its verified mark, and the buttons "Info" and "Integrations" at its right. Under the header the body is the own page of the package, laid over it and scrolled by itself to its end: the bottom of the card of the node\'s settings is at the top, and under it the section "Pinning service" with its heading and an intro sentence that says a pinning service keeps a copy of a site you published so it stays reachable while this computer is off, that you choose it and pay it, and that Orivon asks it nothing until you connect one. The row "Pinning service" has a long help paragraph, and under it in the same row a form with three labelled fields: "Service address", "Gateway address, if the service has one" and "Access token" (its characters would show as dots), each empty with a grey placeholder, and a primary button "Connect". The row "Which service" follows with its help, which names two example services. Nothing is cut off or overlapping.',
          action: 'Opened orivon://integrations/GUI/orivon.ipfs in a test build with a stand-in IPFS node and no pinning service connected, and scrolled the package\'s own page to its pinning section, which is the end of the page.'
        })

        await settings.fill('#pinning-url', service.url)
        await settings.fill('#pinning-gateway-url', service.url)
        await settings.fill('#pinning-token', 'a-token-this-service-never-made')
        await settings.click('#pinning-connect')
        // The service is on this computer, so the person is asked about its address once, before anything is sent to it.
        await answerQuestion(app, 'Allow')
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
        check('the service is connected', await waitFor(async () => await settings.locator('#pinning-connected').isVisible()))
        await rest(settings)
        await state(check, app, `pinning-setting-connected-${scheme}`, {
          expected: 'The same section with the form replaced by the connection: a line "Connected to 127.0.0.1:" and the port, a muted line "Its gateway, used to check a folder is served: 127.0.0.1:" and the port, a muted line "The token is kept in this computer\'s system keyring.", a muted line that forgetting the service does not remove what it holds, and a small button "Forget this service". No field and no token are shown.',
          action: 'Pressed Connect again with the token the stand-in service takes. The port, which the OS picks, is left out of the comparison.',
          ignore: [await rectOf(app, settings, '#pinning-host'), await rectOf(app, settings, '#pinning-gateway')]
        })
      })
    } finally {
      await closeElectron(app)
      await Promise.all([service.close(), standIn.close()])
    }
  }, QA_TEST_TIMEOUT_MS)
}
