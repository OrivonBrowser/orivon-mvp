// A package the browser does not hold, opened at `orivon://integrations/GUI/<name>`, over the entries of the person's catalogues that offer the name: each a card with Install, which asks the one install question
// of its site, so nothing is added before the person says so. An entry at a content address cannot be added and says so. A catalogue's word is a claim: a site that calls its package otherwise than the catalogue
// does is installed under its own name, and the page says so in one line. A package that the install brought under the name asked for is then the package the page shows.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-package-gui-catalogue.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { rowIds } from '../integrations/install-seam-support.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { MISSING_WORDS, NO_GUI_WORDS, ORIGIN_CLAIMED, ORIGIN_LISTED, openPackagePage, PACKAGE_NAMES, PKG_ACTUAL, PKG_CLAIMED, PKG_LISTED, SITE_CLAIMED, SITE_LISTED, SITE_UNSERVED, seedCatalogue, startPackageSites } from '../support/package-gui-support.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, profileOf } from '../web3/app-update-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 24 + APP_CLOSE_RACE_MS * 2 + 300_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('[app:package-page-lists-the-catalogues-entries-for-a-package-not-held] lists the catalogue\'s entries for a package nobody holds, asks the install question on Install, and says when the site names its package otherwise', async () => {
  await runPhase('package-gui-catalogue', async (check) => {
    const rig = await startPackageSites()
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: PACKAGE_NAMES, owners: ownedByPublisher(...Object.keys(PACKAGE_NAMES)), seed: seedCatalogue })
      const running = app
      await stubNativeDialogs(running)
      const chrome = findChrome(running)

      let page = await openPackagePage(running, chrome, PKG_LISTED)
      await page.waitForSelector('.gui-card')
      check('the words say the package exists but is not installed', (await page.locator('.gui-message').textContent()) === MISSING_WORDS)
      check('the header says it is not installed', (await page.locator('.gui-origin').textContent()) === 'Not installed')
      const cards = await page.locator('.gui-card').evaluateAll((items) => items.map((item) => ({
        title: item.querySelector('.gui-card-title')?.textContent ?? '',
        from: item.querySelector('.gui-card-from')?.textContent ?? '',
        action: [...item.querySelectorAll('button, .gui-card-cannot')].map((control) => control.textContent).join()
      })))
      check(`one card for each entry that names the package, with the catalogue and the address in its own words (${JSON.stringify(cards)})`, cards.length === 2 &&
        cards[0]?.title === 'Listed package' && cards[0].from.startsWith('From Fixture catalogue') && cards[0].from.includes(SITE_LISTED) && cards[0].action === 'Install' &&
        cards[1]?.title === 'Listed by content' && cards[1].action === 'Cannot be added from here')
      check(`the entry at ${SITE_UNSERVED}, which no name resolver serves and which names the package too, has no card`, !cards.some((card) => card.title === 'Listed by nobody' || card.from.includes(SITE_UNSERVED)))

      // Install asks the one question of the site; declining it adds nothing.
      await page.locator('.gui-card').first().getByRole('button', { name: 'Install' }).click()
      const question = await waitQuestion(running, 90_000)
      const asked = await waitFor(async () => (await readQuestion(question).catch(() => ({ title: '' }))).title.startsWith('Add '), 30_000)
      check('the install question of the site is on screen', asked)
      await answerQuestion(running, 'Cancel')
      check('the question goes', await waitFor(async () => await questionGone(running), 20_000))
      check('nothing was added: the cards are still there and no note was written', await page.locator('.gui-card').count() === 2 && await page.locator('.gui-note').count() === 0)

      // Accepting adds the site under the name its manifest gives, which is the name asked for: the page now shows that package.
      await page.locator('.gui-card').first().getByRole('button', { name: 'Install' }).click()
      await waitQuestion(running, 90_000)
      await answerQuestion(running, 'Add to browser')
      check('the install is done: the site\'s integration is in the profile', await waitFor(() => rowIds(profileOf(running)).includes(`${ORIGIN_LISTED}#tool`), 60_000))
      await page.waitForSelector('.gui-state .btn')
      check('the page now shows the installed package: its origin is the site\'s and it has no GUI', ((await page.locator('.gui-origin').textContent()) ?? '').includes(SITE_LISTED) && (await page.locator('.gui-message').textContent()) === NO_GUI_WORDS)

      // A catalogue's word is a claim: this site's manifest names its package PKG_ACTUAL, not what the catalogue says.
      page = await openPackagePage(running, chrome, PKG_CLAIMED)
      await page.waitForSelector('.gui-card')
      await page.locator('.gui-card').getByRole('button', { name: 'Install' }).click()
      await waitQuestion(running, 90_000)
      await answerQuestion(running, 'Add to browser')
      check('the second install is done', await waitFor(() => rowIds(profileOf(running)).includes(`${ORIGIN_CLAIMED}#tool`), 60_000))
      await page.waitForSelector('.gui-note')
      const note = await page.locator('.gui-note').textContent()
      check(`the page says in one line that the site named its package otherwise (${note ?? ''})`, note === `${SITE_CLAIMED} named its package ${PKG_ACTUAL}, not ${PKG_CLAIMED}: it is installed under that name.`)
      check('the page still shows the name asked for, not the installed one', (await page.locator('.gui-name').textContent()) === PKG_CLAIMED)
      check('no native message box was opened', (await noNativeDialogs(running)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
