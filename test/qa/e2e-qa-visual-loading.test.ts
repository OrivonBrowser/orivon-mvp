// Visual QA of Settings > Web3 > Load sites from: the table at its default order, with a row lifted mid-drag, and with
// the HTTP row switched on; of a name loaded from its server record (the red Unprotected mark) and the page that offers a
// server set to Ask; and of a site holding a broad grant held back from its server (the question and the holding page), each in
// light and in dark, audited, compared with a machine-local pixel baseline and
// written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them).
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { DEFAULT_LOAD_ORDER, encodeLoadOrder, setMode } from '../../src/protocols/resolution/load-order.js'
import { clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer } from '../support/qa-helpers.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from '../support/qa-visual.js'
import { answerAccepting, questionGone, readQuestion, stubNativeDialogs } from '../support/question-support.js'
import { waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { savedGrants } from '../web3/first-visit-support.js'
import { chooseLoadFrom, heldQuestion, HOLDING_TITLE, pressHeld, startReaskRig } from '../web3/reask-support.js'
import { openSettings } from '../support/web3sites-kept-support.js'

const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const ROWS = '#row-web3-load-order .lo-row'

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

/** Shows the table from its top edge and leaves the pointer in the empty margin, so no row wears the hover look. */
async function showTable (settings: Page): Promise<void> {
  await settings.evaluate(() => { document.getElementById('row-web3-load-order')?.scrollIntoView({ block: 'start' }) })
  await settings.evaluate(() => { const active = document.activeElement; if (active instanceof HTMLElement) active.blur() })
  await settings.mouse.move(1270, 20)
}

for (const scheme of SCHEMES) {
  it(`Settings > Web3 > Load sites from looks right at its default, mid-drag and with HTTP switched on (${scheme})`, async () => {
    const { app, chrome } = await launchShell({ scheme })
    try {
      await runPhase('visual states of the load order table', async (check) => {
        const settings = await openSettings(app, chrome, '/web3')
        await settings.waitForSelector(ROWS)
        await prepareWindow(app)
        await showTable(settings)
        check('six rows are drawn', await settings.locator(ROWS).count() === 6)
        await state(check, app, `settings-web3-load-order-${scheme}`, {
          expected: 'orivon://settings/web3 is open with the row "Load sites from" at the top of the page: its help text, then "In this order" on the left and the muted hint "Drag", a dotted-grip character and "or press Alt+Up / Alt+Down" on the right, then one framed list of six rows of the same height, each starting with a small grip of dots. 1 "Site Owner Default" (no badge) with a grey note and the control On | Off with On chosen. 2 an "IPFS" badge, "Orivon\'s IPFS node", a grey note starting "Verified. Runs on this computer", and On | Ask | Off with On chosen. 3 "Swarm", "Orivon\'s Swarm node", On chosen. 4 "IPFS", "Public gateways", Ask chosen. 5 "HTTPS", "The site\'s server", On chosen. 6 "HTTP", "The site\'s server", a red "Unprotected" badge before its note, and the row dimmed with Off chosen. The sources, notes and controls line up in columns, long notes end in an ellipsis and nothing wraps or overlaps. No red wash, no warning line and no "Restore the recommended order" link are shown. The rows below the list (lookup service, your IPFS node, the Swarm switch) follow under it.',
          action: 'Opened orivon://settings/web3 on a fresh profile and scrolled the Load sites from row to the top.'
        })

        const grip = await settings.locator(`${ROWS}[data-id="https"] .drag-grip`).boundingBox()
        const above = await settings.locator(`${ROWS}[data-id="swarm-node"]`).boundingBox()
        if (grip === null || above === null) throw new Error('the table is not drawn')
        await settings.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
        await settings.mouse.down()
        await settings.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 - 12, { steps: 3 })
        await settings.mouse.move(grip.x + grip.width / 2, above.y + 6, { steps: 8 })
        check('the HTTPS row is lifted and a drop line is drawn', await waitFor(async () => await settings.locator(`${ROWS}.drag-lifted`).count() === 1 && await settings.locator('.lo-list .drop-line:not([hidden])').count() === 1))
        await state(check, app, `settings-web3-load-order-dragging-${scheme}`, {
          expected: 'The same list with the "HTTPS" row lifted: it has a soft shadow and sits above its neighbours, and a thin line in the accent colour marks the gap above the "Swarm" row, between the "Orivon\'s IPFS node" row and the Swarm row. The other rows stay where they were and nothing else changed on the page. The pointer is the grabbing hand.',
          action: 'Pressed the HTTPS row\'s grip, moved it up to the top edge of the Swarm row and held the button.'
        })
        await settings.keyboard.press('Escape')
        await settings.mouse.up()
        check('Escape set the row down', await waitFor(async () => await settings.locator(`${ROWS}.drag-lifted`).count() === 0))

        await settings.mouse.move(1270, 20)
        await settings.locator(`${ROWS}[data-id="http"] .segmented button`, { hasText: /^On$/ }).click()
        await settings.locator(`${ROWS}[data-id="http"] .segmented button.armed`).click()
        check('the HTTP row is on and marked', await waitFor(async () => await settings.locator(`${ROWS}[data-id="http"].unprotected`).count() === 1 && await settings.locator('#row-web3-load-order .lo-warning').isVisible()))
        await showTable(settings)
        await state(check, app, `settings-web3-load-order-http-on-${scheme}`, {
          expected: 'The same list with the "HTTP" row switched on: the row has a light red wash, is no longer dimmed, its "Unprotected" badge is red and On is chosen in a red tint. Under the list a red line reads "HTTP sites load under their name in a secure tab, yet anyone on the network can change them. Such a page is marked Unprotected." The other five rows are as before, nothing overlaps, no "Press again" is left on any button, and no "Restore the recommended order" link is shown, since the rows are in their recommended sequence.',
          action: 'Pressed On on the HTTP row, then pressed it again when it asked.'
        })
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}

for (const scheme of SCHEMES) {
  it(`a name loaded from its server record wears the Unprotected mark, and a server set to Ask is offered (${scheme})`, async () => {
    const server = await startServer((_req, res) => { html(res, '<!doctype html><meta charset="utf-8"><title>plain home</title><body><h1>A page from a plain HTTP server</h1><p>Nothing vouches for these bytes.</p></body>') })
    const order = encodeLoadOrder(setMode(setMode(DEFAULT_LOAD_ORDER, 'http', 'on'), 'https', 'ask'))
    const { app, chrome } = await launchShell({
      scheme,
      seedProfile: async (dir: string) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.loadOrder': order } })) },
      env: {
        ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'plain.eth': { 'content.http': `${server.origin}/` }, 'ask.eth': { 'content.https': 'https://site.example/' } }),
        ORIVON_TEST_RECORD_URLS_ON_LOOPBACK: '1'
      }
    })
    try {
      await runPhase('visual states of a name loaded from its server record', async (check) => {
        await clickAddressBarRetrying(chrome, 'plain.eth')
        check('plain.eth loads from the plain HTTP server', (await waitForTab(chrome, { title: 'plain home' }, 60_000)).ok)
        check('the address bar wears the Unprotected mark', await waitFor(async () => await chrome.evaluate(() => document.querySelector('#web3-mark')?.getAttribute('data-mark') === 'Unprotected'), 8_000))
        await state(check, app, `web3-mark-unprotected-${scheme}`, {
          expected: 'A tab at https://plain.eth/ shows the heading "A page from a plain HTTP server" and the line "Nothing vouches for these bytes." in the page area. In the address bar the name "plain.eth" is followed, at the right end of the field, by a small solid red plate that reads "Unprotected" in white, with no orange "Web2" mark beside it; the Web3 Score shield at the left end of the field is drawn in red, as for any Level 1 page. Nothing else in the toolbar is red and nothing overlaps.',
          action: 'Opened plain.eth, whose only record is a content.http record naming a plain HTTP server, with the HTTP row of the load order switched on.'
        })

        await clickAddressBarRetrying(chrome, 'ask.eth')
        check('ask.eth stops at the error page', (await waitForTab(chrome, { title: 'Cannot check this site right now' }, 60_000)).ok)
        await state(check, app, `error-page-ask-server-${scheme}`, {
          expected: 'A tab at https://ask.eth/ shows the heading "Cannot check this site right now", the line that Orivon could not get what it needs to check this site, and the name ask.eth. Below it a paragraph reads "Its server, site.example, can serve this site instead. Orivon cannot check what a server sends, so it asks first. Nothing has been sent to the server." and a bordered button reads "Load from its server once", then a muted line saying how to load this way every time. The address bar shows the orange "Web2" mark, as for any page at a name that no checked content backs, no text wraps outside the page column and nothing overlaps.',
          action: 'Opened ask.eth, whose only record is a content.https record, with the HTTPS row of the load order set to Ask.'
        })
      })
    } finally {
      await closeElectron(app)
      await server.close()
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}

/** The line of the question that names the server, whose port changes on every run. */
const UNCHECKED_SERVER_LINE: Rect = { x: 188, y: 130, width: 420, height: 60 }

for (const scheme of SCHEMES) {
  it(`a site holding a broad grant is asked before it loads from its server, and holds a page meanwhile (${scheme})`, async () => {
    const rig = await startReaskRig()
    let app: ElectronApplication | undefined
    try {
      const started = await rig.launch({ scheme })
      app = started.app
      const running = app
      const { chrome } = started
      await stubNativeDialogs(running)
      await runPhase('visual states of a site held back from its server', async (check) => {
        const userData = profileDirOf(running) as string
        await clickAddressBarRetrying(chrome, 'reask.eth')
        await answerAccepting(running)
        check('reask.eth loads from IPFS', (await waitForTab(chrome, { title: 'reask from ipfs' }, 60_000)).ok)
        check('its broad grant is saved', await waitFor(() => savedGrants(userData, 'https://reask.eth').includes('tcp.connect'), 20_000))
        check('the https row is chosen for it', await chooseLoadFrom(running, chrome, 'https'))
        const panel = await heldQuestion(running, 'reask.eth')
        if (panel === undefined) throw new Error('the question about loading from the server did not open')
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the question offers the grant and the two answers', said.choices.length === 1 && said.buttons.join('|') === 'Not now|Load from the server', JSON.stringify(said))
        check('the tab shows the holding page', (await waitForTab(chrome, { title: HOLDING_TITLE }, 60_000)).ok)
        await state(check, running, `unchecked-source-question-${scheme}`, {
          expected: 'A question panel floats over the page, directly under the address pill: a header naming reask.eth, the title "reask.eth now loads from its server", the message that Orivon cannot check what the server sends and that reask.eth holds permissions given while its files were checked, one switch row for the permission to reach any server, switched on and drawn as a warning, no note under it while the switch is on, and two readable buttons, Not now (focused) and Load from the server. Text and buttons are fully inside the panel in this colour scheme, nothing is cut, and the page behind shows the holding page.',
          action: 'Granted reask.eth everything on its first visit from IPFS, chose its https row in the site panel and waited for the question to arm.',
          ignore: [UNCHECKED_SERVER_LINE]
        })
        await pressHeld(panel, 'Not now')
        check('the question is gone', await waitFor(async () => await questionGone(running), 20_000))
        check('the holding page stays', (await waitForTab(chrome, { title: HOLDING_TITLE }, 20_000)).ok)
        await state(check, running, `unchecked-source-holding-page-${scheme}`, {
          expected: 'A tab at https://reask.eth/ shows the heading "Orivon is asking before this site loads from its server", under it the paragraph that the name\'s next source is its server, which Orivon cannot check, that the site holds permissions it was given while its files were checked so Orivon asks first, and to answer the question above, or Try again to be asked again, and that another source can be chosen under Load from in the site panel, then the address https://reask.eth, the detail line that a source Orivon cannot check is held back until the person answers, and a Try again button. No question panel is open, the address bar names reask.eth, and nothing overlaps or is cut.',
          action: 'Pressed Not now on the question, so only the holding page is left.'
        })
      })
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  }, QA_TEST_TIMEOUT_MS * 3)
}
