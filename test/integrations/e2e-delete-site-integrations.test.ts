// Deleting a site that added integrations to the browser. Settings > Web3sites names what the site added on its armed Delete, and
// the second press takes the integrations away with the site's data: their rows and records, the code grants each held under
// its own principal, the standard the site defined and the files it ran from. The offering site, the provider two of its
// integrations point at and the standard it defines are the fixture of test/apps/integrations/score-site/. The integrations
// are added by the real install, driven through the test hook, and answered in the panel.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-delete-site-integrations.test.ts
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { codeGrantStorageFor } from '../../src/broker/grants/node-code-grant-storage.js'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { readStoredGrants } from '../../src/main/integrations/grant-store.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { moduleJson } from '../../src/standards/tests/module-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { visit } from '../support/qa-helpers.js'
import { askUseTracked, dismissMissingProviderSheet, readRows, registerBareSite, startAppServer } from './use-support.js'
import { deleteButton } from '../support/web3site-data-support.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { devGrant, grantRequest, manifestOf, openSettings } from '../support/web3sites-kept-support.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { providerFiles, scoreSiteFiles } from '../apps/integrations/score-site/site.mjs'
import { feedCid, feedText } from './catalogue-support.js'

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
const installedIds = (userData: string): string[] => [...new Set(readInstalledEntries(userData).map((entry) => entry.id))].sort()
const codesOf = (userData: string, id: string): string[] => (codeGrantStorageFor(userData, false).read(principalOf(id)) ?? []).map((row) => `${row.code}.${row.group}`)

it('[app:integration-remove-clears-grants] names what a site added on its armed Delete, and the second press removes the site\'s data and the integrations with it', async () => {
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
      const site = await withDeclaredTree(scoreSiteFiles({ scoreAddress: PROVIDER, feedUrl, standard, declare: ['score', 'catalogue', 'trade'] }))
      rig = await startRig({ v1: site, provider: providerFiles(), feed }, {})
      app = await launchPhase(rig, { names: { [SITE]: 'v1', [PROVIDER]: 'provider' } })
      await stubNativeDialogs(app)
      const userData = profileOf(app)
      const chrome = findChrome(app)

      // The site is one the person has permissions for, so Settings > Web3sites lists it; what it added is installed through the real install.
      await devGrant(app, grantRequest(ORIGIN, manifestOf('app.orivon.integrations.delete', 'Score site')))
      await startInstall(app, ['score', 'catalogue', 'trade'])
      await waitQuestion(app, 90_000)
      await answerQuestion(app, 'Add to browser')
      check('the install added three integrations', await waitFor(async () => (await hookState(app!)).outcomes[0]?.outcome === 'installed', 90_000))
      check(`three rows are installed (${JSON.stringify(installedIds(userData))})`, installedIds(userData).length === 3)
      check(`the provider holds a code grant under its own principal (${JSON.stringify(codesOf(userData, 'score'))})`, codesOf(userData, 'score').length === 1)
      check('the site\'s files are held for them', existsSync(join(bundleDirectory(userData), 'pin.json')))

      const settings = await openSettings(app, chrome, '/apps')
      const row = await openWeb3site(settings, 'Score site')
      await row.locator('.w3s-actions').waitFor()
      const remove = deleteButton(row)
      check('Delete is offered, and says nothing yet of what the site added', await remove.isEnabled() && await row.locator('#w3s-armed-integrations').count() === 0)
      await remove.click()
      const armed = row.locator('#w3s-armed-integrations')
      check('the first press arms Delete and names what the site added', await waitFor(async () => /^Press again to delete\. This also removes what .+ added to your browser: Site score, Site catalogue, Trade\.$/.test((await armed.textContent().catch(() => null)) ?? ''), 15_000), String(await armed.textContent().catch(() => null)))
      check('nothing is removed by the first press', installedIds(userData).length === 3 && codesOf(userData, 'score').length === 1)

      await remove.click()
      check('the second press deletes: the row leaves the list', await waitFor(async () => await settings.locator('li.w3s-site', { hasText: 'Score site' }).count() === 0, 60_000))
      check(`the integrations are gone from the registry (${JSON.stringify(installedIds(userData))})`, await waitFor(() => installedIds(userData).length === 0, 15_000))
      check('their records are gone', readStoredGrants(userData).length === 0)
      check('so are the code grants each held', ['score', 'catalogue', 'trade'].every((id) => codesOf(userData, id).length === 0))
      check('and the files the site ran from', !existsSync(bundleDirectory(userData)))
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
      app = await launchPhase(rig, { names: { [SITE]: 'v1', [PROVIDER]: 'provider' } })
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
      await remove.click()
      check('the Delete removed the site', await waitFor(async () => await settings.locator('li.w3s-site', { hasText: 'Score site' }).count() === 0, 60_000))
      check('and its standard', await waitFor(() => installedIds(profileOf(app!)).length === 0, 15_000))
      const profile = profileOf(app)
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      // The site offers the standard again with a function moved into the group the visitor held.
      app = await launchPhase(rig, { names: { [SITE]: 'v2', [PROVIDER]: 'provider' }, reuse: profile })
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
