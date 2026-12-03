// A folder the SDK wrote, loaded through Developer mode in the real shell: the two halves were built apart against one written contract, and this proves it from the outside.
// The folder is a project `orivon-sdk init` made from its name-resolution template and `orivon-sdk hash` declared. The spec turns the switch on in Settings > Developer, adds the
// project's site folder through the Unpacked view, and reads the real install question and the card: the question's `Checked` line counts the tests the SDK's `test` passed, the card's
// `Bundle` line is the hash `orivon-sdk hash` printed, the row wears `Unpacked` and `Web?`, and the resolver answers a NAMES_0_3 lookup from a page. Then it edits the folder's
// script, runs the SDK's `hash` again and presses Reload (no question, the card shows the new hash, the new name answers), and widens the manifest's `uses`, hashes again and presses
// Reload (the update question, and the newest hash once it is answered). Remove ends it.
//
// Opt-in, since its input is made outside this repository: it runs only when all three are set, and is reported as skipped, with the reason in its name, otherwise.
//   ORIVON_UNPACKED_FOLDER  the project folder `orivon-sdk init <dir> --template name-resolution --namespace .acme --codes NAMES_0_3` wrote and `hash` declared
//   ORIVON_UNPACKED_EXPECT  a JSON file { "bundleHash": "sha256:...", "testsPassed": <n>, "entryId": "...", "declarationId": "..." } written from what `hash` and `test` printed then
//   ORIVON_SDK_ROOT         a checkout of the SDK: the spec runs its `hash` again after each edit, through `node <root>/packages/sdk/src/cli.ts hash` in the project folder
// The spec refuses to run with the folder and the file but no SDK checkout, and it changes the folder: it edits `<site>/names.js` and the manifest in place.
//
//   node scripts/build/build-e2e.mjs && ORIVON_UNPACKED_FOLDER=<project> ORIVON_UNPACKED_EXPECT=<expect.json> ORIVON_SDK_ROOT=<sdk> node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-unpacked-sdk-folder.test.ts
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, expect, it } from 'vitest'
import { readStoredGrants } from '../../src/main/integrations/grant-store.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { UNPACKED_SOURCE_FACT } from '../../src/main/unpacked/unpacked-words.js'
import { runPhase } from '../support/e2e-helpers.js'
import { openPlace, pressArmed, rowNamed } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { launchShell, visit } from '../support/qa-helpers.js'
import { answerQuestion, nativeDialogsAsked, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { addButton, cardButton, cardOf, folderAt, headerSwitch, openQuestion, openUnpacked, providerIdOf, readCard, showsBundle, turnSwitch, writtenFolders } from '../support/unpacked-support.js'
import type { AppServer } from './code-support.js'
import { openSite, runCode } from './code-support.js'

const FOLDER = process.env['ORIVON_UNPACKED_FOLDER'] ?? ''
const EXPECT = process.env['ORIVON_UNPACKED_EXPECT'] ?? ''
const SDK_ROOT = process.env['ORIVON_SDK_ROOT'] ?? ''
const NOT_RUN = FOLDER === '' || EXPECT === ''
  ? 'set ORIVON_UNPACKED_FOLDER to a project orivon-sdk init wrote, ORIVON_UNPACKED_EXPECT to the JSON of what its hash and test printed, and ORIVON_SDK_ROOT to the SDK checkout'
  : undefined

afterAll(async () => {
  if (NOT_RUN === undefined) expect(await assertNoElectronSurvivors()).toEqual([])
})

const TEST_TIMEOUT_MS = 360_000
/** What `orivon-sdk hash` prints: the card's own line, then how many files and bytes the hash covers. */
const BUNDLE_LINE = /^Bundle (sha256:[0-9a-f]{64}) · (\d+) files? · (\d+) bytes$/
const CHECKED = /^Checked: (\d+) tests? passed$/
/** The template's table: `shop` answers one IPv4 record. The code-only edit adds `blog`. */
const BLOG = [{ type: 'ipv4', value: '93.184.216.35' }]
const WIDER = { code: 'WEB3_SCORE_0_1', why: 'To rate the sites a name it reads points at.' }

interface Expectation {
  readonly bundleHash: string
  readonly testsPassed: number
  readonly entryId: string
  readonly declarationId: string
}

interface Manifest {
  integrations: Array<{ id: string, name: string, namespaces: string[], uses?: Array<{ code: string, why: string }> }>
}

function expectationAt (path: string): Expectation {
  const read = JSON.parse(readFileSync(path, 'utf8')) as Partial<Expectation>
  if (typeof read.bundleHash !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(read.bundleHash) || typeof read.testsPassed !== 'number' || typeof read.entryId !== 'string' || typeof read.declarationId !== 'string') {
    throw new Error(`${path} is no expectation: it must hold bundleHash (sha256:...), testsPassed, entryId and declarationId, and holds ${JSON.stringify(read)}`)
  }
  return read as Expectation
}

/** The SDK's own `hash`, run in `project` as a developer runs it, and the hash on the line it prints. A line that moved is an error: the contract between the halves names it. */
function sdkHash (cli: string, project: string): string {
  let printed: string
  try {
    printed = execFileSync(process.execPath, [cli, 'hash'], { cwd: project, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 })
  } catch (error) {
    const failed = error as { stdout?: string, stderr?: string }
    throw new Error(`orivon-sdk hash failed in ${project}: ${failed.stderr ?? ''}${failed.stdout ?? ''}`, { cause: error })
  }
  const line = printed.split('\n').find((each) => each.startsWith('Bundle '))
  const found = line === undefined ? null : BUNDLE_LINE.exec(line)
  if (found?.[1] === undefined) throw new Error(`orivon-sdk hash printed no line of the form "Bundle sha256:<64 hex> · <n> files · <b> bytes": ${JSON.stringify(printed)}`)
  return found[1]
}

/** The page's one NAMES_0_3 lookup of `name`, answered or refused. */
async function lookup (server: AppServer, view: Parameters<typeof runCode>[1], name: string): Promise<unknown> {
  const run = await runCode(server, view, 'NAMES_0_3', [{ fn: 'resolve', args: [name] }], { groups: ['resolve'] })
  return run.steps[0]
}

/** What a lookup answers when the resolver holds the name: the records of its table, written by the resolver row, never proven. */
const answered = (records: unknown[], by: string): unknown => ({ ok: true, value: { ownerDefault: null, records, provenance: { by, proven: false } } })

const title = NOT_RUN === undefined
  ? 'loads the SDK\'s folder through the install, reloads a code edit with no question and a wider request with the update question, and removes it'
  : `skipped: ${NOT_RUN}`
const test = NOT_RUN === undefined ? it : it.skip

test(title, async () => {
  const expected = expectationAt(EXPECT)
  const cli = join(SDK_ROOT, 'packages', 'sdk', 'src', 'cli.ts')
  if (SDK_ROOT === '' || !existsSync(cli)) throw new Error(`ORIVON_SDK_ROOT must name a checkout of the SDK (it holds packages/sdk/src/cli.ts); it is ${JSON.stringify(SDK_ROOT)}`)
  const project = FOLDER
  const siteName = (JSON.parse(readFileSync(join(project, 'orivon-sdk.json'), 'utf8')) as { site?: string }).site ?? 'site'
  const site = folderAt(join(project, siteName))
  const manifestPath = join(site.path, '.well-known', 'orivon.json')
  const manifestOf = (): Manifest => JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest
  const declared = manifestOf().integrations[0]
  if (declared === undefined) throw new Error(`${manifestPath} declares no integration`)
  const namespace = declared.namespaces[0] ?? ''
  const servers: AppServer[] = []
  const { app, chrome } = await launchShell()
  const nativeAsked: string[] = []
  try {
    await runPhase('the SDK folder through Developer mode', async (check) => {
      const userData = profileDirOf(app)
      if (userData === undefined) throw new Error('the launch has no profile directory')
      const hash1 = sdkHash(cli, project)
      check(`(a) the folder is the SDK's project: its manifest declares ${declared.id} for ${namespace}, and the expectation names the same integration (${JSON.stringify(expected)})`,
        namespace.startsWith('.') && declared.id === expected.entryId && expected.declarationId === expected.entryId && site.host.endsWith('.unpacked.invalid'))
      await stubNativeDialogs(app, { open: [site.path] })

      // (b) The switch of Settings > Developer turns the Unpacked view on.
      const settings = await turnSwitch(app, chrome, true)
      check('(b) the Developer row is labelled for the feature', (await settings.locator('#row-developer-unpacked').innerText()).includes('Unpacked integrations'))
      let page = await openUnpacked(app, chrome)
      check('(b) the view shows the switch on and the Add folder button', await waitFor(async () => await headerSwitch(page).isChecked() && await addButton(page).isVisible()))

      // (c) Adding the site folder asks the real install question: where the files are, and the tests the install ran.
      await addButton(page).click()
      const asked = await readQuestion(await openQuestion(app, page))
      check(`(c) the question names the folder (${asked.title})`, asked.title.includes(site.name))
      check(`(c) it says where the files are and that nobody publishes them (${JSON.stringify(asked.facts)})`, asked.facts[0] === UNPACKED_SOURCE_FACT)
      const checkedLine = asked.facts.find((fact) => fact.startsWith('Checked: ')) ?? ''
      check(`(c) its Checked line has the shape the install writes (${checkedLine})`, CHECKED.test(checkedLine))
      check(`(c) the install's tests passed as many as the SDK's test did (the question says "${checkedLine}", the SDK's test passed ${expected.testsPassed})`, Number(CHECKED.exec(checkedLine)?.[1]) === expected.testsPassed)
      await answerQuestion(app, 'Add to browser')

      // (d) The card shows the SDK's hash.
      let card = cardOf(page, site.name)
      check('(d) a card for the folder is drawn', await waitFor(async () => await card.count() === 1, 60_000))
      const facts = await readCard(card)
      check(`(d) the card's Bundle line is the hash the SDK printed when it made the project (card ${facts.bundle}, SDK ${expected.bundleHash})`, facts.bundle === `Bundle ${expected.bundleHash}`)
      check(`(d) the card's Bundle line is the hash the SDK prints now (card ${facts.bundle}, SDK ${hash1})`, facts.bundle === `Bundle ${hash1}` && facts.bundle.split('sha256:').length === 2)
      check(`(d) it lists the one provider id the SDK's declaration makes (${JSON.stringify(facts.ids)})`, JSON.stringify(facts.ids) === JSON.stringify([providerIdOf(hash1, expected.declarationId)]))
      check(`(d) it is titled with the manifest's name (${facts.name})`, facts.name === declared.name)
      check(`(d) it says what was loaded (${facts.state})`, facts.state === 'Loaded 1 integration')
      check(`(d) it shows the folder's host (${facts.host})`, facts.host.startsWith(`Host ${site.host}`))

      // (e) The row of the declared type: an unpacked row that has not been scored.
      await openPlace(page, 'Name resolution')
      const row = rowNamed(page, declared.name).first()
      check('(e) the resolver is listed', await waitFor(async () => await rowNamed(page, declared.name).count() >= 1))
      const origin = await row.locator('.row-origin').textContent()
      check(`(e) it wears Unpacked and the folder, never Built in (${origin})`, origin === `Unpacked · ${site.name}`)
      check('(e) it wears the Web? mark', await waitFor(async () => await row.locator('.web3-mark').first().getAttribute('data-mark') === 'Web?'))
      check(`(e) it is Working (${await row.locator('.row-health').textContent()})`, await waitFor(async () => ((await row.locator('.row-health').textContent()) ?? '').includes('Working')))

      // (f) What the browser wrote down.
      const entries = readInstalledEntries(userData).filter((entry) => entry.origin === site.origin)
      check(`(f) installed.json holds the integration under the folder's origin (${entries.map((entry) => entry.id).join(',')})`, entries.some((entry) => entry.id === `${site.origin}#${expected.entryId}`))
      check('(f) grants.json pins the folder to the SDK\'s hash', readStoredGrants(userData).some((record) => record.origin === site.origin && record.bundleHash === hash1))
      check('(f) unpacked.json has the folder', JSON.stringify(writtenFolders(userData).map((each) => [each.origin, each.path, each.bundleHash])) === JSON.stringify([[site.origin, site.path, hash1]]))

      // (g) A page asks one NAMES_0_3 lookup: the resolver answers from the SDK's table.
      const opened = await openSite(app, chrome, 'sdk-folder-asks', [{ code: 'NAMES_0_3', groups: ['resolve'] }])
      servers.push(opened.site)
      const shop = await lookup(opened.site, opened.view, `shop${namespace}`)
      // What the template's own table answers for `shop`, read from the project the SDK wrote, so a new sample in the template moves the expectation with it.
      const names = join(site.path, 'names.js')
      const { NAMES } = await import(pathToFileURL(names).href) as { NAMES: Record<string, unknown[]> }
      check(`(g) the resolver answers a name of its table (${JSON.stringify(shop)})`, JSON.stringify(shop) === JSON.stringify(answered(NAMES['shop'] ?? [], declared.name)))

      // (h) A code-only edit: the SDK hashes it, Reload moves it with no question.
      const before = readFileSync(names, 'utf8')
      const edited = before.replace('  shop: [', `  blog: [{ type: 'ipv4', value: '${BLOG[0]?.value ?? ''}' }],\n  shop: [`)
      if (edited === before) throw new Error(`${names} holds no "  shop: [" line to put the new name before: the template moved`)
      writeFileSync(names, edited)
      const hash2 = sdkHash(cli, project)
      check(`(h) the edit moved the SDK's hash (${hash1} to ${hash2})`, hash2 !== hash1)
      page = await openUnpacked(app, chrome)
      card = cardOf(page, site.name)
      check('(h) the card says the folder changed since it was loaded', await waitFor(async () => (await readCard(card)).state === 'Changed since the last load'))
      await cardButton(card, 'Reload').click()
      const movedOnce = await showsBundle(card, hash2)
      check(`(h) the card shows the SDK's new hash (${hash2}; now ${(await readCard(card)).bundle})`, movedOnce)
      check('(h) no question was asked', await questionGone(app))
      const reopened = await visit(app, chrome, `${opened.site.origin}/`)
      const blog = await lookup(opened.site, reopened, `blog${namespace}`)
      check(`(h) the reloaded resolver answers the name the edit added (${JSON.stringify(blog)})`, JSON.stringify(blog) === JSON.stringify(answered(BLOG, declared.name)))

      // (i) A manifest that asks for more: the SDK hashes it, Reload asks the update question.
      const wider = manifestOf()
      const [entry] = wider.integrations
      if (entry === undefined) throw new Error('the manifest lost its integration')
      entry.uses = [...(entry.uses ?? []), WIDER]
      writeFileSync(manifestPath, `${JSON.stringify(wider, null, 2)}\n`)
      const hash3 = sdkHash(cli, project)
      check(`(i) the wider manifest moved the SDK's hash again (${hash2} to ${hash3})`, hash3 !== hash2 && hash3 !== hash1)
      page = await openUnpacked(app, chrome)
      card = cardOf(page, site.name)
      await cardButton(card, 'Reload').click()
      const update = await readQuestion(await openQuestion(app, page))
      check(`(i) the update question names the integration and the folder (${update.title})`, update.title === `Update "${declared.name}" from the folder ${site.name}?`)
      check(`(i) it says nobody publishes the files and offers the update (${JSON.stringify(update.facts)})`, update.facts[0] === UNPACKED_SOURCE_FACT && JSON.stringify(update.buttons) === JSON.stringify(['Keep the old version', 'Update']))
      await answerQuestion(app, 'Update')
      const movedTwice = await showsBundle(card, hash3)
      check(`(i) answered, the card shows the newest hash (${hash3}; now ${(await readCard(card)).bundle})`, movedTwice)
      check('(i) the browser recorded the newest bundle', await waitFor(() => readStoredGrants(userData).some((record) => record.origin === site.origin && record.bundleHash === hash3)))

      // (j) Remove undoes the install.
      const remove = card.locator('[data-action="remove"]')
      await remove.click()
      check('(j) the first press arms Remove', await waitFor(async () => (await remove.textContent()) !== 'Remove'))
      await pressArmed(remove)
      check('(j) the card is gone', await waitFor(async () => await card.count() === 0, 60_000))
      check('(j) installed.json, grants.json and unpacked.json no longer name the folder', await waitFor(() =>
        readInstalledEntries(userData).every((each) => each.origin !== site.origin) && readStoredGrants(userData).every((record) => record.origin !== site.origin) && writtenFolders(userData).length === 0))

      // (k) No native message box was opened.
      nativeAsked.push(...await noNativeDialogs(app))
      check(`(k) no native message box was opened (${JSON.stringify(nativeAsked)}, all calls: ${JSON.stringify(await nativeDialogsAsked(app))})`, nativeAsked.length === 0)
    })
  } finally {
    await closeElectron(app)
    await Promise.all(servers.map(async (server) => { await server.close() }))
  }
}, TEST_TIMEOUT_MS)
