// An extension a Web3site carries, from a real site at a `.eth` name in the real shell. The site declares the package and the hash
// it is pinned to; the browser asks the install question for the copy, and the extension is registered with the site as its source.
// A site that serves other bytes than the hash it pinned adds nothing and asks nothing. When the name moves to a version that asks
// for no more than was accepted, the new package is installed and the person is only told; a version that asks for more asks the
// install question again, Cancel keeps the old one and the same file is not asked about again, and a later file asks afresh. A name
// that changes owner stops the extension from following the site: the version it runs stays, whatever the site serves.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-extension-site-carried.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase } from '../../../../test/support/e2e-helpers.js'
import { findChrome } from '../../../../test/support/smoke-helpers.mjs'
import { closeSiteInfo, openSiteInfo } from '../../../../test/integrations/use-support.js'
import { openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchPhase, profileOf, startRig } from '../../../../test/web3/app-update-support.js'
import type { Rig } from '../../../../test/web3/app-update-support.js'
import { withDeclaredTree } from '../../../../test/web3/first-visit-support.js'
import { extensionCarrierFiles, sha256Of } from '../../../../test/apps/integrations/extension-carrier/site.mjs'
import { installedExtensions } from '../../../../test/support/preinstalled-packets.js'
import { buildManifestCrx, makeRsaKeyPair } from '../../../../test/extensions/store-crx-support.js'

const SITE = 'carrier.eth'
const ORIGIN = `https://${SITE}`
// The shell learns that a name is served over IPFS and shows it as the address a person types.
const SHOWN = `ipfs://${SITE}`
const NAME = 'Carried blocker'
const ALICE = `0x${'a1'.repeat(20)}`
const BOB = `0x${'b2'.repeat(20)}`
const ADD = 'Add extension'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 6 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 6 + 400_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Hook {
  readonly outcomes: Array<{ outcome: string, ids?: readonly string[], refusals?: ReadonlyArray<{ code: string, words: string }> }>
  readonly updated: Array<{ outcome: string, ids?: readonly string[] }>
}

async function hookState (app: ElectronApplication): Promise<Hook> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return { outcomes: [...hook.outcomes], updated: [...hook.updated] } as Hook
  })
}

async function call (app: ElectronApplication, name: 'install' | 'update', argument: string, ids?: readonly string[]): Promise<void> {
  await app.evaluate((_, [method, value, wanted]) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: Record<string, (value: string, ids?: readonly string[]) => void> }).__orivonDevIntegrationInstall[method as string]!(value as string, wanted as readonly string[] | undefined)
  }, [name, argument, ids] as const)
}

/** Waits until the hook holds `count` entries of `list`, and returns the last. */
async function last<K extends keyof Hook> (app: ElectronApplication, list: K, count: number): Promise<Hook[K][number]> {
  expect(await waitFor(async () => (await hookState(app))[list].length === count, 120_000)).toBe(true)
  return (await hookState(app))[list][count - 1]!
}

const loadedExtensions = async (app: ElectronApplication): Promise<string[]> =>
  await app.evaluate(({ session }) => session.defaultSession.extensions.getAllExtensions().map((extension) => `${extension.name}@${extension.version}`))

const dev = makeRsaKeyPair()
const packageOf = (version: string, hosts: readonly string[]): Buffer => buildManifestCrx({ manifest_version: 3, name: NAME, version, host_permissions: hosts }, dev).bytes

const NARROW = ['https://a.example/*']
const ALL_SITES = ['<all_urls>']
const V1 = packageOf('1.0.0', NARROW)
const V2 = packageOf('1.1.0', NARROW)
const V3 = packageOf('1.2.0', ALL_SITES)
const V4 = packageOf('1.3.0', ALL_SITES)
const V5 = packageOf('1.4.0', ALL_SITES)

const siteOf = async (version: string, crx: Buffer, over: { declaredHash?: string } = {}): Promise<Record<string, string | Uint8Array>> =>
  await withDeclaredTree(extensionCarrierFiles({ version, crx, name: NAME, ...over }))

const carried = (userData: string) => installedExtensions(userData).filter((entry) => entry.source.kind === 'site')

it('[app:integration-extension-pinned-by-hash] [app:integration-extension-follows-site] [app:integration-extension-publisher-hold] an extension a site carries is added by the hash it pins, follows the site when a version asks for no more, asks again when it asks for more, and stops following a new publisher', async () => {
  await runPhase('extension-site-carried', async (check) => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({
        bad: await siteOf('1.0.0', V1, { declaredHash: sha256Of(V2) }),
        v1: await siteOf('1.0.0', V1),
        v2: await siteOf('2.0.0', V2),
        v3: await siteOf('3.0.0', V3),
        v4: await siteOf('4.0.0', V4),
        v5: await siteOf('5.0.0', V5)
      }, {})

      // A site that serves other bytes than the hash it pinned adds nothing and asks nothing.
      app = await launchPhase(rig, { names: { [SITE]: 'bad' }, owners: { [SITE]: ALICE } })
      await stubNativeDialogs(app)
      let userData = profileOf(app)
      await call(app, 'install', `${ORIGIN}/`, ['blocker'])
      const refused = await last(app, 'outcomes', 1)
      check(`the extension is refused (${JSON.stringify(refused)})`, refused.outcome === 'refused' && refused.refusals?.length === 1)
      check(`and the words say what was wrong (${refused.refusals?.[0]?.words})`, /hash/.test(refused.refusals?.[0]?.words ?? ''))
      check('no question was asked and nothing was installed', await questionGone(app) && installedExtensions(userData).length === 0 && !(await loadedExtensions(app)).some((each) => each.startsWith(NAME)))
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // Version 1: the site info lists the extension among what the site brings; Add to browser asks one install question for the copy, with the site as its source and the publisher recorded.
      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: ALICE }, reuse: userData })
      await stubNativeDialogs(app)
      userData = profileOf(app)
      const chrome = findChrome(app)
      await clickAddressBarRetrying(chrome, `${ORIGIN}/`)
      const popup = await openSiteInfo(app, chrome)
      await popup.click('#uses-summary')
      await popup.waitForSelector('#brings-list .brings-add')
      const offered = await popup.locator('#brings-list .brings-row').evaluateAll((list) => list.map((each) => `${each.querySelector('.brings-name')?.textContent ?? ''}|${each.querySelector('.brings-type')?.textContent ?? ''}`))
      check(`the site info lists the extension among what the site brings (${JSON.stringify(offered)})`, offered.length === 1 && offered[0]?.startsWith(`${NAME}|`) === true)
      await popup.click('#brings-list .brings-add')
      const page = await waitQuestion(app, 120_000)
      await page.waitForSelector('.q:not(.arming)')
      const asked = await readQuestion(page)
      check(`the question is the extension's own (${asked.title})`, asked.title === `Add “${NAME}” from ${SHOWN}?` && asked.buttons.join() === `Cancel,${ADD}`)
      check(`it names the one site it reaches, and no double press (${JSON.stringify(asked.choices)})`, asked.choices.length === 1 && asked.choices[0]?.includes('a.example') === true && !asked.warning && asked.doubleNote === '')
      check(`and says whose copy it is, and that the store did not publish it, though it is not judged (${JSON.stringify(asked.facts)})`, JSON.stringify(asked.facts) === JSON.stringify([`Carried by: ${SHOWN}, not from the Chrome Web Store`, `Web3 Score: not judged, for the copy ${SHOWN} carries`]))
      await answerQuestion(app, ADD)
      check('the extension is added', await waitFor(async () => carried(userData).length === 1, 120_000))
      const [first] = carried(userData)
      check(`the registry names the site, the declaration and the file (${JSON.stringify(first?.source)})`, carried(userData).length === 1 && first?.source.kind === 'site' && first.source.origin === ORIGIN && first.source.declarationId === 'blocker' && first.source.hash === sha256Of(V1))
      check(`it follows the site, and the publisher the person accepted is recorded (${JSON.stringify(first?.updater)})`, first?.updater.kind === 'site' && first.updater.lastResult === 'installed' && first.updater.publisher?.kind === 'owner')
      check(`and it runs (${JSON.stringify(await loadedExtensions(app!))})`, await waitFor(async () => (await loadedExtensions(app!)).includes(`${NAME}@1.0.0`)))
      const reopened = await openSiteInfo(app, chrome)
      if (await reopened.locator('#uses-summary').count() > 0) await reopened.click('#uses-summary')
      const addedRow = reopened.locator('#brings-list .brings-row')
      check('and the row reads Added, which cannot be pressed, with an Open link', await addedRow.count() === 1 && await addedRow.locator('.brings-add').textContent() === 'Added' && await addedRow.locator('.brings-add').isDisabled() && await addedRow.locator('.brings-open').textContent() === 'Open')
      await closeSiteInfo(app, reopened)
      const installedAt = first?.updater.kind === 'site' ? first.updater.lastCheckedAt ?? 0 : 0
      await call(app, 'update', ORIGIN)
      const same = await last(app, 'updated', 1)
      const checkedAt = carried(userData)[0]?.updater
      check(`the same file is not asked about, and the look is noted (${JSON.stringify(same)})`, same.outcome === 'none' && await questionGone(app) && checkedAt?.kind === 'site' && (checkedAt.lastCheckedAt ?? 0) > installedAt)
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // Version 2 asks for no more: it is installed, and the person is told.
      app = await launchPhase(rig, { names: { [SITE]: 'v2' }, owners: { [SITE]: ALICE }, reuse: userData })
      await stubNativeDialogs(app)
      userData = profileOf(app)
      await call(app, 'update', ORIGIN)
      const told = await readQuestion(await waitQuestion(app, 120_000))
      check(`the person is told, not asked (${told.title}, ${JSON.stringify(told.buttons)})`, told.title === `${NAME} was updated` && told.buttons.join() === 'OK')
      await answerQuestion(app, 'OK')
      const moved = await last(app, 'updated', 1)
      check(`the update is an outcome of updated (${JSON.stringify(moved)})`, moved.outcome === 'updated')
      const second = carried(userData)[0]
      check(`the registry holds version 1.1.0 from the new file (${second?.version})`, carried(userData).length === 1 && second?.version === '1.1.0' && second.source.kind === 'site' && second.source.hash === sha256Of(V2) && second.id === first?.id)
      check('and the new version runs', await waitFor(async () => (await loadedExtensions(app!)).includes(`${NAME}@1.1.0`)))
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // Version 3 asks for every site: the install question again, in the colour of that reach; Cancel keeps version 1.1.0 and the same file is not asked about again.
      app = await launchPhase(rig, { names: { [SITE]: 'v3' }, owners: { [SITE]: ALICE }, reuse: userData })
      await stubNativeDialogs(app)
      userData = profileOf(app)
      await call(app, 'update', ORIGIN)
      const wide = await waitQuestion(app, 120_000)
      await wide.waitForSelector('.q:not(.arming)')
      const wider = await readQuestion(wide)
      check(`the question is asked again and says every site is a red row (${wider.title}, ${JSON.stringify(wider.risks)})`, wider.title === `Add “${NAME}” from ${SHOWN}?` && wider.warning && wider.risks[0] === 'High')
      check(`the agree button needs two presses (${wider.doubleNote})`, wider.doubleNote.startsWith(`Press ${ADD} twice`))
      await answerQuestion(app, 'Cancel')
      check('declining is an outcome of kept', (await last(app, 'updated', 1)).outcome === 'kept')
      const kept = carried(userData)[0]
      check(`version 1.1.0 stays, and the file it declined is remembered (${JSON.stringify(kept?.updater)})`, kept?.version === '1.1.0' && kept.updater.kind === 'site' && kept.updater.declinedHash === sha256Of(V3) && (kept.updater.lastResult ?? '').includes('needs your approval'))
      check('and still runs', (await loadedExtensions(app)).includes(`${NAME}@1.1.0`))
      await call(app, 'update', ORIGIN)
      check('the same file is not asked about again', (await last(app, 'updated', 2)).outcome === 'none' && await questionGone(app) && carried(userData)[0]?.version === '1.1.0')
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // A further file that asks for the same is asked about afresh, and agreeing takes it.
      app = await launchPhase(rig, { names: { [SITE]: 'v4' }, owners: { [SITE]: ALICE }, reuse: userData })
      await stubNativeDialogs(app)
      userData = profileOf(app)
      await call(app, 'update', ORIGIN)
      const again = await readQuestion(await waitQuestion(app, 120_000))
      check(`a new file is asked about (${again.title})`, again.title === `Add “${NAME}” from ${SHOWN}?` && again.warning)
      await answerQuestion(app, ADD)
      const taken = await last(app, 'updated', 1)
      check(`agreeing installs it (${JSON.stringify(taken)})`, taken.outcome === 'updated')
      const third = carried(userData)[0]
      check(`the registry holds version 1.3.0 and has forgotten the declined file (${JSON.stringify(third?.updater)})`, third?.version === '1.3.0' && third.updater.kind === 'site' && third.updater.declinedHash === undefined && third.source.kind === 'site' && third.source.hash === sha256Of(V4))
      check('and the new version runs', await waitFor(async () => (await loadedExtensions(app!)).includes(`${NAME}@1.3.0`)))
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // The name changes hands: the extension is not moved to what the new owner serves, and nothing is asked.
      app = await launchPhase(rig, { names: { [SITE]: 'v5' }, owners: { [SITE]: BOB }, reuse: userData })
      await stubNativeDialogs(app)
      userData = profileOf(app)
      await call(app, 'update', ORIGIN)
      const held = await last(app, 'updated', 1)
      const stayed = carried(userData)[0]
      check(`nothing is asked and nothing moves (${JSON.stringify(held)})`, held.outcome === 'none' && await questionGone(app) && stayed?.version === '1.3.0' && stayed.source.kind === 'site' && stayed.source.hash === sha256Of(V4))
      check(`the record says why (${JSON.stringify(stayed?.updater)})`, stayed?.updater.kind === 'site' && (stayed.updater.lastResult ?? '').includes('new publisher') && stayed.updater.publisher?.kind === 'owner')
      check('and the version it runs is the one the person accepted', (await loadedExtensions(app)).includes(`${NAME}@1.3.0`))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)

/** The site of `siteOf` with a search engine beside its extension, so that adding the engine alone makes a package of the site. */
const withEngine = async (version: string, crx: Buffer): Promise<Record<string, string | Uint8Array>> => {
  const files = extensionCarrierFiles({ version, crx, name: NAME })
  const manifest = JSON.parse(files['.well-known/orivon.json'] as string) as { integrations: unknown[] }
  return await withDeclaredTree({
    ...files,
    '.well-known/orivon.json': JSON.stringify({ ...manifest, integrations: [{ type: 'search', id: 'finder', name: 'Carrier finder', url: 'https://finder.example/?q=%s' }, ...manifest.integrations] })
  })
}

const requestOf = async (page: Page, command: object): Promise<unknown> =>
  await page.evaluate(async (body) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', body), command)

it('[app:integration-package-adds-extension] a package that carries a browser extension offers Add for it on its page, which asks the extension install question, adds the copy with the package\'s site as its source, and lists it among the package\'s integrations', async () => {
  await runPhase('extension-package-page', async (check) => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({ pkg: await withEngine('1.0.0', V1) }, {})
      app = await launchPhase(rig, { names: { [SITE]: 'pkg' }, owners: { [SITE]: ALICE } })
      await stubNativeDialogs(app)
      const userData = profileOf(app)
      const chrome = findChrome(app)

      // The person adds the site's search engine and not its extension: the package is theirs, and carries a file nothing of it has installed.
      await call(app, 'install', `${ORIGIN}/`, ['finder'])
      await answerQuestion(app, 'Add to browser')
      const engine = await last(app, 'outcomes', 1)
      check(`only the engine is added (${JSON.stringify(engine)})`, engine.outcome === 'installed' && engine.ids?.length === 1 && carried(userData).length === 0)

      const first = await openIntegrations(app, chrome, '/')
      const listed = await requestOf(first, { type: 'packages' }) as { packages: ReadonlyArray<{ name: string, origin?: string }> }
      const name = listed.packages.find((each) => each.origin === ORIGIN)?.name
      check(`the site is a package (${String(name)})`, name !== undefined)
      const page = await openIntegrations(app, chrome, `/package/${name ?? ''}`)
      const extensions = page.locator('.pwo-card', { hasText: 'Browser extensions' })
      await extensions.waitFor({ timeout: 60_000 })
      const rows = await extensions.locator('.pwo-irow').evaluateAll((list) => list.map((each) => each.textContent ?? ''))
      check(`the page lists the extension with Add (${JSON.stringify(rows)})`, rows.length === 1 && rows[0]?.startsWith(NAME) === true && await extensions.getByRole('button', { name: 'Add', exact: true }).count() === 1)

      await extensions.getByRole('button', { name: 'Add', exact: true }).click()
      const asked = await readQuestion(await waitQuestion(app, 120_000))
      check(`Add asks the extension's own install question, naming the site (${asked.title})`, asked.title === `Add “${NAME}” from ${SHOWN}?` && asked.buttons.join() === `Cancel,${ADD}`)
      await answerQuestion(app, ADD)
      check('the extension is added', await waitFor(async () => carried(userData).length === 1, 120_000))
      const [entry] = carried(userData)
      check(`with the package's site and the declaration as its source (${JSON.stringify(entry?.source)})`, entry?.source.kind === 'site' && entry.source.origin === ORIGIN && entry.source.declarationId === 'blocker' && entry.source.hash === sha256Of(V1))
      check(`and it runs (${JSON.stringify(await loadedExtensions(app))})`, await waitFor(async () => (await loadedExtensions(app!)).includes(`${NAME}@1.0.0`)))

      // The page is read again: the row reads Added, and the extension is one of the package's integrations.
      await page.waitForFunction((words) => [...document.querySelectorAll('.pwo-card')].some((card) => card.textContent?.includes('Browser extensions') === true && card.textContent.includes(words)), 'Added', { timeout: 60_000 })
      check('the row reads Added and has no Add left', await extensions.getByRole('button', { name: 'Add', exact: true }).count() === 0)
      const members = await page.locator('.pwo-grp .pwo-irow').evaluateAll((list) => list.map((each) => each.textContent ?? ''))
      check(`the package lists the extension among its integrations (${JSON.stringify(members)})`, members.some((text) => text.includes(NAME)))
      check('the engine and the extension are both held, and nothing was asked a second time', await questionGone(app) && (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)
