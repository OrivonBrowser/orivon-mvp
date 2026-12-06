// The question a page's first call of a read-only code opens names the provider that would answer it now, and the path over the code's rows says the same. A node loaded from a folder on this
// computer (test/apps/integrations/node-pages/) answers the code, and the run turns the light client off, so the question and the path name the folder's node and never the client that cannot answer.
//
// Two light clients are off in a run (`ORIVON_ETH_LIGHT_CLIENT=off`) in two ways. Ethereum's is the Helios package, whose rows a test build adds off (`ORIVON_TEST_ROWS_OFF`): a row that is off is no
// provider, so it is no step of the path of the code it would serve. Gnosis Chain's is the browser's own, a row that is on while its provider is switched off for the run, which Integrations
// shows as "Turned off for this run" and the path draws as a step the router goes past.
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
import { gnosisNodePageSiteFiles } from '../apps/integrations/node-pages/gnosis-site.mjs'
import { askUseTracked, readRows, registerBareSite, startAppServer } from './use-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

type Files = Parameters<typeof siteFolder>[1]

/** Loads a folder whose node answers `code` as `node`, opens the code's rows on Integrations and asks for the code from a page. */
async function consentNames (label: string, code: string, folderName: string, files: Files, node: string, answered: (detail: string) => boolean, rows: (check: (name: string, pass: boolean, detail?: string) => void, page: Awaited<ReturnType<typeof openUnpacked>>) => Promise<void>): Promise<void> {
  const folder = siteFolder(folderName, files)
  const { app, chrome } = await launchShell({ env: { ORIVON_ETH_LIGHT_CLIENT: 'off' } })
  const site = await startAppServer()
  try {
    await runPhase(label, async (check) => {
      await stubNativeDialogs(app, { open: [folder.path] })
      await turnSwitch(app, chrome, true)
      const page = await openUnpacked(app, chrome)
      await addButton(page).click()
      await openQuestion(app, page)
      await answerQuestion(app, 'Add to browser')
      check('the folder\'s node is loaded', await waitFor(async () => await cardOf(page, folderName).count() === 1, 60_000))

      await openPlace(page, 'Nodes')
      await chooseCode(page, code)
      check('the node is listed as working', await waitFor(async () => ((await rowNamed(page, node).first().locator('.row-health').textContent().catch(() => null)) ?? '').includes('Working')))
      await rows(check, page)

      await registerBareSite(app, site.origin, 'names-answerer')
      const view = await visit(app, chrome, `${site.origin}/`)
      const asked = askUseTracked(site, view, [code])
      const panel = await waitQuestion(app)
      await panel.waitForSelector('.q:not(.arming)')
      const listed = await readRows(panel)
      const detail = listed[0]?.detail ?? ''
      check(`the question lists the code (${JSON.stringify(listed.map((row) => row.tag))})`, listed.some((row) => row.tag === code))
      check(`the question names the node that answers (${detail})`, answered(detail))
      // The page's call settles with the person's answer, so the run ends with nothing waiting on the question.
      await answerQuestion(app, (await readQuestion(panel)).buttons[0] ?? '')
      await asked.outcome
    })
  } finally {
    await app.close().catch(() => {})
    await site.close()
    folder.dispose()
  }
}

it('[consent-names-answerer] the question for an Ethereum code names the node that answers it, and the path over its rows has no step for the light client package that is off', async () => {
  await consentNames('consent names the answerer of an Ethereum code', 'ETH_NET_0_1_READONLY', 'names-site', nodeFiles(), 'Chain node', (detail) => detail.includes('Answered by Chain node') && !detail.includes('Helios'), async (check, page) => {
    // The Helios package's rows are off in this run, and an off row of another code serves nothing: the path over the code holds the folder's node alone.
    const strip = page.locator('.nodes > .path-strip')
    check(`the path names the node that answers (${String(await strip.getAttribute('aria-label'))})`, await waitFor(async () => ((await strip.getAttribute('aria-label')) ?? '').endsWith('answered by Chain node.')))
    const steps = await strip.locator('.path-chip').evaluateAll((chips) => chips.map((chip) => chip.getAttribute('title') ?? ''))
    check(`and has no step for the light client (${JSON.stringify(steps)})`, steps.length > 0 && steps.every((title) => !title.includes('Helios')))
  })
}, 4 * QA_TEST_TIMEOUT_MS)

it('[consent-names-answerer] the question for a Gnosis Chain code names the node that answers it, not the browser\'s own light client that is turned off', async () => {
  await consentNames('consent names the answerer of a Gnosis Chain code', 'GNOSIS_NET_0_1_READONLY', 'names-gnosis-site', gnosisNodePageSiteFiles(), 'Gnosis node', (detail) => detail.includes('Answered by Gnosis node') && !detail.includes('light client'), async (check, page) => {
    const client = rowNamed(page, 'Gnosis Chain light client').first()
    check(`the light client reads as turned off for this run (${String(await client.locator('.row-health').textContent().catch(() => null))})`, await waitFor(async () => ((await client.locator('.row-health').textContent().catch(() => null)) ?? '').includes('Turned off for this run')))

    // The path over the group reads the same fact as the question: the light client is skipped and the folder's node answers.
    const strip = page.locator('.nodes > .path-strip')
    check(`the path names the node that answers (${String(await strip.getAttribute('aria-label'))})`, await waitFor(async () => ((await strip.getAttribute('aria-label')) ?? '').endsWith('answered by Gnosis node.')))
    check('and says the light client is switched off', await strip.locator('.path-chip.skipped').first().getAttribute('title') === 'Gnosis Chain light client is switched off')
  })
}, 4 * QA_TEST_TIMEOUT_MS)
