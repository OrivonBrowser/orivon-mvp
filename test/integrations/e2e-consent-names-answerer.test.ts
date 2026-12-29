// The question a page's first call of a read-only code opens names the provider that would answer it now, and the path over the code's rows says the same. A node loaded from a folder on this
// computer (test/apps/integrations/node-pages/) answers the code; a second copy of the same node, loaded beside it and switched off, and every row of the build that a run starts off
// (`ORIVON_TEST_ROWS_OFF`: the packages whose rows no spec reaches), are rows that are off: an off row is no provider, so the question never names it, and the path over the code's rows draws it
// as off and never as the one that answers. The rows the page lists, and the ones among them that are off, are read from the Nodes page, not from a list kept here.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-consent-names-answerer.test.ts
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { runPhase } from '../support/e2e-helpers.js'
import { chooseCode, openPlace, pressSwitch, rowFacts, rowNamed } from '../support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { answerQuestion, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { addButton, cardOf, nodeFiles, openQuestion, openUnpacked, siteFolder, turnSwitch } from '../support/unpacked-support.js'
import { gnosisNodePageSiteFiles } from '../apps/integrations/node-pages/gnosis-site.mjs'
import { askUseTracked, readRows, registerBareSite, startAppServer } from './use-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

type Files = Parameters<typeof siteFolder>[1]

/** What the second copy of the node is called, so that its row is told from the first by name. */
const SPARE = 'Spare copy'

/** The same site as `files` under a package name and a name of its own, as a second folder beside the first needs. */
function spareOf (files: Files): Files {
  const manifest = JSON.parse(String(files['.well-known/orivon.json'])) as { id: string, integrations: Array<{ name: string }> }
  return { ...files, '.well-known/orivon.json': JSON.stringify({ ...manifest, id: `spare.${manifest.id}`, integrations: manifest.integrations.map((declaration) => ({ ...declaration, name: SPARE })) }) }
}

/** Loads a folder whose node answers `code` as `node`, opens the code's rows on Integrations and asks for the code from a page. */
async function consentNames (label: string, code: string, folderName: string, files: Files, node: string): Promise<void> {
  const folder = siteFolder(folderName, files)
  const spare = siteFolder(`${folderName}-spare`, spareOf(files))
  const { app, chrome } = await launchShell()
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
      await stubNativeDialogs(app, { open: [spare.path] })
      await addButton(page).click()
      await openQuestion(app, page)
      await answerQuestion(app, 'Add to browser')
      check('the second copy is loaded beside it', await waitFor(async () => await cardOf(page, `${folderName}-spare`).count() === 1, 60_000))

      await openPlace(page, 'Nodes')
      await chooseCode(page, code)
      check('the node is listed as working', await waitFor(async () => ((await rowNamed(page, node).first().locator('.row-health').textContent().catch(() => null)) ?? '').includes('Working')))
      await pressSwitch(rowNamed(page, SPARE).first().locator('.switch input'))
      check('the second copy is switched off', await waitFor(async () => /^off/i.test(((await rowNamed(page, SPARE).first().locator('.row-health').textContent().catch(() => null)) ?? '').trim())))
      // The rows that are off, read from the page: the copy, and whatever else the build lists for the code that is off in this run.
      const shown = (await rowFacts(page, code)).map((row) => ({ name: row.name.trim(), off: /^off/i.test(row.health.trim()) }))
      const readOnlyOff = shown.filter((row) => row.off).map((row) => row.name)
      check(`the rows that are off include the copy (${JSON.stringify(shown)})`, readOnlyOff.includes(SPARE))

      // The path over the code's rows: the page that asks, each row the page lists (an off one said to be off), and the node that answers; no other step.
      const strip = page.locator('.nodes > .path-strip')
      check(`the path names the node that answers (${String(await strip.getAttribute('aria-label'))})`, await waitFor(async () => ((await strip.getAttribute('aria-label')) ?? '').endsWith(`answered by ${node}.`)))
      const steps = await strip.locator('.path-chip').evaluateAll((chips) => chips.map((chip) => chip.getAttribute('title') ?? ''))
      const isStep = (title: string): boolean => title.startsWith('A site asks for ') || title.startsWith('Answered by ') || shown.some((row) => row.off ? title === `${row.name} is off` : title === row.name)
      check(`every step is the asking page, a row the page lists, or the answer (${JSON.stringify(steps)})`, steps.length > 0 && steps.every(isStep))
      check(`an off row is drawn as off and never as the one that answers (${JSON.stringify(steps)})`, steps.includes(`${SPARE} is off`) && !steps.includes(SPARE) && !(await strip.getAttribute('aria-label') ?? '').includes(SPARE))

      // The code's whole group lists the rows that serve it in full, among them the ones the build starts off: the question names none of those either.
      const whole = (await rowFacts(page, code.replace(/_READONLY$/, ''))).map((row) => ({ name: row.name.trim(), off: /^off/i.test(row.health.trim()) }))
      const off = [...new Set([...readOnlyOff, ...whole.filter((row) => row.off).map((row) => row.name)])].filter((name) => name !== '')
      check(`the rows that are off include more than the copy (${JSON.stringify(whole)})`, off.length > 1)

      await registerBareSite(app, site.origin, 'names-answerer')
      const view = await visit(app, chrome, `${site.origin}/`)
      const asked = askUseTracked(site, view, [code])
      const panel = await waitQuestion(app)
      await panel.waitForSelector('.q:not(.arming)')
      const listed = await readRows(panel)
      const detail = listed[0]?.detail ?? ''
      check(`the question lists the code (${JSON.stringify(listed.map((row) => row.tag))})`, listed.some((row) => row.tag === code))
      check(`the question names the node that answers (${detail})`, detail.includes(`Answered by ${node}`))
      check(`and names no row that is off (${detail})`, off.length > 0 && off.every((name) => !detail.includes(name)))
      // The page's call settles with the person's answer, so the run ends with nothing waiting on the question.
      await answerQuestion(app, (await readQuestion(panel)).buttons[0] ?? '')
      await asked.outcome
    })
  } finally {
    await app.close().catch(() => {})
    await site.close()
    folder.dispose()
    spare.dispose()
  }
}

it('[consent-names-answerer] the question for an Ethereum code names the node that answers it, and the path over its rows draws a row that is off as off', async () => {
  await consentNames('consent names the answerer of an Ethereum code', 'ETH_NET_0_1_READONLY', 'names-site', nodeFiles(), 'Chain node')
}, 4 * QA_TEST_TIMEOUT_MS)

it('[consent-names-answerer] the question for a Gnosis Chain code names the node that answers it, and the path over its rows draws a row that is off as off', async () => {
  await consentNames('consent names the answerer of a Gnosis Chain code', 'GNOSIS_NET_0_1_READONLY', 'names-gnosis-site', gnosisNodePageSiteFiles(), 'Gnosis node')
}, 4 * QA_TEST_TIMEOUT_MS)
