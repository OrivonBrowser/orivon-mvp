// Deleting a site that added integrations and carries an extension. Settings > Web3sites lists each of them on its armed Delete,
// each with a box that starts unticked. The second press deletes the site's data and takes away only the ticked ones: their rows and
// records, the code grants each held under its own principal, the standard the site defined and the files it ran from, and for the
// extension its registration and load. What was not ticked stays installed, with its record, its code grants and the files it runs from. The offering site, the provider
// two of its integrations point at and the standard it defines are the fixture of test/apps/integrations/score-site/, and the
// extension is the package of test/apps/integrations/extension-carrier/ declared by the same site. They are added by the real
// install, driven through the test hook, and answered in the panel.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-delete-site-integrations.test.ts
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { codeGrantStorageFor } from '../../src/broker/grants/node-code-grant-storage.js'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { installedExtensions, installedIds } from '../support/preinstalled-packets.js'
import { moduleJson } from '../../src/standards/tests/module-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import type { Integration } from '../../src/contracts/index.js'
import { launchShell, visit } from '../support/qa-helpers.js'
import { siteGrants } from './install-seam-support.js'
import { askUseTracked, dismissMissingProviderSheet, readRows, registerBareSite, startAppServer } from './use-support.js'
import { deleteButton, removeChoice, removeChoices, userDataOf } from '../support/web3site-data-support.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { devGrant, grantRequest, manifestOf, openSettings } from '../support/web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { providerFiles, scoreSiteFiles } from '../apps/integrations/score-site/site.mjs'
import { extensionCarrierFiles } from '../apps/integrations/extension-carrier/site.mjs'
import { buildManifestCrx, makeRsaKeyPair } from '../extensions/store-crx-support.js'
import { feedCid, feedText } from './catalogue-support.js'
import { seedInstalledIntegrations } from './seed-support.js'

const SITE = 'scoresite.eth'
const PROVIDER = 'scoreprov.eth'
const ORIGIN = `https://${SITE}`
const TRADE = `TRADE_0_1@${SITE}`
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 8 + APP_CLOSE_RACE_MS * 3 + 600_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

interface Hook {
  readonly outcomes: Array<{ outcome: string, ids?: readonly string[] }>
}

async function hookState (app: ElectronApplication): Promise<Hook> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return { outcomes: [...hook.outcomes] } as Hook
  })
}

async function startInstall (app: ElectronApplication, ids: string[]): Promise<void> {
  await app.evaluate((_, [url, only]) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string, ids?: string[]) => void } }).__orivonDevIntegrationInstall.install(url as string, only as string[])
  }, [`${ORIGIN}/`, ids] as const)
}

const bundleDirectory = (userData: string): string => join(userData, 'integrations', 'bundles', originHash(ORIGIN))
const codesOf = (userData: string, id: string): string[] => (codeGrantStorageFor(userData, false).read(principalOf(id)) ?? []).map((row) => `${row.code}.${row.group}`)

const NAME = 'Carried blocker'

const loadedExtensions = async (app: ElectronApplication): Promise<string[]> =>
  await app.evaluate(({ session }) => session.defaultSession.extensions.getAllExtensions().map((extension) => extension.name))

/** The score site, declaring besides its integrations the extension package `crx` (the extension-carrier fixture's declaration, added to the same manifest). */
async function siteWithExtension (options: Parameters<typeof scoreSiteFiles>[0], crx: Uint8Array): Promise<Record<string, string | Uint8Array>> {
  const base = scoreSiteFiles(options)
  const carrier = extensionCarrierFiles({ crx, name: NAME })
  const manifest = JSON.parse(base['.well-known/orivon.json'] as string) as { assets?: string[], integrations: unknown[] }
  const declared = JSON.parse(carrier['.well-known/orivon.json'] as string) as { assets: string[], integrations: unknown[] }
  const files = { ...base, '.well-known/orivon.json': JSON.stringify({ ...manifest, assets: [...manifest.assets ?? [], ...declared.assets], integrations: [...manifest.integrations, ...declared.integrations] }), 'blocker.crx': crx }
  return await withDeclaredTree(files)
}

it('[app:integration-remove-clears-grants] [app:site-delete-keeps-what-it-added-unless-ticked] lists each integration and extension a site added on its armed Delete, unticked: the second press deletes the site and keeps them all, and a later one takes away only the ticked', async () => {
  await runPhase('delete-site-integrations', async (check) => {
    const module = moduleJson()
    module.code = TRADE
    const body = JSON.stringify(module)
    const standard = { code: TRADE, file: 'trade.json', body, hash: sha256(body) }
    const feed = feedText('Fixture feed', [{ address: 'fixture.eth', name: 'Fixture entry' }])
    const feedUrl = `ipfs://${await feedCid(feed)}`
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      const crx = buildManifestCrx({ manifest_version: 3, name: NAME, version: '1.0.0', host_permissions: ['https://a.example/*'] }, makeRsaKeyPair()).bytes
      const site = await siteWithExtension({ scoreAddress: PROVIDER, feedUrl, standard, declare: ['score', 'catalogue', 'trade'] }, crx)
      rig = await startRig({ v1: site, provider: providerFiles(), feed }, {})
      app = await launchPhase(rig, { names: { [SITE]: 'v1', [PROVIDER]: 'provider' }, owners: ownedByPublisher(SITE) })
      await stubNativeDialogs(app)
      const userData = profileOf(app)
      const chrome = findChrome(app)
      const carried = (): number => installedExtensions(userData).filter((entry) => entry.source.kind === 'site').length

      // The site is one the person has permissions for, so Settings > Web3sites lists it; what it added is installed through the real install.
      const grant = grantRequest(ORIGIN, manifestOf('app.orivon.integrations.delete', 'Score site'))
      await devGrant(app, grant)
      await startInstall(app, ['score', 'catalogue', 'trade', 'blocker'])
      await waitQuestion(app, 90_000)
      await answerQuestion(app, 'Add to browser')
      await waitQuestion(app, 90_000)
      await answerQuestion(app, 'Add extension')
      check('the install added the three integrations and the extension', await waitFor(async () => (await hookState(app!)).outcomes[0]?.outcome === 'installed' && carried() === 1, 90_000))
      check(`three rows are installed (${JSON.stringify(installedIds(userData))})`, installedIds(userData).length === 3)
      check(`the provider holds a code grant under its own principal (${JSON.stringify(codesOf(userData, 'score'))})`, codesOf(userData, 'score').length === 1)
      check('the site\'s files are held for them', existsSync(join(bundleDirectory(userData), 'pin.json')))
      check('and the extension runs', await waitFor(async () => (await loadedExtensions(app!)).includes(NAME)))

      const settings = await openSettings(app, chrome, '/apps')
      const row = await openWeb3site(settings, 'Score site')
      await row.locator('.w3s-actions').waitFor()
      const remove = deleteButton(row)
      check('Delete is offered, and says nothing yet of what the site added', await remove.isEnabled() && await row.locator('#w3s-armed-integrations').count() === 0)
      await remove.click()
      const armed = row.locator('#w3s-armed-integrations')
      check('the first press arms Delete and says the integrations and extensions the site added stay unless ticked', await waitFor(async () => /^Press again to delete\. What integrations keep for the site goes with it too, including lasting addresses, which can then never be updated again\. The integrations and extensions .+ added to your browser stay there unless you tick them:$/.test((await armed.textContent().catch(() => null)) ?? ''), 15_000), String(await armed.textContent().catch(() => null)))
      const rows = await removeChoices(row)
      check(`it lists each integration and the extension, every box unticked (${JSON.stringify(rows)})`, JSON.stringify(rows) === JSON.stringify(['Site score (Web3 Score)|unticked', 'Site catalogue (catalogue)|unticked', 'Trade (standard)|unticked', `${NAME} (extension)|unticked`]))
      check('nothing is removed by the first press', installedIds(userData).length === 3 && codesOf(userData, 'score').length === 1 && carried() === 1)

      // Nothing ticked: the site's data goes, and everything it added stays.
      await remove.click()
      check('the second press deletes: the row leaves the list', await waitFor(async () => await settings.locator('li.w3s-site', { hasText: 'Score site' }).count() === 0, 60_000))
      check('and the list says nothing was removed from the browser', await waitFor(async () => /^Deleted .+: its files, browser storage, permissions and offline copy\.$/.test(await settings.locator('li.w3s-status').first().textContent() ?? ''), 15_000))
      check(`the three integrations are still installed (${JSON.stringify(installedIds(userData))})`, installedIds(userData).length === 3)
      check('with their records and the code grant the provider held', siteGrants(userData, ORIGIN).length === 3 && codesOf(userData, 'score').length === 1)
      check('and the files they run from', existsSync(join(bundleDirectory(userData), 'pin.json')))
      check('the extension is still registered and loaded', carried() === 1 && (await loadedExtensions(app)).includes(NAME))

      // The site is given a permission again, and this time two of the four are ticked.
      await devGrant(app, grant)
      const again = await openWeb3site(settings, 'Score site')
      await again.locator('.w3s-actions').waitFor()
      const second = deleteButton(again)
      await second.click()
      await again.locator('#w3s-armed-integrations').waitFor()
      await removeChoice(again, 'Site score').check()
      await removeChoice(again, NAME).check()
      check(`two boxes are ticked, and the others are not (${JSON.stringify(await removeChoices(again))})`, JSON.stringify(await removeChoices(again)) === JSON.stringify(['Site score (Web3 Score)|ticked', 'Site catalogue (catalogue)|unticked', 'Trade (standard)|unticked', `${NAME} (extension)|ticked`]))
      await second.click()
      check('the second press deletes: the row leaves the list', await waitFor(async () => await settings.locator('li.w3s-site', { hasText: 'Score site' }).count() === 0, 60_000))
      // The status is written once the Delete has answered, which can be after the list has dropped the row.
      const status = async (): Promise<string> => await settings.locator('li.w3s-status').first().textContent() ?? ''
      const named = await waitFor(async () => (await status()).endsWith(` offline copy. Removed from your browser too: Site score, ${NAME}.`), 15_000)
      check(`and the list names what went with the site (${JSON.stringify(await status())})`, named)
      check(`the ticked integration is gone and the others stay (${JSON.stringify(installedIds(userData))})`, await waitFor(() => installedIds(userData).join() === `${ORIGIN}#catalogue,${ORIGIN}#trade`, 15_000))
      check('its code grant went with it', codesOf(userData, 'score').length === 0)
      check(`and its record, while the records of the two that stay are kept (${JSON.stringify(siteGrants(userData, ORIGIN).map((grant) => grant.declarationId))})`, JSON.stringify(siteGrants(userData, ORIGIN).map((grant) => grant.declarationId).sort()) === JSON.stringify(['catalogue', 'trade']))
      check('the extension is unregistered and unloaded', await waitFor(async () => carried() === 0 && !(await loadedExtensions(app!)).includes(NAME), 30_000))
      check('the files stay for the integrations that remain', existsSync(join(bundleDirectory(userData), 'pin.json')))
      check('the shell asked nothing more and opened no native message box', await questionGone(app) && (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('[app:integration-remove-clears-grants] a visitor granted a code the site defined is asked again after the Delete and the site\'s next offer of that standard, with a function moved into the group it held', async () => {
  await runPhase('delete-site-integrations-visitor', async (check) => {
    const first = moduleJson()
    first.code = TRADE
    const firstBody = JSON.stringify(first)
    const moved = moduleJson()
    moved.code = TRADE
    moved.functions.broadcastTransaction.group = 'read'
    delete moved.groups.broadcast
    const movedBody = JSON.stringify(moved)
    const standardOf = (body: string): { code: string, file: string, body: string, hash: string } => ({ code: TRADE, file: 'trade.json', body, hash: sha256(body) })
    const feed = feedText('Fixture feed', [{ address: 'fixture.eth', name: 'Fixture entry' }])
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    const visitor = await startAppServer()
    try {
      const options = { scoreAddress: PROVIDER, feedUrl: `ipfs://${await feedCid(feed)}`, declare: ['trade'] }
      const v1 = await withDeclaredTree(scoreSiteFiles({ ...options, standard: standardOf(firstBody) }))
      const v2 = await withDeclaredTree(scoreSiteFiles({ ...options, version: '2.0.0', standard: standardOf(movedBody) }))
      rig = await startRig({ v1, v2, provider: providerFiles(), feed }, {})
      app = await launchPhase(rig, { names: { [SITE]: 'v1', [PROVIDER]: 'provider' }, owners: ownedByPublisher(SITE) })
      await stubNativeDialogs(app)
      const chrome = findChrome(app)

      await devGrant(app, grantRequest(ORIGIN, manifestOf('app.orivon.integrations.delete', 'Score site')))
      await startInstall(app, ['trade'])
      await waitQuestion(app, 90_000)
      await answerQuestion(app, 'Add to browser')
      check('the site\'s standard is installed', await waitFor(async () => (await hookState(app!)).outcomes[0]?.outcome === 'installed', 90_000))

      // A visitor is let use the standard the site defined, and the grant is remembered.
      await registerBareSite(app, visitor.origin, 'app.orivon.integrations.visitor')
      const page = await visit(app, chrome, `${visitor.origin}/`)
      const asked = askUseTracked(visitor, page, [TRADE])
      await waitQuestion(app, 30_000)
      await answerQuestion(app, 'Allow on this site')
      const answered = await asked.outcome
      check(`the visitor's ask is answered, not refused (${JSON.stringify(answered)})`, !('error' in answered))
      // Nothing provides a third-party standard here, so the answer is followed by the sheet that says so.
      await dismissMissingProviderSheet(app)

      // The Delete takes the site's standard with its integrations.
      const settings = await openSettings(app, chrome, '/apps')
      const row = await openWeb3site(settings, 'Score site')
      await row.locator('.w3s-actions').waitFor()
      const remove = deleteButton(row)
      await remove.click()
      await row.locator('#w3s-armed-integrations').waitFor()
      await removeChoice(row, 'Trade').check()
      await remove.click()
      check('the Delete removed the site', await waitFor(async () => await settings.locator('li.w3s-site', { hasText: 'Score site' }).count() === 0, 60_000))
      check('and its standard, which was ticked', await waitFor(() => installedIds(profileOf(app!)).length === 0, 15_000))
      const profile = profileOf(app)
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      // The site offers the standard again with a function moved into the group the visitor held.
      app = await launchPhase(rig, { names: { [SITE]: 'v2', [PROVIDER]: 'provider' }, owners: ownedByPublisher(SITE), reuse: profile })
      await stubNativeDialogs(app)
      await startInstall(app, ['trade'])
      await waitQuestion(app, 90_000)
      await answerQuestion(app, 'Add to browser')
      check('the standard is installed again', await waitFor(async () => (await hookState(app!)).outcomes[0]?.outcome === 'installed', 90_000))
      await registerBareSite(app, visitor.origin, 'app.orivon.integrations.visitor')
      const again = await visit(app, findChrome(app), `${visitor.origin}/`)
      const reasked = askUseTracked(visitor, again, [TRADE])
      const panel = await waitQuestion(app, 30_000)
      await panel.waitForSelector('.q:not(.arming)')
      const question = await readQuestion(panel)
      check(`the visitor is asked again, from the start: nothing it held on the old standard stands (${question.title})`, /wants to use your Bitcoin network$/.test(question.title))
      check('about the standard, now one group', JSON.stringify((await readRows(panel)).map((r) => r.tag)) === JSON.stringify([TRADE]))
      await answerQuestion(app, 'Not now')
      check('and the call answers denied until it is let in', JSON.stringify(await reasked.outcome) === JSON.stringify({ error: 'denied' }))
      check('no native message box opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
      await visitor.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('[app:site-delete-keeps-what-it-added-unless-ticked] names the libraries a site added on its armed Delete, and the second press releases the ones it named with the last integration that goes', async () => {
  await runPhase('delete-site-libraries', async (check) => {
    const LIBS = 'https://libs.example'
    const MIXED = 'https://mixed.example'
    const library = (id: string, name: string): Integration => ({ type: 'library', id, name, library: `lib.${id}@1.0.0`, module: `lib/${id}.wasm`, hash: sha256(id) }) as unknown as Integration
    const { app, chrome } = await launchShell({
      seedProfile: async (dir: string) => {
        seedInstalledIntegrations(dir, LIBS, [library('helper', 'Libs helper')])
        seedInstalledIntegrations(dir, MIXED, [{ type: 'web3-score', id: 'score', name: 'Mixed score', address: 'mixed.eth' }, library('adder', 'Mixed adder')])
      }
    })
    try {
      await stubNativeDialogs(app)
      const userData = await userDataOf(app)
      const rowsOf = (origin: string): string[] => readInstalledEntries(userData).filter((entry) => entry.origin === origin).map((entry) => entry.id).sort()
      await devGrant(app, grantRequest(LIBS, manifestOf('app.orivon.integrations.libs', 'Libs site')))
      await devGrant(app, grantRequest(MIXED, manifestOf('app.orivon.integrations.mixed', 'Mixed site')))
      const settings = await openSettings(app, chrome, '/apps')
      check(`the seed holds the library of the first site and the score and library of the second (${JSON.stringify([rowsOf(LIBS), rowsOf(MIXED)])})`, rowsOf(LIBS).length === 1 && rowsOf(MIXED).length === 2)

      // A site that added a library alone: the question names it, and the second press releases it.
      const libs = await openWeb3site(settings, 'Libs site')
      await libs.locator('.w3s-actions').waitFor()
      await deleteButton(libs).click()
      const line = libs.locator('#w3s-armed-integrations')
      check('the first press names the library that goes with the site, and lists nothing to tick', await waitFor(async () => (await line.textContent().catch(() => null)) === 'Press again to delete. What integrations keep for the site goes with it too, including lasting addresses, which can then never be updated again. The libraries libs.example added to your browser go with it: Libs helper.' && await libs.locator('#w3s-remove-choices').count() === 0, 15_000), String(await line.textContent().catch(() => null)))
      check('nothing is released by the first press', rowsOf(LIBS).length === 1)
      await deleteButton(libs).click()
      check('the second press deletes: the row leaves the list', await waitFor(async () => await settings.locator('li.w3s-site', { hasText: 'Libs site' }).count() === 0, 60_000))
      check('and the list names the library that went', (await settings.locator('li.w3s-status').first().textContent() ?? '').endsWith(' offline copy. Removed from your browser too: Libs helper.'))
      check(`the library row is gone (${JSON.stringify(rowsOf(LIBS))})`, await waitFor(() => rowsOf(LIBS).length === 0, 15_000))

      // A site that added an integration and a library: nothing ticked keeps both, and ticking the integration takes both.
      const mixed = await openWeb3site(settings, 'Mixed site')
      await mixed.locator('.w3s-actions').waitFor()
      await deleteButton(mixed).click()
      const libraries = mixed.locator('#w3s-armed-libraries')
      check('the library stays while the integration does, and the question says so', await waitFor(async () => (await libraries.textContent().catch(() => null)) === 'Its libraries stay while an integration of mixed.example stays: Mixed adder.', 15_000), String(await libraries.textContent().catch(() => null)))
      await deleteButton(mixed).click()
      check('the second press deletes with nothing ticked: the row leaves the list', await waitFor(async () => await settings.locator('li.w3s-site', { hasText: 'Mixed site' }).count() === 0, 60_000))
      check(`and the integration and its library are still installed (${JSON.stringify(rowsOf(MIXED))})`, rowsOf(MIXED).length === 2)

      await devGrant(app, grantRequest(MIXED, manifestOf('app.orivon.integrations.mixed', 'Mixed site')))
      const again = await openWeb3site(settings, 'Mixed site')
      await again.locator('.w3s-actions').waitFor()
      await deleteButton(again).click()
      await again.locator('#w3s-armed-libraries').waitFor()
      await removeChoice(again, 'Mixed score').check()
      check('ticking the integration says the library goes with it', await waitFor(async () => (await again.locator('#w3s-armed-libraries').textContent().catch(() => null)) === 'Its libraries go too, since no integration of mixed.example stays: Mixed adder.', 15_000))
      await deleteButton(again).click()
      check('the second press deletes: the row leaves the list', await waitFor(async () => await settings.locator('li.w3s-site', { hasText: 'Mixed site' }).count() === 0, 60_000))
      check(`the integration and the library are gone (${JSON.stringify(rowsOf(MIXED))})`, await waitFor(() => rowsOf(MIXED).length === 0, 15_000))
      check('the shell asked nothing more and opened no native message box', await questionGone(app) && (await noNativeDialogs(app)).length === 0)
    } finally {
      await closeElectron(app)
    }
  })
}, TEST_TIMEOUT_MS)
