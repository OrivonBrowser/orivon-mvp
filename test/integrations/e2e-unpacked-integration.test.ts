// An integration loaded from a folder on this computer, through the real shell: the Developer switch turns the Unpacked view on, adding a folder asks the install question
// with the folder's words and runs the standard's tests through the node, the card shows the bundle hash and provider id the SDK prints, the row wears `Unpacked` and the folder, Reload
// moves a code-only change with no question and asks the update question when a declaration widens, a folder with nothing to load says why, Copy log puts what a developer needs on the
// clipboard, Remove undoes the install and the switch off hides it all. A folder whose first add is refused has a card that says why, with Copy log and Remove, and a Report this problem
// that opens the report page at the refusal. The folder is a copy of the page-hosted node's site of test/apps/integrations/node-pages/eth/, made fresh in a temporary directory.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-unpacked-integration.test.ts
import { afterAll, expect, it } from 'vitest'
import type { Locator, Page } from 'playwright'
import { TEST_HOST_MARK, integrationPrincipal } from '../../src/broker/policy/principal.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { readStoredGrants } from '../../src/main/integrations/grant-store.js'
import { NODE_ADDRESSES } from '../apps/integrations/node-pages/eth-site.mjs'
import { runPhase } from '../support/e2e-helpers.js'
import { chooseCode, openPlace, pressArmed, rowNamed } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { launchShell } from '../support/qa-helpers.js'
import { answerQuestion, nativeDialogsAsked, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs } from '../support/question-support.js'
import { reportedLog } from '../support/report-log-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { seam } from './channel-support.js'
import { addButton, bundleHashOf, cardButton, cardOf, headerSwitch, nodeFiles, openQuestion, openUnpacked, providerIdOf, readCard, showsBundle, siteFolder, turnSwitch, unpackedCount, writtenFolders } from '../support/unpacked-support.js'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const TEST_TIMEOUT_MS = 360_000
/** The code the folder's node serves: the Nodes page draws the providers of one code at a time. */
const NODE_CODE = 'ETH_NET_0_1_READONLY'
const SOURCE_FACT = 'Source: a folder on this computer, loaded for testing. No site publishes it.'
const NO_MANIFEST = 'Orivon cannot load this folder: the files hold no /.well-known/orivon.json.'
const BLURB = 'Load a folder on this computer as an integration, through the normal install. For developers: what runs is the copy taken when the folder is loaded, never the live folder.'

it('loads a folder through the install, reloads it through the update path, and removes it with the switch off hiding it all', async () => {
  const first = nodeFiles()
  const folder = siteFolder('names-site', first)
  const empty = siteFolder('empty-site', { 'index.html': '<!doctype html><title>No manifest</title>' })
  const { app, chrome } = await launchShell()
  const nativeAsked: string[] = []
  try {
    await runPhase('unpacked integrations', async (check) => {
      const userData = profileDirOf(app)
      if (userData === undefined) throw new Error('the launch has no profile directory')
      const hash1 = await bundleHashOf(folder, first)
      const host = folder.host
      const providersOf = (hash: string): string[] => [providerIdOf(hash, 'node')]
      const idsOf = async (card: Locator): Promise<string[]> => [...(await readCard(card)).ids].sort()
      check(`(a) the folder is a copy of the fixture in its own directory, and its bundle hash is the SDK's (${hash1})`, /^sha256:[0-9a-f]{64}$/.test(hash1) && host.endsWith('.unpacked.invalid') && folder.name === 'names-site')

      await stubNativeDialogs(app, { open: [folder.path] })

      // (b) The switch is off: the view is the switch and its words.
      let page = await openUnpacked(app, chrome)
      check('(b) the switch is off', !(await headerSwitch(page).isChecked()))
      check('(b) the view says what the folder is for', (await page.locator('#row-unpacked .scores-header-detail').textContent()) === BLURB && (await page.locator('#row-unpacked .scores-header-title').textContent()) === 'Unpacked integrations')
      check('(b) there is no Add folder button and no card', await addButton(page).count() === 0 && await page.locator('.unpacked-card').count() === 0)
      check('(b) the index line shows no count while the switch is off', await unpackedCount(page) === null)

      // (c) The switch of Settings > Developer turns it on.
      const settings = await turnSwitch(app, chrome, true)
      check('(c) the Developer row is labelled for the feature', (await settings.locator('#row-developer-unpacked').innerText()).includes('Unpacked integrations'))
      page = await openUnpacked(app, chrome)
      check('(c) the view now shows the switch on and the Add folder button', await waitFor(async () => await headerSwitch(page).isChecked() && await addButton(page).isVisible()))
      check('(c) with no folder it says so', await waitFor(async () => ((await page.locator('.unpacked-empty').textContent().catch(() => null)) ?? '').startsWith('No folders yet. Add folder... reads a site folder with a .well-known/orivon.json')))

      // (d) Adding asks the install question, with the folder's words.
      await addButton(page).click()
      const asked = await openQuestion(app, page)
      const question = await readQuestion(asked)
      check(`(d) the question names the folder (${question.title})`, question.title.includes('names-site'))
      check(`(d) it says where the files are and that nobody publishes them (${JSON.stringify(question.facts)})`, question.facts[0] === SOURCE_FACT)
      check(`(d) it has a Checked line (${JSON.stringify(question.facts)})`, question.facts.some((fact) => fact.startsWith('Checked: ')))
      await answerQuestion(app, 'Add to browser')

      // (e) The card.
      let card = cardOf(page, 'names-site')
      check('(e) a card for the folder is drawn', await waitFor(async () => await card.count() === 1, 60_000))
      const facts = await readCard(card)
      check(`(e) it is titled with the integration's name, not the folder's (${facts.name})`, facts.name === 'Chain node' && facts.name !== folder.name)
      check(`(e) it shows the path (${facts.path})`, facts.path === `Unpacked · ${folder.path}`)
      check(`(e) it shows the bundle hash once (${facts.bundle})`, facts.bundle === `Bundle ${hash1}` && facts.bundle.split('sha256:').length === 2)
      check(`(e) it shows the host (${facts.host})`, facts.host.startsWith(`Host ${host}`))
      check(`(e) it lists the provider id of its one declaration (${JSON.stringify(facts.ids)})`, JSON.stringify([...facts.ids].sort()) === JSON.stringify(providersOf(hash1)))
      check(`(e) it says what was loaded (${facts.state})`, facts.state === 'Loaded 1 integration')
      check(`(e) its buttons are Reload, Remove, Show folder and Copy log (${JSON.stringify(facts.buttons)})`, JSON.stringify(facts.buttons) === JSON.stringify(['Reload', 'Remove', 'Show folder', 'Copy log']))
      check('(e) the index line counts the folder', await waitFor(async () => await unpackedCount(page) === '1'))

      // (f) The node's row is in its type's list, an unpacked row and not a built-in.
      await openPlace(page, 'Nodes')
      await chooseCode(page, NODE_CODE)
      const row = rowNamed(page, 'Chain node').first()
      check('(f) the node is listed', await waitFor(async () => await rowNamed(page, 'Chain node').count() >= 1))
      check(`(f) it wears Unpacked and the folder, never Built in (${await row.locator('.row-origin').textContent()})`, (await row.locator('.row-origin').textContent()) === 'Unpacked \u00b7 names-site')
      check('(f) it wears the Web? mark', await waitFor(async () => await row.locator('.web3-mark').first().getAttribute('data-mark') === 'Web?'))
      check(`(f) it is Working (${await row.locator('.row-health').textContent()})`, await waitFor(async () => ((await row.locator('.row-health').textContent()) ?? '').includes('Working')))
      await openPlace(page, 'Health')
      await page.waitForSelector('.integrations-body .type-blurb')
      check('(f) the Health view has no card for it', await page.locator('.health-card', { hasText: 'Chain node' }).count() === 0)

      // (g) What the browser wrote down.
      const entries = readInstalledEntries(userData).filter((entry) => entry.origin === folder.origin)
      check(`(g) installed.json names the unpacked origin (${entries.map((entry) => entry.id).join(',')})`, entries.length === 1 && entries.every((entry) => entry.origin?.endsWith('.unpacked.invalid') === true && entry.id.startsWith(`${folder.origin}#`)))
      const grants = readStoredGrants(userData).filter((record) => record.origin === folder.origin)
      check(`(g) grants.json holds its record, pinned to the bundle (${JSON.stringify(grants.map((record) => record.bundleHash))})`, grants.length === 1 && grants.every((record) => record.bundleHash === hash1))
      check(`(g) and keeps the version the folder's manifest wrote, which the card of the integration names (${JSON.stringify(grants.map((record) => record.version))})`, grants.every((record) => record.version === '1.0.0'))
      check('(g) unpacked.json has the folder', JSON.stringify(writtenFolders(userData).map((each) => [each.origin, each.path, each.bundleHash])) === JSON.stringify([[folder.origin, folder.path, hash1]]))

      // (h) A code-only change reloads with no question.
      const second = nodeFiles({ script: true })
      folder.put(second)
      const hash2 = await bundleHashOf(folder, second)
      await openPlace(page, 'Unpacked')
      card = cardOf(page, 'names-site')
      check('(h) the card says the folder changed since it was loaded', await waitFor(async () => ((await readCard(card)).state) === 'Changed since the last load'))
      await cardButton(card, 'Reload').click()
      const movedOnce = await showsBundle(card, hash2)
      check(`(h) the card shows the new hash (${hash2}; now ${(await readCard(card)).bundle})`, movedOnce)
      check('(h) no question was asked', await questionGone(app))
      check('(h) the provider ids follow the new hash', JSON.stringify(await idsOf(card)) === JSON.stringify(providersOf(hash2)))
      await openPlace(page, 'Nodes')
      await chooseCode(page, NODE_CODE)
      check('(h) the node is Working', await waitFor(async () => ((await rowNamed(page, 'Chain node').first().locator('.row-health').textContent().catch(() => null)) ?? '').includes('Working')))
      await openPlace(page, 'Unpacked')

      // (i) A declaration that asks for more asks the update question.
      const third = nodeFiles({ script: true, widen: true })
      folder.put(third)
      const hash3 = await bundleHashOf(folder, third)
      card = cardOf(page, 'names-site')
      await cardButton(card, 'Reload').click()
      const update = await readQuestion(await openQuestion(app, page))
      check(`(i) the update question names the folder (${update.title})`, update.title === 'Update "Chain node" from the folder names-site?')
      check(`(i) it says nobody publishes the files (${JSON.stringify(update.facts)})`, update.facts[0] === SOURCE_FACT && JSON.stringify(update.buttons) === JSON.stringify(['Keep the old version', 'Update']))
      await answerQuestion(app, 'Update')
      const movedTwice = await showsBundle(card, hash3)
      check(`(i) the card shows the third hash (${hash3}; now ${(await readCard(card)).bundle})`, movedTwice)
      check('(i) the browser recorded the new bundle', await waitFor(() => readStoredGrants(userData).some((record) => record.origin === folder.origin && record.bundleHash === hash3)))

      // (j) Nothing changed: said, and nothing asked.
      await cardButton(card, 'Reload').click()
      check('(j) the card says nothing changed', await waitFor(async () => (await card.locator('.unpacked-last').textContent().catch(() => null)) === 'Nothing changed since the last load'))
      check('(j) no question was asked and the hash is the same', await questionGone(app) && (await readCard(card)).bundle === `Bundle ${hash3}`)

      // A folder with no manifest asks nothing: the view says why.
      nativeAsked.push(...await noNativeDialogs(app))
      await stubNativeDialogs(app, { open: [empty.path] })
      // (o) A call the folder's integration refuses is written to the log where a developer reads it, under the host the card shows and the id the folder's manifest gives the integration; any other host stays cut.
      const answered = await seam<{ ok: boolean, code?: string }>(app, 'routed', { code: 'ETH_NET_0_1', fn: 'getBalance', args: [NODE_ADDRESSES.refuse], provider: integrationPrincipal(folder.origin, 'node') ?? '' })
      check(`(o) the asker is told unavailable, as for any failure (${JSON.stringify(answered)})`, !answered.ok && answered.code === 'unavailable')

      await addButton(page).click()
      const refusal = page.locator('.integrations-body .banner.error[role="alert"]:not(.blocked)')
      check('(refusal) the view says why nothing was loaded', await waitFor(async () => (await refusal.textContent().catch(() => null)) === NO_MANIFEST))
      // A refused first add is a problem a person meets, so it has a card to read it on and to report it from, though nothing was loaded and nothing is written down.
      const refused = cardOf(page, 'empty-site')
      check('(refusal) no question was asked, and the folder has a card', await questionGone(app) && await waitFor(async () => await refused.count() === 1, 60_000))
      const refusedFacts = await readCard(refused)
      check(`(refusal) the card says why, with no bundle line and no provider id (${JSON.stringify(refusedFacts)})`, refusedFacts.state === NO_MANIFEST && refusedFacts.bundle === '' && refusedFacts.ids.length === 0 && refusedFacts.path === `Unpacked \u00b7 ${empty.path}` && refusedFacts.name === 'empty-site')
      check(`(refusal) its buttons are Reload, Remove, Show folder, Copy log and Report this problem (${JSON.stringify(refusedFacts.buttons)})`, JSON.stringify(refusedFacts.buttons) === JSON.stringify(['Reload', 'Remove', 'Show folder', 'Copy log', 'Report this problem']))
      check('(refusal) nothing is written down for it, and the loaded folder keeps its card', writtenFolders(userData).length === 1 && await card.count() === 1)
      await cardButton(refused, 'Copy log').click()
      check('(refusal) its Copy log says Copied', await waitFor(async () => (await cardButton(refused, 'Cop').first().textContent()) === 'Copied'))
      const refusedLog = (await app.evaluate(({ clipboard }) => clipboard.readText())).split('\n')
      check(`(refusal) its log names the folder and the refusal, has no bundle and points at the report (${JSON.stringify(refusedLog)})`, refusedLog.includes(`Folder: ${empty.path}`) && refusedLog.includes(`  ${NO_MANIFEST}`) && !refusedLog.some((line) => line.startsWith('Bundle:')) && refusedLog.some((line) => /^Report: \/problem\/[0-9a-f]{16}$/.test(line)))
      const forget = refused.locator('[data-action="remove"]')
      await forget.click()
      await pressArmed(forget)
      check('(refusal) Remove forgets it, and the loaded folder stays', await waitFor(async () => await refused.count() === 0 && await card.count() === 1, 60_000))
      check('(refusal) the profile still holds the loaded folder alone', writtenFolders(userData).length === 1 && readInstalledEntries(userData).some((entry) => entry.origin === folder.origin))
      nativeAsked.push(...await noNativeDialogs(app))

      // (k) Copy log.
      await cardButton(card, 'Copy log').click()
      check('(k) the button says Copied', await waitFor(async () => (await cardButton(card, 'Cop').first().textContent()) === 'Copied'))
      const copied = await app.evaluate(({ clipboard }) => clipboard.readText())
      const lines = copied.split('\n')
      check(`(k) the log names the folder, origin, bundle and provider id (${lines.length} lines)`, lines.includes(`Folder: ${folder.path}`) && lines.includes(`Origin: ${folder.origin}`) && lines.includes(`Bundle: ${hash3}`) && providersOf(hash3).every((id) => lines.includes(`  Provider id: ${id}`)))
      check('(k) it holds the last outcome', lines.some((line) => line.startsWith('Last try: unchanged')) && lines.includes('  Nothing changed since the last load'))

      // (l) Remove.
      const remove = card.locator('[data-action="remove"]')
      await remove.click()
      check('(l) the first press arms Remove', await waitFor(async () => (await remove.textContent()) !== 'Remove'))
      await pressArmed(remove)
      check('(l) the card is gone', await waitFor(async () => await card.count() === 0, 60_000))
      await openPlace(page, 'Nodes')
      await chooseCode(page, NODE_CODE)
      check('(l) the row is gone', await waitFor(async () => await rowNamed(page, 'Chain node').count() === 0))
      check('(l) installed.json and grants.json no longer name the origin', await waitFor(() => readInstalledEntries(userData).every((entry) => entry.origin !== folder.origin) && readStoredGrants(userData).every((record) => record.origin !== folder.origin)))
      check('(l) unpacked.json no longer has the folder', await waitFor(() => writtenFolders(userData).length === 0))

      // (m) The switch off, from the view, hides it all, and the Settings row follows.
      await openPlace(page, 'Unpacked')
      await page.locator('#row-unpacked .switch').click()
      check('(m) the view is the switch alone again', await waitFor(async () => await addButton(page).count() === 0 && await page.locator('.unpacked-card').count() === 0 && !(await headerSwitch(page).isChecked())))
      const after = await turnSwitch(app, chrome, false)
      check('(m) the Settings row reads off', !(await after.locator('#row-developer-unpacked input[type=checkbox]').isChecked()))

      // (o) What the refused call left in the report's log, read last: the report opens in a tab of its own.
      const logged = await reportedLog(app, chrome, (lines) => lines.some((line) => line.includes('this address is refused')))
      const ofCall = logged.find((line) => line.includes('this address is refused')) ?? ''
      check(`(o) the report's log says which integration, which call and the page's own words (${ofCall})`, ofCall.endsWith(`[integration-host] integration:https://${host}#node ETH_NET_0_1_READONLY.getBalance failed (invalid): this address is refused`))
      check(`(o) the install's own check of the folder wrote no failure and no stopped host (${JSON.stringify(logged.filter((line) => line.includes(TEST_HOST_MARK)))})`, !logged.some((line) => line.includes(TEST_HOST_MARK) && (line.includes(' failed (') || line.includes('exited with code 0'))))
      check('(o) the folder\'s host is shown whole beside the card\'s host, and no host of the .invalid names is cut', logged.some((line) => line.includes(`https://${host}`)) && !logged.some((line) => line.includes('https://••••.invalid')))

      // (n) No native message box was opened.
      nativeAsked.push(...await noNativeDialogs(app))
      check(`(n) no native message box was opened (${JSON.stringify(nativeAsked)}, all calls: ${JSON.stringify(await nativeDialogsAsked(app))})`, nativeAsked.length === 0)
    })
  } finally {
    await closeElectron(app)
    folder.dispose()
    empty.dispose()
  }
}, TEST_TIMEOUT_MS)

it('reports a folder whose first add was refused: Report this problem opens the report page at that refusal, in words that name no path', async () => {
  const empty = siteFolder('empty-site', { 'index.html': '<!doctype html><title>No manifest</title>' })
  const { app, chrome } = await launchShell()
  try {
    await runPhase('unpacked integrations report', async (check) => {
      await stubNativeDialogs(app, { open: [empty.path] })
      await turnSwitch(app, chrome, true)
      const page = await openUnpacked(app, chrome)
      check('the view offers Add folder', await waitFor(async () => await addButton(page).isVisible()))
      await addButton(page).click()
      const refused = cardOf(page, 'empty-site')
      check('the refused folder has a card that says why', await waitFor(async () => (await readCard(refused)).state === NO_MANIFEST, 60_000))
      await cardButton(refused, 'Report this problem').click()
      check('the report page opens at a noted problem', await waitFor(() => app.windows().some((window) => window.url().startsWith('orivon://report/problem/') && !window.isClosed()), 15_000))
      const report = app.windows().find((window) => window.url().startsWith('orivon://report/problem/') && !window.isClosed()) as Page
      await report.waitForSelector('#report-what')
      const noted = /^orivon:\/\/report\/problem\/([0-9a-f]{16})\/?$/.exec(report.url())?.[1]
      check(`the address names the note (${report.url()})`, noted !== undefined)
      check('the chosen problem is that note', await waitFor(async () => (await report.inputValue('#report-crash')) === noted, 10_000))
      const label = await report.locator('#report-crash option:checked').textContent() ?? ''
      check(`the report says what was not loaded and why, and names no path (${label})`, label.includes(`An unpacked integration was not loaded: ${NO_MANIFEST}`) && !label.includes(empty.path))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    })
  } finally {
    await closeElectron(app)
    empty.dispose()
  }
}, TEST_TIMEOUT_MS)
