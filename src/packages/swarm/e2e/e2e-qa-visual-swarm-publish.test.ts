// Visual QA of publishing a site to Swarm, in light and in dark, audited, compared with a machine-local pixel baseline and written to
// qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). The states: the browser's sheet that asks for the person's yes before the Swarm node's page uploads the folder
// a site handed it, over the site's page; the upload under way on the Swarm package page; the same upload waiting for the network's credit; the same upload done; and the same gate's
// sheet when it asks before a feed is pointed at a reference. The Swarm node is a stand-in of the suite and the site's address is a port that changes with
// every run, so the places it is drawn are left out of the comparison.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { GRANTS_NEW, stageFolder, startPageWorld } from '../../../../test/integrations/swarm-publish-support.js'
import { runCode, openSite, useAnswersOnce, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, StepOutcome } from '../../../../test/integrations/code-support.js'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { captureState, checkState, prepareWindow, SCHEMES } from '../../../../test/support/qa-visual.js'
import type { Check, Rect, StateSpec } from '../../../../test/support/qa-visual.js'
import { answerQuestion, noNativeDialogs, panelFits, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { activeTabInfo, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { openSwarmPage } from './swarm-node-page.test-helpers.js'
import { skewFixtureNodeClock } from '../../../../test/support/swarm-fixture.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const TALL = { width: 1280, height: 1000 }
/** The address pill of the site's page: its port changes on every run. */
const SITE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }
/** The chip in the address pill that says the page is waiting on the Swarm node: its mark turns, so no two captures are alike. */
const PROGRESS_CHIP: Rect = { x: 758, y: 44, width: 180, height: 24 }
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

/** The uploads list at the middle of the page, nothing focused and the pointer in the empty margin, so no control wears its hover or focus look. */
async function rest (settings: Page): Promise<void> {
  await settings.evaluate(() => {
    document.querySelector('#storage-uploads')?.scrollIntoView({ block: 'center' })
    const active = document.activeElement
    if (active instanceof HTMLElement) active.blur()
  })
  await settings.mouse.move(1270, 20)
}

const upload = async (site: AppServer, view: Page, id: string): Promise<StepOutcome> => (await runCode(site, view, 'SWARM_0_4', [{ fn: 'upload', args: [id] }], { words: true })).steps[0] as StepOutcome

for (const scheme of SCHEMES) {
  it(`publishing to Swarm shows the gate's sheet that asks, the upload under way, waiting and done on the Swarm package page, and the gate's sheet before a feed is pointed at a reference (${scheme})`, async () => {
    const world = await startPageWorld()
    const { app, chrome } = await launchShell({ scheme, env: world.env })
    const servers: AppServer[] = []
    try {
      await stubNativeDialogs(app)
      expect(await verifierListening(app)).toBe(true)
      await runPhase('visual states of publishing to Swarm', async (check) => {
        const { site, view } = await openSite(app, chrome, 'qa-publish', GRANTS_NEW)
        servers.push(site)
        expect(await useAnswersOnce(site, view, 'SWARM_0_4', ['publish'])).toBe(true)
        const staged = await stageFolder(site, view, GOOD)
        await prepareWindow(app, TALL)

        // The browser's own sheet, over the site's page, before the Swarm node's page is asked to upload anything.
        const asking = upload(site, view, staged.id)
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the sheet is the gate\'s: it names the standard, says the files stay fetchable for good and asks Allow or Not now', said.title === 'Allow this?' && said.warning && said.buttons.join('|') === 'Not now|Allow' && said.facts[0] === 'Standard: Swarm' && /Publish files to Swarm[\s\S]*cannot be taken back/.test(`${said.message} ${said.detail}`), JSON.stringify(said))
        check('the sheet shows no id or reference', !JSON.stringify(said).includes(staged.id) && !/[0-9a-f]{64}/.test(JSON.stringify(said)), JSON.stringify(said))
        const fit = await panelFits(panel)
        check('the card sits inside its view', fit.fits, fit.detail)
        await state(check, app, `swarm-publish-sheet-${scheme}`, {
          expected: 'The site\'s own page behind (a white page reading "app") and a question panel under the address pill at the top left. The site\'s own address is the origin line at its top (left out of the comparison), then the heading "Allow this?"; under it, in the warning colour with a "High" risk pill at its right, "This site asks to: Publish files to Swarm. What it does may not be possible to take back."; then three lines: "Standard:" in the muted colour and "Swarm" in the ordinary colour; "What the integration learns:" in the muted colour and, in the ordinary colour, the files the site hands over and when, the references and feed addresses it gets, in that site\'s own space on the computer of whoever answers; never another site\'s; and "What this tells about you:" with, in the muted colour, that this computer uploads these files, or makes a lasting address for them, to the Swarm network; what is uploaded stays fetchable and cannot be taken back; two buttons at the bottom right, "Not now" with the focus ring and "Allow" in the primary colour. The sheet shows no id, reference or file name. Nothing is cut off.',
          action: 'A site granted the publish group of SWARM_0_4 handed the Swarm node\'s page a two-file folder in pieces and asked to upload it; the sheet\'s guard has run out.',
          pointer: 'keep',
          ignore: [SITE_ADDRESS, await rectIn(app, panel, '.q-origin', 'overlay=question')]
        })
        const release = world.node.hold()
        await answerQuestion(app, 'Allow')
        check('the folder reached the node and it has not answered', await waitFor(() => world.node.posts('/bzz').length === 1, 15_000))

        // The upload under way, then the same upload waiting for credit, then done.
        const siteTab = (await activeTabInfo(chrome)).activeId as string
        const settings = await openSwarmPage(app, chrome)
        await settings.waitForSelector('#storage-uploads li')
        await rest(settings)
        await state(check, app, `swarm-publish-uploading-${scheme}`, {
          expected: 'orivon://integrations/GUI/orivon.swarm (the package page: no Settings sidebar, a thin header band with the Swarm mark, the title "Swarm", the name "orivon.swarm" and the words "From swarm.orivon.eth", and the buttons "Info" and "Integrations" at its right), scrolled so the new row is in the middle of the window. Under "Your storage" and its help, "The Swarm node is running." and a "Check again" button, then one card, "Ready to upload to." in the positive colour above "Holds about 8.3 GB. 0% of its fullest part used. 30 days left."; a row "Publishing to Swarm" follows with its help (the sites being uploaded now and those that just finished, and that a big upload shows as waiting when the node has used the credit its peers give), and one entry whose first line reads "Uploading" in the accent colour followed by "A folder" in the muted colour (the page reports no site) and whose second line reads "2 files, 84 bytes. Uploading 84 bytes to Swarm. A folder this size takes under a minute." The entry shows no content id, reference or batch. The row "Publish through a node of your own" follows. Nothing overlaps or is cut off.',
          action: 'Pressed Allow on the sheet; the stand-in node holds its answer to the upload; opened the Swarm package page.'
        })

        await skewFixtureNodeClock(app, 10 * 60_000)
        check('the upload is shown as waiting, not as failed', await waitFor(async () => /Waiting/.test((await settings.locator('#storage-uploads li').first().textContent()) ?? ''), 30_000))
        await rest(settings)
        await state(check, app, `swarm-publish-stalled-${scheme}`, {
          expected: 'The same page and entry, whose first line now reads "Waiting" in the warning colour with "A folder" after it in the muted colour and whose second line reads "2 files, 84 bytes. Paused while the network gives credit back before it takes more. A large folder can wait a few minutes. Nothing is lost, and the upload carries on by itself." over two lines. Nothing is drawn in the danger colour: waiting is not a failure.',
          action: 'Moved the clock of the Swarm node\'s page on ten minutes with the node still silent.'
        })

        release()
        const done = await asking
        check('the page was told the reference', done.ok && (done.value as { verdict?: string }).verdict === 'ok')
        check('the entry is shown as published', await waitFor(async () => /Published/.test((await settings.locator('#storage-uploads li').first().textContent()) ?? ''), 30_000))
        const text = (await settings.locator('#storage-uploads').textContent()) ?? ''
        check('the page shows no content id or reference', !text.includes(staged.id) && !/[0-9a-f]{64}/.test(text), text)
        await rest(settings)
        await state(check, app, `swarm-publish-published-${scheme}`, {
          expected: 'The same page: the first entry\'s first line now reads "Published" in the positive colour with "A folder" after it in the muted colour, and its second line reads "2 files, 84 bytes. Published to Swarm." No other entry is above it.',
          action: 'Released the stand-in node\'s answer; the upload ended well.'
        })

        // A feed pointed at a reference: the gate asks first, over the site's page, on the sheet every marked call has.
        await chrome.locator(`.tab[data-id="${siteTab}"]`).click()
        // Making the feed is asked about at the gate as well, at every creation: the person says yes first.
        const making = runCode(site, view, 'SWARM_0_2', [{ fn: 'feedCreate', args: ['my-site'] }])
        await answerQuestion(app, 'Allow')
        const made = await making
        check('the feed was made after the person\'s yes', made.steps[0]?.ok === true)
        const reference = 'cd'.repeat(32)
        const pointing = runCode(site, view, 'SWARM_0_2', [{ fn: 'feedUpdate', args: ['my-site', reference] }])
        const target = await waitQuestion(app)
        await target.waitForSelector('.q:not(.arming)')
        const asked = await readQuestion(target)
        check('the sheet is the gate\'s: it names the standard and the reference in short, says what it does may not be possible to take back, and offers Not now or Allow', asked.title === 'Allow this?' && asked.warning && asked.buttons.join('|') === 'Not now|Allow' && asked.facts.length === 3 && asked.facts[0] === 'Standard: Swarm' && asked.facts[1] === `Address: ${reference.slice(0, 14)}...${reference.slice(-10)}` && /Publish files to Swarm[\s\S]*cannot be taken back/.test(`${asked.message} ${asked.detail}`), JSON.stringify(asked))
        check('the sheet shows the reference in short only', !JSON.stringify(asked).includes(reference), JSON.stringify(asked))
        const targetFit = await panelFits(target)
        check('the card sits inside its view', targetFit.fits, targetFit.detail)
        await state(check, app, `swarm-publish-feed-gate-${scheme}`, {
          expected: 'The site\'s page behind and a question panel under the address pill at the top left. Its heading reads "Allow this?", with the site\'s own address as the origin line above it (left out of the comparison); under it, in the warning colour with a "High" risk pill at its right, "This site asks to: Publish files to Swarm. What it does may not be possible to take back."; then four lines: "Standard:" in the muted colour and "Swarm" in the ordinary colour; "Address:" in the muted colour and, in the ordinary colour, the start of the reference "cdcdcdcdcdcdcd", three dots and its last ten characters "cdcdcdcdcd" (the whole reference is never shown); and "What the integration learns:" in the muted colour with, in the ordinary colour, the folders the site publishes and when, the references and feed addresses it gets and how much storage is left, in that site\'s own space on this computer, never another site\'s nor a batch\'s number; and "What this tells about you:" with, in the muted colour, that this computer uploads these files to the Swarm network and pays for it with the storage you bought, and that what is uploaded stays fetchable until that storage expires and cannot be taken back; two buttons at the bottom right, "Not now" with the focus ring and "Allow" in the primary colour. Nothing is cut off. In the address pill the page\'s progress chip "Asking your Swarm node..." with a turning mark sits left of the "Web2" chip (left out of the comparison): the site\'s call waits for the answer.',
          action: 'The site made a feed and asked to point it at a reference; the gate drew its sheet and the sheet\'s guard has run out.',
          pointer: 'keep',
          ignore: [SITE_ADDRESS, PROGRESS_CHIP, await rectIn(app, target, '.q-origin', 'overlay=question')]
        })
        await answerQuestion(app, 'Not now')
        check('Not now sent nothing to the feed', (await pointing).steps[0]?.ok === false && world.node.posts('/soc').length === 0)

        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
      await Promise.all(servers.map(async (server) => { await server.close() }))
      await world.close()
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
