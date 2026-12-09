// Visual QA of naming a Swarm node of one's own and publishing through it, in light and in dark, audited, compared with a machine-local pixel
// baseline and written to qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). The states: the row on the Swarm package page
// with no node named; the same row after an address that answers as something other than a Swarm node; after a node in restricted mode was named with
// its token; with that node chosen to publish; and the sheet that asks for the person's yes, which names the node. The Swarm nodes are stand-ins of
// the suite whose ports change with every run, so the places an address is drawn are left out of the comparison.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { GRANTS, keepFolder, startWorld } from '../../../../test/integrations/swarm-publish-support.js'
import { choose, nameNode, OWN_TOKEN, startImpostor, startOwnBee } from '../../../../test/integrations/swarm-own-node-support.js'
import { runCode, openSite, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, StepOutcome } from '../../../../test/integrations/code-support.js'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { captureState, checkState, prepareWindow, SCHEMES } from '../../../../test/support/qa-visual.js'
import type { Check, Rect, StateSpec } from '../../../../test/support/qa-visual.js'
import { answerQuestion, noNativeDialogs, panelFits, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { openPackagePage } from '../../../../test/support/package-gui-support.js'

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

const upload = async (site: AppServer, view: Page, cid: string): Promise<StepOutcome> => (await runCode(site, view, 'SWARM_0_2', [{ fn: 'upload', args: [cid] }])).steps[0] as StepOutcome

for (const scheme of SCHEMES) {
  it(`naming a Swarm node of one's own shows the empty row, the refusal of something that is not a Swarm node, the node kept with its token, the node chosen, and the sheet that names it (${scheme})`, async () => {
    const world = await startWorld()
    const bee = await startOwnBee({ token: OWN_TOKEN })
    const impostor = await startImpostor()
    const { app, chrome } = await launchShell({ scheme, env: world.env })
    const servers: AppServer[] = []
    try {
      await stubNativeDialogs(app)
      expect(await verifierListening(app)).toBe(true)
      await runPhase('visual states of naming a Swarm node and publishing through it', async (check) => {
        const settings = await openPackagePage(app, chrome, 'orivon.swarm')
        await settings.waitForSelector('#own-node-state')
        const address = async (): Promise<Rect> => await rectIn(app, settings, '#own-node-address', 'orivon://integrations/GUI/')

        await rest(settings)
        check('no node is named and the person is told whose node publishes', /No node of yours is named\. Orivon's own node publishes\./.test((await settings.locator('#own-node-state').textContent()) ?? ''))
        await state(check, app, `swarm-own-node-empty-${scheme}`, {
          expected: 'orivon://integrations/GUI/orivon.swarm (the package page: no Settings sidebar, a thin header band with the Swarm mark, the title "Swarm", the name "orivon.swarm" and the words "From swarm.orivon.eth"), scrolled so the row "Publish through a node of your own" is in the middle of the window, with its help on the right. Next to it, the line "No node of yours is named. Orivon\'s own node publishes."; a labelled box "Address of your node" that is empty and shows the greyed example http://127.0.0.1:1633 with a hint under it about typing a home-network address as numbers and starting any other with https://; a labelled password box "Token" that is empty with its hint about restricted mode; a primary button "Check and keep" and no "Forget this node" button; then "Publish through" and two buttons, "Orivon\'s own node" in the primary colour and pressed, and "Your node" dimmed as disabled. Nothing is drawn in the danger colour and nothing is cut off.',
          action: 'Opened the Swarm package page on a profile that has never named a node.'
        })

        const refusal = await nameNode(settings, impostor.origin)
        check('something that is not a Swarm node is refused in words and nothing is kept', /not as a Swarm node/.test(refusal) && /No node of yours is named/.test((await settings.locator('#own-node-state').textContent()) ?? ''), refusal)
        await rest(settings)
        await state(check, app, `swarm-own-node-refused-${scheme}`, {
          expected: 'The same row. The address box holds the address that was typed (left out of the comparison). Under the buttons a line in the danger colour reads "Something answered, but not as a Swarm node, so Orivon kept nothing. The address of a Bee node ends at its port, like http://127.0.0.1:1633." The state line above still says no node is named, there is no "Forget this node" button, and "Your node" is still dimmed.',
          action: 'Typed the address of a stand-in server that answers every request with a web page and pressed Check and keep.',
          ignore: [await address()]
        })

        const kept = await nameNode(settings, bee.origin, OWN_TOKEN)
        check('a node in restricted mode is kept once it answers with its token', /answered as a Swarm node/.test(kept), kept)
        check('the token is not shown again', (await settings.locator('#own-node-token').inputValue()) === '' && !(await settings.locator('#row-swarm-own-node').innerHTML()).includes(OWN_TOKEN))
        await rest(settings)
        await state(check, app, `swarm-own-node-kept-${scheme}`, {
          expected: 'The same row. The state line reads "Your node answered as a Swarm node." The address box holds the node\'s address (left out of the comparison); the token box is empty and its hint says a token is kept for this node and is not shown again (and, when this computer has no keyring, that it lasts until Orivon closes). Under the buttons a line in the muted colour repeats that the node answered as a Swarm node. A "Forget this node" button sits beside "Check and keep". Under "Publish through", "Orivon\'s own node" is still the pressed primary button and "Your node" is now enabled. Nothing is drawn in the danger colour.',
          action: 'Typed the address and the token of a stand-in node in restricted mode and pressed Check and keep.',
          ignore: [await address()]
        })

        await choose(settings, 'own')
        await rest(settings)
        await state(check, app, `swarm-own-node-chosen-${scheme}`, {
          expected: 'The same row, with "Your node" now the pressed primary button under "Publish through" and "Orivon\'s own node" the plain one. The line in the muted colour under the buttons now reads "Your node publishes." The address box holds the node\'s address (left out of the comparison).',
          action: 'Pressed "Your node".',
          ignore: [await address()]
        })

        // The sheet names the node.
        const { site, view } = await openSite(app, chrome, 'qa-own-node', GRANTS)
        servers.push(site)
        const cid = await keepFolder(site, view, GOOD)
        await prepareWindow(app, TALL)
        const asking = upload(site, view, cid)
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the sheet says the site goes through the person\'s own node', said.title === 'Publish this site to Swarm?' && said.message.includes(`through your own Swarm node at ${bee.origin}`) && said.facts.length === 4 && said.facts.some((fact) => /cannot be taken back/.test(fact)), JSON.stringify(said))
        check('the card sits inside its view', (await panelFits(panel)).fits)
        await state(check, app, `swarm-own-node-sheet-${scheme}`, {
          expected: 'The site\'s page (a plain page that reads "app") behind, and a question panel under the address pill at the top left. Its heading reads "Publish this site to Swarm?", with the site\'s own address as the origin line above it (left out of the comparison); under it, in the warning colour, the sentence that the site wants to upload a folder it keeps on this computer to the Swarm network through the person\'s own Swarm node at its address (left out of the comparison), and that it is paid for with the storage on the node; four fact lines: Folder (the short content id and "2 files"), Upload (the size to Swarm under the batch\'s short id, 5e5e5e5e...5e5e, with its room and days left), Stays and "It cannot be taken back" (copies other people fetch stay with them); a link "Open a preview of what will be published"; two buttons, "Not now" with the focus ring and "Publish" in the primary colour. Nothing is cut off, and the four fact lines are the same as on the sheet for the browser\'s own node.',
          action: 'Chose the stand-in node of the person on the Swarm package page; a site granted the publish group kept a two-file folder and asked to upload it; the sheet\'s guard has run out.',
          pointer: 'keep',
          ignore: [SITE_ADDRESS, await rectIn(app, panel, '.q-origin', 'overlay=question'), await rectIn(app, panel, '.q-message', 'overlay=question')]
        })
        await answerQuestion(app, 'Not now')
        check('declining the sheet sent nothing to either node', (await asking).ok && bee.posts('/bzz').length === 0 && world.node.posts('/bzz').length === 0)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
      await Promise.all(servers.map(async (server) => { await server.close() }))
      await Promise.all([world.close(), bee.close(), impostor.close()])
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
