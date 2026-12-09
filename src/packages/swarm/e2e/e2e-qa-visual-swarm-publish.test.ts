// Visual QA of publishing a site to Swarm, in light and in dark, audited, compared with a machine-local pixel baseline and written to
// qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). The states: the sheet that asks for the person's yes, over the site's
// page; the upload under way on the Swarm package page; the same upload waiting for the network's credit; the same upload done; the sheet that
// asks before a feed is pointed at a reference the site did not upload here; and the notice that says there is no storage to publish with. The Swarm node is a stand-in of the suite and the site's address is a port that changes with
// every run, so the places it is drawn are left out of the comparison.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { GRANTS, keepFolder, startWorld } from '../../../../test/integrations/swarm-publish-support.js'
import { runCode, openSite, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, StepOutcome } from '../../../../test/integrations/code-support.js'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { captureState, checkState, prepareWindow, SCHEMES } from '../../../../test/support/qa-visual.js'
import type { Check, Rect, StateSpec } from '../../../../test/support/qa-visual.js'
import { answerQuestion, noNativeDialogs, panelFits, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { activeTabInfo, waitFor } from '../../../../test/support/smoke-helpers.mjs'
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

/** The uploads list at the middle of the page, nothing focused and the pointer in the empty margin, so no control wears its hover or focus look. */
async function rest (settings: Page): Promise<void> {
  await settings.evaluate(() => {
    document.querySelector('#storage-uploads')?.scrollIntoView({ block: 'center' })
    const active = document.activeElement
    if (active instanceof HTMLElement) active.blur()
  })
  await settings.mouse.move(1270, 20)
}

const upload = async (site: AppServer, view: Page, cid: string): Promise<StepOutcome> => (await runCode(site, view, 'SWARM_0_2', [{ fn: 'upload', args: [cid] }])).steps[0] as StepOutcome

for (const scheme of SCHEMES) {
  it(`publishing to Swarm shows the sheet that asks, the upload under way, waiting and done on the Swarm package page, and the notice when there is no storage (${scheme})`, async () => {
    const world = await startWorld()
    const { app, chrome } = await launchShell({ scheme, env: world.env })
    const servers: AppServer[] = []
    try {
      await stubNativeDialogs(app)
      expect(await verifierListening(app)).toBe(true)
      await runPhase('visual states of publishing to Swarm', async (check) => {
        const { site, view } = await openSite(app, chrome, 'qa-publish', GRANTS)
        servers.push(site)
        const cid = await keepFolder(site, view, GOOD)
        await prepareWindow(app, TALL)

        // The sheet, over the site's page, before anything is sent.
        const asking = upload(site, view, cid)
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the sheet names the folder and the files and asks Publish or Not now', said.title === 'Publish this site to Swarm?' && said.buttons.join('|') === 'Not now|Publish' && said.facts[0]?.endsWith(', 2 files') === true, JSON.stringify(said))
        const fit = await panelFits(panel)
        check('the card sits inside its view', fit.fits, fit.detail)
        await state(check, app, `swarm-publish-sheet-${scheme}`, {
          expected: 'The site\'s page ("garden" fixture, plain) behind, and a question panel under the address pill at the top left. Its heading reads "Publish this site to Swarm?", with the site\'s own address as the origin line above it (left out of the comparison); under it, in the warning colour, the sentence that the site wants to upload a folder it keeps on this computer so anyone with its reference can fetch it, paid for with the storage the person bought; four fact lines: Folder (the short content id and "2 files"), Upload ("24.6 kB to Swarm under batch" with the batch\'s short id, how much room it has and "30 days left"), Stays (fetchable by anyone with the reference at least until the batch expires) and "It cannot be taken back" (copies other people fetch stay with them); a link "Open a preview of what will be published"; two buttons, "Not now" with the focus ring and "Publish" in the primary colour. Nothing is cut off.',
          action: 'A site granted the publish group kept a two-file folder and asked to upload it; the sheet\'s guard has run out.',
          pointer: 'keep',
          ignore: [SITE_ADDRESS, await rectIn(app, panel, '.q-origin', 'overlay=question')]
        })
        const release = world.node.hold()
        await answerQuestion(app, 'Publish')
        check('the folder reached the node and it has not answered', await waitFor(() => world.node.posts('/bzz').length === 1, 15_000))

        // The upload under way, then the same upload waiting for credit, then done.
        const siteTab = (await activeTabInfo(chrome)).activeId as string
        const settings = await openPackagePage(app, chrome, 'orivon.swarm')
        await settings.waitForSelector('#storage-uploads li')
        await rest(settings)
        // The entry's first word changes width with its state, so the place of the site's address is read again in each.
        const where = async (): Promise<Rect> => await rectIn(app, settings, '.storage-upload-site', 'orivon://integrations/GUI/')
        await state(check, app, `swarm-publish-uploading-${scheme}`, {
          expected: 'orivon://integrations/GUI/orivon.swarm (the package page: no Settings sidebar, a thin header band with the Swarm mark, the title "Swarm", the name "orivon.swarm" and the words "From swarm.orivon.eth"), scrolled so the new row is in the middle of the window. After "Your storage" (one batch, "Ready to upload to.") a row "Publishing to Swarm" with its help (the sites being uploaded now and those that just finished, and that a big upload shows as waiting when the node has used the credit its peers give), and one entry whose first line reads "Uploading" in the accent colour followed by the site\'s address in the muted colour (left out of the comparison) and whose second line reads "2 files, 84 bytes. Uploading 84 bytes to Swarm. A folder this size takes under a minute." The entry shows no content id, reference or batch. "How much can be uploaded" follows. Nothing overlaps or is cut off.',
          action: 'Pressed Publish on the sheet; the stand-in node holds its answer to the upload; opened the Swarm package page.',
          ignore: [await where()]
        })

        await app.evaluate(() => { globalThis.__orivonDevSwarmPublisher?.skew(10 * 60_000) })
        check('the upload is shown as waiting, not as failed', await waitFor(async () => /Waiting/.test((await settings.locator('#storage-uploads li').first().textContent()) ?? ''), 30_000))
        await rest(settings)
        await state(check, app, `swarm-publish-stalled-${scheme}`, {
          expected: 'The same page and entry, whose first line now reads "Waiting" in the warning colour with the site\'s address after it (left out of the comparison) and whose second line reads "2 files, 84 bytes. Paused while the network gives credit back before it takes more. A large folder can wait a few minutes. Nothing is lost, and the upload carries on by itself." over two lines. Nothing is drawn in the danger colour: waiting is not a failure.',
          action: 'Moved the browser\'s clock on ten minutes with the node still silent.',
          ignore: [await where()]
        })

        release()
        const done = await asking
        check('the page was told the reference', done.ok && (done.value as { verdict?: string }).verdict === 'ok')
        check('the entry is shown as published', await waitFor(async () => /Published/.test((await settings.locator('#storage-uploads li').first().textContent()) ?? ''), 30_000))
        const text = (await settings.locator('#storage-uploads').textContent()) ?? ''
        check('the page shows no content id or reference', !text.includes(cid) && !/[0-9a-f]{64}/.test(text), text)
        await rest(settings)
        await state(check, app, `swarm-publish-published-${scheme}`, {
          expected: 'The same page: the first entry\'s first line now reads "Published" in the positive colour with the site\'s address after it (left out of the comparison), and its second line reads "2 files, 84 bytes. Published to Swarm." No other entry is above it.',
          action: 'Released the stand-in node\'s answer; the upload ended well.',
          ignore: [await where()]
        })

        // A feed pointed at a reference this site did not upload from this computer: the sheet that asks first, over the site's page.
        await chrome.locator(`.tab[data-id="${siteTab}"]`).click()
        const made = await runCode(site, view, 'SWARM_0_2', [{ fn: 'feedCreate', args: ['my-site'] }])
        check('the feed was made', made.steps[0]?.ok === true)
        const pointing = runCode(site, view, 'SWARM_0_2', [{ fn: 'feedUpdate', args: ['my-site', 'cd'.repeat(32)] }])
        const target = await waitQuestion(app)
        await target.waitForSelector('.q:not(.arming)')
        const asked = await readQuestion(target)
        check('the sheet asks about a reference not uploaded here and offers Not now or Point the feed', asked.title === 'Point this feed at something not uploaded here?' && asked.buttons.join('|') === 'Not now|Point the feed' && asked.facts.length === 3, JSON.stringify(asked))
        const targetFit = await panelFits(target)
        check('the card sits inside its view', targetFit.fits, targetFit.detail)
        await state(check, app, `swarm-publish-feed-target-${scheme}`, {
          expected: 'The site\'s page behind and a question panel under the address pill at the top left. Its heading reads "Point this feed at something not uploaded here?", with the site\'s own address as the origin line above it (left out of the comparison); under it, in the warning colour, the sentence that the site wants its Swarm feed, the lasting address it publishes under, to show a reference it did not upload from this computer; three fact lines: the first, "Point the feed of 0x" with the owner\'s short address "at cdcdcdcd...cdcd on Swarm" (the line is left out of the comparison, the feed\'s owner being new each run), then "Not uploaded from this computer, so not checked before publishing" and "Whoever opens the feed\'s address would see what it holds"; two buttons, "Not now" with the focus ring and "Point the feed" in the primary colour. Nothing is cut off.',
          action: 'The site made a feed and asked to point it at a reference it never uploaded; the sheet\'s guard has run out.',
          pointer: 'keep',
          ignore: [SITE_ADDRESS, await rectIn(app, target, '.q-origin', 'overlay=question'), await rectIn(app, target, '.q-fact', 'overlay=question')]
        })
        await answerQuestion(app, 'Not now')
        check('Not now sent nothing to the feed', (await pointing).steps[0]?.ok === false && world.node.posts('/soc').length === 0)

        // No storage: the notice says what to do instead.
        world.node.batches = []
        await chrome.locator(`.tab[data-id="${siteTab}"]`).click()
        const second = await keepFolder(site, view, { 'index.html': '<!doctype html><title>second</title>' })
        const none = upload(site, view, second)
        const notice = await waitQuestion(app)
        await notice.waitForSelector('.q')
        const told = await readQuestion(notice)
        check('the notice says there is no storage and where to go instead', told.title === 'Publishing to Swarm is not ready' && /Open the Swarm package in Integrations/.test(told.message), JSON.stringify(told))
        await state(check, app, `swarm-publish-no-storage-${scheme}`, {
          expected: 'The site\'s page behind and a notice panel under the address pill at the top left, headed "Publishing to Swarm is not ready", with the site\'s address as the origin line (left out of the comparison), the sentence "This browser\'s Swarm node holds no storage to publish onto. Open the Swarm package in Integrations to choose a Swarm node of your own, then publish again." and one button "OK" with the focus ring. No warning colour on a Not now / Publish pair: nothing is asked.',
          action: 'Took the stand-in node\'s batches away and asked to upload a second folder.',
          pointer: 'keep',
          ignore: [SITE_ADDRESS, await rectIn(app, notice, '.q-origin', 'overlay=question')]
        })
        await answerQuestion(app, 'OK')
        check('the second upload was refused as unavailable and sent nothing', (await none).ok === false && world.node.posts('/bzz').length === 1)
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
      await Promise.all(servers.map(async (server) => { await server.close() }))
      await world.close()
    }
  }, QA_TEST_TIMEOUT_MS * 2)
}
