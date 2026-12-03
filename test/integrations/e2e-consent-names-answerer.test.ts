// The question a page's first call of `ETH_NET_0_1_READONLY` opens names the provider that would answer it now. The browser's own Ethereum light client is turned off for this run
// (`ORIVON_ETH_LIGHT_CLIENT=off`, which Integrations shows as "Turned off for this run") and a node loaded from a folder on this computer (test/apps/integrations/node-pages/eth/)
// answers the code, so the question and the path over the group's rows name the folder's node and never the light client that cannot answer.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-consent-names-answerer.test.ts
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { runPhase } from '../support/e2e-helpers.js'
import { chooseCode, rowNamed, openPlace } from '../support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { answerQuestion, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { addButton, cardOf, nodeFiles, openQuestion, openUnpacked, siteFolder, turnSwitch } from '../support/unpacked-support.js'
import { askUseTracked, readRows, registerBareSite, startAppServer } from './use-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const CODE = 'ETH_NET_0_1_READONLY'
const FOLDER = 'names-site'

it('[consent-names-answerer] the question for a code names the provider that answers it, not a built-in that is turned off', async () => {
  const folder = siteFolder(FOLDER, nodeFiles())
  const { app, chrome } = await launchShell({ env: { ORIVON_ETH_LIGHT_CLIENT: 'off' } })
  const site = await startAppServer()
  try {
    await runPhase('consent names the answerer', async (check) => {
      await stubNativeDialogs(app, { open: [folder.path] })
      await turnSwitch(app, chrome, true)
      const page = await openUnpacked(app, chrome)
      await addButton(page).click()
      await openQuestion(app, page)
      await answerQuestion(app, 'Add to browser')
      check('the folder\'s node is loaded', await waitFor(async () => await cardOf(page, FOLDER).count() === 1, 60_000))

      await openPlace(page, 'Nodes')
      await chooseCode(page, CODE)
      check('the node is listed as working', await waitFor(async () => ((await rowNamed(page, 'Chain node').first().locator('.row-health').textContent().catch(() => null)) ?? '').includes('Working')))
      const helios = rowNamed(page, 'Helios').first()
      check(`the light client reads as turned off for this run (${String(await helios.locator('.row-health').textContent().catch(() => null))})`, await waitFor(async () => ((await helios.locator('.row-health').textContent().catch(() => null)) ?? '').includes('Turned off for this run')))

      // The path over the group reads the same fact as the question: the light client is skipped and the folder's node answers.
      const strip = page.locator('.nodes > .path-strip')
      check(`the path names the node that answers (${String(await strip.getAttribute('aria-label'))})`, await waitFor(async () => ((await strip.getAttribute('aria-label')) ?? '').endsWith('answered by Chain node.')))
      check('and says the light client is switched off', await strip.locator('.path-chip.skipped').first().getAttribute('title') === 'Helios is switched off')

      await registerBareSite(app, site.origin, 'names-answerer')
      const view = await visit(app, chrome, `${site.origin}/`)
      const asked = askUseTracked(site, view, [CODE])
      const panel = await waitQuestion(app)
      await panel.waitForSelector('.q:not(.arming)')
      const rows = await readRows(panel)
      const detail = rows[0]?.detail ?? ''
      check(`the question lists the code (${JSON.stringify(rows.map((row) => row.tag))})`, rows.some((row) => row.tag === CODE))
      check(`the question names the node that answers (${detail})`, detail.includes('Answered by Chain node') && !detail.includes('Helios'))
      // The page's call settles with the person's answer, so the run ends with nothing waiting on the question.
      await answerQuestion(app, (await readQuestion(panel)).buttons[0] ?? '')
      await asked.outcome
    })
  } finally {
    await app.close().catch(() => {})
    await site.close()
    folder.dispose()
  }
}, 4 * QA_TEST_TIMEOUT_MS)
