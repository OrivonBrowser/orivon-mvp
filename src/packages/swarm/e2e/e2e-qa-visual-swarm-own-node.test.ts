// Visual QA of naming a Swarm node of one's own and publishing through it, in light and in dark, audited, compared with a machine-local pixel
// baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). The states: the row on the Swarm package page
// with no node named; the same row after an address that answers as something other than a Swarm node; after a node in restricted mode was named with
// its token; with that node chosen to publish; and the gate's sheet that asks for the person's yes before the Swarm node's page uploads a folder to it. The Swarm nodes are
// stand-ins of the suite whose ports change with every run, so the places an address is drawn are left out of the comparison.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { GRANTS_NEW, stageFolder, startPageWorld } from '../../../../test/integrations/swarm-publish-support.js'
import { choose, nameNodeAsking, openOwnNodeRow, OWN_TOKEN, startImpostor, startOwnBee } from '../../../../test/integrations/swarm-own-node-support.js'
import { SWARM_GUI_URL } from './swarm-node-page.test-helpers.js'
import { NODE_WORDS, OWN_LISTED } from '../gui/words.js'
import { runCode, openSite, useAnswersOnce, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, StepOutcome } from '../../../../test/integrations/code-support.js'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { captureState, checkState, prepareWindow, SCHEMES } from '../../../../test/support/qa-visual.js'
import type { Check, Rect, StateSpec } from '../../../../test/support/qa-visual.js'
import { answerQuestion, noNativeDialogs, panelFits, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const TALL = { width: 1280, height: 1000 }
/** The address pill of the site's page: its port changes on every run. */
const SITE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }
const GOOD = { 'index.html': '<!doctype html><title>garden</title><body>tomatoes in May</body>', 'style.css': 'body { color: #123 }' }

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app, TALL)
  checkState(check, await captureState(app, name, spec))
}

/** An element's box in window coordinates: a page of the shell is a view of the window, so its own coordinates are moved by the view's. */
async function rectIn (app: ElectronApplication, page: Page, selector: string, part: string): Promise<Rect> {
  const box = await page.locator(selector).first().boundingBox() as Rect
  const view = await app.evaluate(({ BaseWindow }, urlPart) => {
    const [win] = BaseWindow.getAllWindows()
    const views = (win?.contentView.children ?? []) as unknown as Array<{ getBounds: () => { x: number, y: number }, webContents?: { getURL: () => string } }>
    return views.find((v) => (v.webContents?.getURL() ?? '').includes(urlPart))?.getBounds() ?? { x: 0, y: 0 }
  }, part)
  const x = Math.floor(view.x + box.x)
  const y = Math.floor(view.y + box.y)
  return { x, y, width: Math.ceil(view.x + box.x + box.width) - x, height: Math.ceil(view.y + box.y + box.height) - y }
}

/** The row of the node at the middle of the page, nothing focused and the pointer in the empty margin, so no control wears its hover or focus look. */
async function rest (settings: Page): Promise<void> {
  await settings.evaluate(() => {
    document.querySelector('#row-swarm-own-node')?.scrollIntoView({ block: 'center' })
    const active = document.activeElement
    if (active instanceof HTMLElement) active.blur()
  })
  await settings.mouse.move(1270, 20)
}

/** Waits until the storage row is drawn for the node the person chose: the line of the browser's own node, and under it the line that names the storage of the person's own node over its batch. */
async function storageOfOwnNodeShown (settings: Page): Promise<boolean> {
  return await settings.waitForFunction(({ line, listed }) => document.querySelector('#storage-node')?.textContent === line && (document.querySelector('#storage-batches')?.textContent ?? '').startsWith(listed) && document.querySelector('#storage-batches .storage-batch') !== null, { line: NODE_WORDS.ready, listed: OWN_LISTED }).then(() => true, () => false)
}

const upload = async (site: AppServer, view: Page, id: string): Promise<StepOutcome> => (await runCode(site, view, 'SWARM_0_4', [{ fn: 'upload', args: [id] }], { words: true })).steps[0] as StepOutcome

for (const scheme of SCHEMES) {
  it(`naming a Swarm node of one's own shows the empty row, the refusal of something that is not a Swarm node, the node kept with its token, the node chosen, and the sheet that names it (${scheme})`, async () => {
    const world = await startPageWorld()
    const bee = await startOwnBee({ token: OWN_TOKEN })
    const impostor = await startImpostor()
    const { app, chrome } = await launchShell({ scheme, env: world.env })
    const servers: AppServer[] = []
    try {
      await stubNativeDialogs(app)
      expect(await verifierListening(app)).toBe(true)
      await runPhase('visual states of naming a Swarm node and publishing through it', async (check) => {
        const settings = await openOwnNodeRow(app, chrome)
        const address = async (): Promise<Rect> => await rectIn(app, settings, '#own-node-address', SWARM_GUI_URL)

        await rest(settings)
        check('no node is named and the person is told whose node publishes', /No node of yours is named\. Orivon's own node publishes\./.test((await settings.locator('#own-node-state').textContent()) ?? ''))
        await state(check, app, `swarm-own-node-empty-${scheme}`, {
          expected: 'orivon://integrations/GUI/orivon.swarm (the package page: no Settings sidebar, a thin header band with the Swarm mark, the title "Swarm", the name "orivon.swarm" and the words "From swarm.orivon.eth"), scrolled so the row "Publish through a node of your own" is in the middle of the window, with its help on the right. Next to it, the line "No node of yours is named. Orivon\'s own node publishes."; a labelled box "Address of your node" that is empty and shows the greyed example http://127.0.0.1:1633 with a hint under it about typing a home-network address as numbers and starting any other with https://; a labelled password box "Token" that is empty with its hint about restricted mode; a primary button "Check and keep" and no "Forget this node" button; then "Publish through" and two buttons, "Orivon\'s own node" in the primary colour and pressed, and "Your node" dimmed as disabled. Nothing is drawn in the danger colour and nothing is cut off.',
          action: 'Opened the Swarm package page on a profile that has never named a node.'
        })

        const refusal = (await nameNodeAsking(app, settings, impostor.origin)).words
        check('something that is not a Swarm node is refused in words and nothing is kept', /not as a Swarm node/.test(refusal) && /No node of yours is named/.test((await settings.locator('#own-node-state').textContent()) ?? ''), refusal)
        await rest(settings)
        await state(check, app, `swarm-own-node-refused-${scheme}`, {
          expected: 'The same row. The address box holds the address that was typed (left out of the comparison). Under the buttons a line in the danger colour reads "Something answered, but not as a Swarm node, so Orivon kept nothing. The address of a Bee node ends at its port, like http://127.0.0.1:1633." The state line above still says no node is named, there is no "Forget this node" button, and "Your node" is still dimmed.',
          action: 'Typed the address of a stand-in server that answers every request with a web page and pressed Check and keep.',
          ignore: [await address()]
        })

        const kept = (await nameNodeAsking(app, settings, bee.origin, OWN_TOKEN)).words
        check('a node in restricted mode is kept once it answers with its token', /answered as a Swarm node/.test(kept), kept)
        check('the token is not shown again', (await settings.locator('#own-node-token').inputValue()) === '' && !(await settings.locator('#row-swarm-own-node').innerHTML()).includes(OWN_TOKEN))
        await rest(settings)
        await state(check, app, `swarm-own-node-kept-${scheme}`, {
          expected: 'The same row. The state line reads "Your node answered as a Swarm node." The address box holds the node\'s address (left out of the comparison); the token box is empty and its hint says a token is kept for this node and is not shown again (and, when this computer has no keyring, that it lasts until Orivon closes). Under the buttons a line in the muted colour repeats that the node answered as a Swarm node. A "Forget this node" button sits beside "Check and keep". Under "Publish through", "Orivon\'s own node" is still the pressed primary button and "Your node" is now enabled. Nothing is drawn in the danger colour.',
          action: 'Typed the address and the token of a stand-in node in restricted mode and pressed Check and keep.',
          ignore: [await address()]
        })

        await choose(settings, 'own')
        // The button is pressed when the form's answer arrives; the storage row above is drawn again when the node's page sends the new view, a moment apart, and it grows by the card of the node's batch: `rest` would centre the row before that.
        check('the storage row names the storage of the person\'s own node under the line that says the Swarm node runs', await storageOfOwnNodeShown(settings), (await settings.locator('#storage-batches').textContent()) ?? '')
        await rest(settings)
        await state(check, app, `swarm-own-node-chosen-${scheme}`, {
          expected: 'The same row, with "Your node" now the pressed primary button under "Publish through" and "Orivon\'s own node" the plain one. The line in the muted colour under the buttons now reads "Your node publishes." The address box holds the node\'s address (left out of the comparison). Above the row the "Check again" button, cut by the top of the window, is followed by the line "The storage of your own node:" over one card, "Ready to upload to." in the positive colour above "Holds about 8.3 GB. 0% of its fullest part used. 30 days left."',
          action: 'Pressed "Your node".',
          ignore: [await address()]
        })

        // The gate's sheet, over the site's page, before the Swarm node's page is asked to upload anything to the node the person chose.
        const { site, view } = await openSite(app, chrome, 'qa-own-node', GRANTS_NEW)
        servers.push(site)
        expect(await useAnswersOnce(site, view, 'SWARM_0_4', ['publish'])).toBe(true)
        const staged = await stageFolder(site, view, GOOD)
        await prepareWindow(app, TALL)
        const asking = upload(site, view, staged.id)
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the sheet is the gate\'s: it names the standard, says the files stay fetchable for good and asks Allow or Not now', said.title === 'Allow this?' && said.warning && said.buttons.join('|') === 'Not now|Allow' && said.facts[0] === 'Standard: Swarm' && /Publish files to Swarm[\s\S]*cannot be taken back/.test(`${said.message} ${said.detail}`), JSON.stringify(said))
        check('the sheet shows no id, reference or address of the node', !JSON.stringify(said).includes(staged.id) && !/[0-9a-f]{64}/.test(JSON.stringify(said)) && !JSON.stringify(said).includes(String(bee.port)), JSON.stringify(said))
        check('the card sits inside its view', (await panelFits(panel)).fits)
        await state(check, app, `swarm-own-node-sheet-${scheme}`, {
          expected: 'The site\'s own page behind (a white page reading "app") and a question panel under the address pill at the top left. The site\'s own address is the origin line at its top (left out of the comparison), then the heading "Allow this?"; under it, in the warning colour with a "High" risk pill at its right, "This site asks to: Publish files to Swarm. What it does may not be possible to take back."; then three lines: "Standard:" in the muted colour and "Swarm" in the ordinary colour; "What the integration learns:" in the muted colour and, in the ordinary colour, the files the site hands over and when, the references and feed addresses it gets, in that site\'s own space on the computer of whoever answers; never another site\'s; and "What this tells about you:" with, in the muted colour, that this computer uploads these files, or makes a lasting address for them, to the Swarm network; what is uploaded stays fetchable and cannot be taken back; two buttons at the bottom right, "Not now" with the focus ring and "Allow" in the primary colour. The sheet is the same as for the browser\'s own node and shows no id, reference, address or file name. Nothing is cut off.',
          action: 'Chose the stand-in node of the person on the Swarm package page; a site granted the publish group of SWARM_0_4 handed the Swarm node\'s page a two-file folder in pieces and asked to upload it; the sheet\'s guard has run out.',
          pointer: 'keep',
          ignore: [SITE_ADDRESS, await rectIn(app, panel, '.q-origin', 'overlay=question')]
        })
        await answerQuestion(app, 'Not now')
        const declined = await asking
        check('declining the sheet sent nothing to either node', declined.ok && (declined.value as { verdict?: string }).verdict === 'declined' && bee.posts('/bzz').length === 0 && world.node.posts('/bzz').length === 0, JSON.stringify(declined))
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
      await Promise.all(servers.map(async (server) => { await server.close() }))
      await Promise.all([world.close(), bee.close(), impostor.close()])
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
