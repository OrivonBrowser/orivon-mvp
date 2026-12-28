// What happens to the integrations a site offered once they are added, from a real site at a `.eth` name in the real shell. A
// version of the site that asks for more is asked about once for the whole site, listing only what is new; 'Keep the old version'
// changes nothing and is not asked again for that version, and a further move of the name asks again; 'Update' moves every
// integration of the site to the new files, grants what was newly asked and nothing the person did not see, and never touches the
// site's own pin. A version that asks for nothing more is not asked about. A name that changes owner stops the integrations of the
// site until the person accepts the new publisher. The install is the real one and the look is the standing watch's, started through
// the test hook; every question is answered in the panel. A site opened as an app is a second, separate thing: its own update
// and the integrations' are different questions about different files, and answering one leaves the other as it was. An Account
// whose declaration is the one accepted but whose page changed is asked about in one row, since a page declares no hash of its
// code: Keep the old version leaves the copy whole, and Update moves it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integration-update.test.ts
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { codeGrantStorageFor } from '../../src/broker/grants/node-code-grant-storage.js'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { readStoredGrants } from '../../src/main/integrations/grant-store.js'
import { moduleJson } from '../../src/standards/tests/module-fixture.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase, shownOnIpfs } from '../support/e2e-helpers.js'
import { answerAccepting, answerQuestion, noNativeDialogs, questionGone, readChoiceDetails, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { eventually, launchPhase, pinOf, profileOf, runsAsApp, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { providerFiles } from '../apps/integrations/score-site/site.mjs'
import { testAccountSiteFiles } from '../apps/integrations/test-account/site.mjs'

const SITE = 'updsite.eth'
const PROVIDER = 'updprov.eth'
const ORIGIN = `https://${SITE}`
/** The grant records of the site under test: a fresh profile already holds the records of the rows the browser ships. */
const siteGrants = (userData: string) => readStoredGrants(userData).filter((record) => record.origin === ORIGIN)
const TRADE = `TRADE_0_1@${SITE}`
const ALICE = `0x${'a1'.repeat(20)}`
const BOB = `0x${'b2'.repeat(20)}`
const SHOWN = shownOnIpfs(`${ORIGIN}/`)
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 6 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 5 + 400_000
const SITEPIN_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 30 + APP_CLOSE_RACE_MS * 3 + 300_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

interface Hook {
  readonly outcomes: Array<{ outcome: string, ids?: readonly string[], bundleHash?: string }>
  readonly updated: Array<{ outcome: string, ids?: readonly string[], bundleHash?: string, words?: readonly string[] }>
  readonly reviewed: Array<{ outcome: string, reason?: string }>
}

async function hookState (app: ElectronApplication): Promise<Hook> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return { outcomes: [...hook.outcomes], updated: [...hook.updated], reviewed: [...hook.reviewed] } as Hook
  })
}

async function call (app: ElectronApplication, name: 'install' | 'update' | 'review', argument: string): Promise<void> {
  await app.evaluate((_, [method, value]) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: Record<string, (value: string) => void> }).__orivonDevIntegrationInstall[method as string]!(value as string)
  }, [name, argument] as const)
}

/** Waits until the hook holds `count` entries of `list`, and returns the last. */
async function last<K extends 'outcomes' | 'updated' | 'reviewed'> (app: ElectronApplication, list: K, count: number): Promise<Hook[K][number]> {
  expect(await waitFor(async () => (await hookState(app))[list].length === count, 120_000)).toBe(true)
  return (await hookState(app))[list][count - 1]!
}

const bundleDirectory = (userData: string): string => join(userData, 'integrations', 'bundles', originHash(ORIGIN))
const heldBy = (userData: string, principal: string): ReadonlyArray<{ code: string, group: string }> => codeGrantStorageFor(userData, false).read(principal) ?? []
const codesOf = (userData: string, id: string): string[] => heldBy(userData, principalOf(id)).map((row) => `${row.code}.${row.group}`)
const recordOf = (userData: string, id: string) => siteGrants(userData).find((record) => record.declarationId === id)

interface Version {
  readonly searchBackground?: boolean
  readonly scoreReads?: boolean
  /** The site is also an app: its page points at its manifest, which asks for a network the person is asked about. */
  readonly asApp?: boolean
  /** The site offers no Web3 Score provider, so the one the person chose is the only one that judges its app's updates. */
  readonly withoutScore?: boolean
}

async function siteFiles (version: string, what: Version = {}): Promise<Record<string, string>> {
  const module = moduleJson()
  module.code = TRADE
  const body = JSON.stringify(module)
  const integrations = [
    ...(what.withoutScore === true ? [] : [{ type: 'web3-score', id: 'score', name: 'Site score', address: PROVIDER, ...(what.scoreReads === true ? { uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'To read the contracts a site is built on.' }] } : {}) }]),
    { type: 'search', id: 'search', name: 'Site search', url: 'https://search.example/?q=%s', ...(what.searchBackground === true ? { background: true } : {}) },
    { type: 'standard', id: 'trade', name: 'Trade', code: TRADE, module: 'trade.json', hash: sha256(body) }
  ]
  return await withDeclaredTree({
    'index.html': what.asApp === true
      ? `<!doctype html><meta charset="utf-8"><title>Update site ${version}</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>Update site ${version}</body>`
      : `<!doctype html><meta charset="utf-8"><title>Update site</title><body>Update site ${version}</body>`,
    '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id: 'update.site.example', name: 'Update site', version, entry: 'index.html', assets: ['trade.json'], capabilities: what.asApp === true ? { net: { https: { connect: ['api.example.com:443'] } } } : {}, integrations }),
    'trade.json': body
  })
}

const WIDER: Version = { searchBackground: true, scoreReads: true }

it('[app:integration-update-reasks] [app:integration-update-keeps-old] [app:integration-publisher-stop] a version that asks for more is asked about once for the site, keeping the old one changes nothing, and a new publisher stops the integrations until the person accepts it', async () => {
  await runPhase('integration-update', async (check) => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({ v1: await siteFiles('1.0.0'), v2: await siteFiles('2.0.0', WIDER), v3: await siteFiles('3.0.0', WIDER), v4: await siteFiles('4.0.0'), provider: providerFiles() }, {})

      // Added at version 1: one question, and the publisher is recorded beside what was accepted.
      app = await launchPhase(rig, { names: { [SITE]: 'v1', [PROVIDER]: 'provider' }, owners: { [SITE]: ALICE } })
      await stubNativeDialogs(app)
      let userData = profileOf(app)
      await call(app, 'install', `${ORIGIN}/`)
      await answerQuestion(app, 'Add to browser')
      const added = await last(app, 'outcomes', 1)
      check(`all three are added (${JSON.stringify(added)})`, added.outcome === 'installed' && added.ids?.length === 3)
      const accepted = siteGrants(userData)
      const hashes = accepted.map((record) => record.declarationHash)
      const bundleBefore = added.bundleHash
      check(`each record holds the publisher read at the add (${JSON.stringify(accepted.map((record) => record.publisher))})`, accepted.length === 3 && accepted.every((record) => record.publisher?.kind === 'owner' && record.publisher.owner === ALICE && record.stopped === undefined))
      check('and the files they run from', bundleBefore !== undefined && accepted.every((record) => record.bundleHash === bundleBefore))
      await call(app, 'update', ORIGIN)
      check(`the same declarations are not asked about (${JSON.stringify((await last(app, 'updated', 1)))})`, (await last(app, 'updated', 1)).outcome === 'none' && await questionGone(app))
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // Version 2 asks for more in two integrations: one question for the site, only what is new, and Keep the old version changes nothing.
      app = await launchPhase(rig, { names: { [SITE]: 'v2', [PROVIDER]: 'provider' }, owners: { [SITE]: ALICE }, reuse: userData })
      await stubNativeDialogs(app)
      userData = profileOf(app)
      await call(app, 'update', ORIGIN)
      const page = await waitQuestion(app, 120_000)
      await page.waitForSelector('.q:not(.arming)')
      const asked = await readQuestion(page)
      check(`one question names the two integrations that ask for more (${asked.title})`, asked.title.startsWith('Update 2 integrations from ') && asked.title.includes(SITE))
      check(`it says what happened (${asked.message})`, asked.message.includes('has a new version of these integrations that asks for more'))
      check(`it lists the new rows only, under the names they belong to (${JSON.stringify(asked.choices)})`, asked.choices.some((row) => row.includes('Runs while the browser runs')) && asked.choices.length === 2 && !asked.choices.some((row) => row.startsWith('Web3 Score provider') || row.startsWith('Search engine')))
      const reason = (await readChoiceDetails(page)).find((row) => row.message.startsWith('Ethereum network'))
      check(`the code it newly reads says the integration's own reason as the last line under its row (${JSON.stringify(reason?.lines)})`, reason?.lines.at(-1) === 'Site score says: "To read the contracts a site is built on."')
      check(`and has the two buttons (${JSON.stringify(asked.buttons)})`, JSON.stringify(asked.buttons) === JSON.stringify(['Keep the old version', 'Update']))
      await answerQuestion(app, 'Keep the old version')
      check('keeping the old version is an outcome of kept', (await last(app, 'updated', 1)).outcome === 'kept')
      check('and every record, its code grants and the files they run from are as they were', JSON.stringify(siteGrants(userData).map((record) => record.declarationHash)) === JSON.stringify(hashes) && siteGrants(userData).every((record) => record.bundleHash === bundleBefore) && codesOf(userData, 'score').length === 0)
      check('nothing of the site is pinned as its own app', !existsSync(join(userData, 'apps', originHash(ORIGIN))))
      await call(app, 'update', ORIGIN)
      check('the same version is not asked about again', (await last(app, 'updated', 2)).outcome === 'kept' && await questionGone(app))
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // The name moves again: asked again, and Update moves every integration of the site to the new files.
      app = await launchPhase(rig, { names: { [SITE]: 'v3', [PROVIDER]: 'provider' }, owners: { [SITE]: ALICE }, reuse: userData })
      await stubNativeDialogs(app)
      userData = profileOf(app)
      await call(app, 'update', ORIGIN)
      check('a further move of the name asks again', (await readQuestion(await waitQuestion(app, 120_000))).title.startsWith('Update 2 integrations from '))
      await answerQuestion(app, 'Update')
      const moved = await last(app, 'updated', 1)
      check(`Update moves the site (${JSON.stringify(moved)})`, moved.outcome === 'updated' && moved.ids?.length === 3 && moved.bundleHash !== undefined && moved.bundleHash !== bundleBefore)
      const after = siteGrants(userData)
      check(`every record names the new files together (${JSON.stringify(after.map((record) => record.bundleHash))})`, after.length === 3 && after.every((record) => record.bundleHash === moved.bundleHash))
      check('the integrations that asked for more hold the new declaration, and the one that did not holds its old one', recordOf(userData, 'search')?.declarationHash !== hashes[1] && recordOf(userData, 'score')?.declarationHash !== hashes[0] && recordOf(userData, 'trade')?.declarationHash === hashes[2])
      check(`Background execution is recorded on (${JSON.stringify(recordOf(userData, 'search')?.grants)})`, recordOf(userData, 'search')?.grants.some((grant) => grant.id === 'background' && grant.on) === true)
      check(`the code newly asked for is granted to the integration that asked, not to its site (${JSON.stringify(codesOf(userData, 'score'))})`, codesOf(userData, 'score').join() === 'ETH_NET_0_1_READONLY.read' && heldBy(userData, ORIGIN).length === 0)
      check('the publisher recorded is still the one the person accepted', after.every((record) => record.publisher?.kind === 'owner' && record.publisher.owner === ALICE))
      check('the files are pinned in the integrations\' store, and the site has no pin of its own', existsSync(join(bundleDirectory(userData), 'pin.json')) && !existsSync(join(userData, 'apps', originHash(ORIGIN))))
      await call(app, 'update', ORIGIN)
      check('nothing more is asked once the version is accepted', (await last(app, 'updated', 2)).outcome === 'none' && await questionGone(app))
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // A version that declares less than what was accepted moves with no question.
      app = await launchPhase(rig, { names: { [SITE]: 'v4', [PROVIDER]: 'provider' }, owners: { [SITE]: ALICE }, reuse: userData })
      await stubNativeDialogs(app)
      userData = profileOf(app)
      const accepted3 = siteGrants(userData).map((record) => record.declarationHash)
      await call(app, 'update', ORIGIN)
      const narrowed = await last(app, 'updated', 1)
      check(`a narrower version moves and is not asked about (${JSON.stringify(narrowed)})`, narrowed.outcome === 'updated' && await questionGone(app) && JSON.stringify(siteGrants(userData).map((record) => record.declarationHash)) !== JSON.stringify(accepted3))
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // The name changes hands: every integration of the site stops, and Review records a read taken then.
      app = await launchPhase(rig, { names: { [SITE]: 'v4', [PROVIDER]: 'provider' }, owners: { [SITE]: BOB }, reuse: userData })
      await stubNativeDialogs(app)
      userData = profileOf(app)
      await call(app, 'update', ORIGIN)
      check('a new owner stops the site\'s integrations and asks nothing', (await last(app, 'updated', 1)).outcome === 'stopped' && await questionGone(app))
      const stopped = siteGrants(userData)
      check(`each record says why, and keeps the publisher the person accepted (${JSON.stringify(stopped.map((record) => record.stopped?.reason))})`, stopped.length === 3 && stopped.every((record) => record.stopped?.reason === 'new-publisher' && record.publisher?.kind === 'owner' && record.publisher.owner === ALICE))
      await call(app, 'review', `${ORIGIN}#search`)
      const review = await waitQuestion(app, 60_000)
      await review.waitForSelector('.q:not(.arming)')
      const reviewed = await readQuestion(review)
      check(`Review shows the old publisher and the new one (${JSON.stringify(reviewed.facts)})`, reviewed.title === 'Accept the new publisher of Site search?' && reviewed.facts.some((fact) => fact.startsWith('Was: the account 0xa1a1')) && reviewed.facts.some((fact) => fact.startsWith('Now: the account 0xb2b2')))
      await answerQuestion(app, 'Accept')
      check('accepting is an outcome of accepted', (await last(app, 'reviewed', 1)).outcome === 'accepted')
      check('the integration holds the new publisher and runs again, and the others still wait', recordOf(userData, 'search')?.stopped === undefined && (recordOf(userData, 'search')?.publisher as { owner?: string } | undefined)?.owner === BOB && recordOf(userData, 'score')?.stopped?.reason === 'new-publisher' && recordOf(userData, 'trade')?.stopped?.reason === 'new-publisher')
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)

const APP: Version = { asApp: true, withoutScore: true }
const bundleOf = (userData: string): string | undefined => (JSON.parse(readFileSync(join(bundleDirectory(userData), 'pin.json'), 'utf8')) as { bundleHash?: string }).bundleHash
const namedByRecords = (userData: string): string[] => siteGrants(userData).map((record) => record.bundleHash ?? '')

it('[app:integration-update-site-app-apart] a site opened as an app and the integrations it offered are updated by separate questions: taking the app\'s update leaves the integrations\' files where they were and their question open, and declining the app\'s update leaves the integrations free to move', async () => {
  await runPhase('integration-update-sitepin', async (check) => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({ v1: await siteFiles('1.0.0', APP), v2: await siteFiles('2.0.0', { ...WIDER, ...APP }), v3: await siteFiles('3.0.0', { ...WIDER, ...APP }) }, { v1: 3, v2: 3, v3: 3 }, { v2: [SITE], v3: [SITE] })
      const rootOf = (site: string): string | undefined => rig?.gateway.roots[site]

      // Version 1 is opened as an app and its integrations are added: two stores, each pinned at the files the person saw.
      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: ALICE } })
      await stubNativeDialogs(app)
      let userData = profileOf(app)
      await clickAddressBarRetrying(findChrome(app), `${ORIGIN}/`)
      await answerAccepting(app)
      check('the site opens', (await waitForTab(findChrome(app), { address: SHOWN, title: 'Update site 1.0.0' })).ok)
      check('as an app, pinned at version 1.0.0', await eventually(async () => await runsAsApp(app!, `${ORIGIN}/`) && pinOf(app!, ORIGIN)?.version === '1.0.0', 30_000))
      await call(app, 'install', `${ORIGIN}/`)
      await answerQuestion(app, 'Add to browser')
      const added = await last(app, 'outcomes', 1)
      check(`its two integrations are added (${JSON.stringify(added)})`, added.outcome === 'installed' && added.ids?.length === 2 && added.bundleHash !== undefined)
      const files1 = added.bundleHash
      const hashes = siteGrants(userData).map((record) => record.declarationHash)
      check('each record names the files of version 1.0.0, and the integrations\' store holds them', namedByRecords(userData).every((hash) => hash === files1) && bundleOf(userData) === files1)
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // The name moves to version 2: the app's own update is taken, the integrations' question is answered Keep the old version.
      app = await launchPhase(rig, { names: { [SITE]: 'v2' }, owners: { [SITE]: ALICE }, reuse: userData })
      await stubNativeDialogs(app)
      userData = profileOf(app)
      await clickAddressBarRetrying(findChrome(app), `${ORIGIN}/`)
      const offer = await readQuestion(await waitQuestion(app, 40_000))
      check(`the site's own update is offered (${offer.message})`, offer.message.endsWith('has updated the Web3site to a new version. Do you want to switch to the new version?'))
      await answerQuestion(app, 'Yes')
      check('the app is pinned at version 2.0.0, the content the name has now', await eventually(() => pinOf(app!, ORIGIN)?.version === '2.0.0' && pinOf(app!, ORIGIN)?.content?.cid === rootOf('v2'), 30_000))
      check('and its tab shows it', (await waitForTab(findChrome(app), { address: SHOWN, title: 'Update site 2.0.0' })).ok)
      check('taking the app\'s update asked nothing about the integrations', await questionGone(app) && (await hookState(app)).updated.length === 0)
      await call(app, 'update', ORIGIN)
      const asked = await readQuestion(await waitQuestion(app, 120_000))
      check(`the integrations are asked about all the same (${asked.title})`, asked.title === 'Update Site search?' && JSON.stringify(asked).includes('Runs while the browser runs'))
      await answerQuestion(app, 'Keep the old version')
      check('keeping the old version is an outcome of kept', (await last(app, 'updated', 1)).outcome === 'kept')
      check(`the app's pin names 2.0.0 while every record still names the files of 1.0.0 (${JSON.stringify(namedByRecords(userData))})`, pinOf(app, ORIGIN)?.version === '2.0.0' && namedByRecords(userData).length === 2 && namedByRecords(userData).every((hash) => hash === files1))
      check('the integrations\' store and their declarations are as they were', bundleOf(userData) === files1 && JSON.stringify(siteGrants(userData).map((record) => record.declarationHash)) === JSON.stringify(hashes))
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // The name moves to version 3: the app's update is declined, and the integrations' question, which is a different one, is still asked and can be taken.
      app = await launchPhase(rig, { names: { [SITE]: 'v3' }, owners: { [SITE]: ALICE }, reuse: userData })
      await stubNativeDialogs(app)
      userData = profileOf(app)
      await clickAddressBarRetrying(findChrome(app), `${ORIGIN}/`)
      const again = await readQuestion(await waitQuestion(app, 40_000))
      check(`the site's own update is offered again (${again.message})`, again.message.endsWith('has updated the Web3site to a new version. Do you want to switch to the new version?'))
      await answerQuestion(app, 'Not now')
      check('the app stays pinned at version 2.0.0', pinOf(app, ORIGIN)?.version === '2.0.0' && pinOf(app, ORIGIN)?.content?.cid === rootOf('v2'))
      await call(app, 'update', ORIGIN)
      const stillAsked = await readQuestion(await waitQuestion(app, 120_000))
      check(`the integrations' question is still asked after the app's was declined (${stillAsked.title})`, stillAsked.title === 'Update Site search?')
      await answerQuestion(app, 'Update')
      const moved = await last(app, 'updated', 1)
      check(`Update moves every integration (${JSON.stringify(moved)})`, moved.outcome === 'updated' && moved.ids?.length === 2 && moved.bundleHash !== undefined && moved.bundleHash !== files1)
      check('every record and the integrations\' store name the new files, and the app stays pinned at version 2.0.0', namedByRecords(userData).every((hash) => hash === moved.bundleHash) && bundleOf(userData) === moved.bundleHash && pinOf(app, ORIGIN)?.version === '2.0.0' && pinOf(app, ORIGIN)?.content?.cid === rootOf('v2'))
      check('the earlier files are not kept once no record names them', !existsSync(join(bundleDirectory(userData), 'kept')))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, SITEPIN_TIMEOUT_MS)

/** The site of the Account fixture, which keeps its keys in its own page; `build` heads the page's script, so two builds declare the Account the same way and run other code. */
async function accountSiteFiles (build: string): Promise<Record<string, string>> {
  const files = testAccountSiteFiles({ appId: 'update.keys.example' })
  return await withDeclaredTree({ ...files, 'account.js': `// ${build}\n${files['account.js']}` })
}

it('[app:integration-update-keys-ask] an Account whose declaration is the one accepted and whose page changed is asked about in one row, Keep the old version leaves it whole, and Update moves its files', async () => {
  await runPhase('integration-update-keys', async (check) => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({ v1: await accountSiteFiles('build 1'), v2: await accountSiteFiles('build 2'), v3: await accountSiteFiles('build 3') }, {})

      // Added at build 1; the same files are not asked about.
      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: { [SITE]: ALICE } })
      await stubNativeDialogs(app)
      let userData = profileOf(app)
      await call(app, 'install', `${ORIGIN}/`)
      await answerQuestion(app, 'Add to browser')
      const added = await last(app, 'outcomes', 1)
      check(`the Account is added (${JSON.stringify(added)})`, added.outcome === 'installed' && added.ids?.length === 1 && added.bundleHash !== undefined)
      const before = added.bundleHash
      const declaration = recordOf(userData, 'keys')?.declarationHash
      check('its record holds the files it runs from', recordOf(userData, 'keys')?.bundleHash === before && declaration !== undefined)
      await call(app, 'update', ORIGIN)
      check('the same files are not asked about', (await last(app, 'updated', 1)).outcome === 'none' && await questionGone(app))
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // Build 2 declares the Account as it was accepted and runs other code: one question, the one row, and Keep the old version changes nothing.
      app = await launchPhase(rig, { names: { [SITE]: 'v2' }, owners: { [SITE]: ALICE }, reuse: userData })
      await stubNativeDialogs(app)
      userData = profileOf(app)
      await call(app, 'update', ORIGIN)
      const page = await waitQuestion(app, 120_000)
      await page.waitForSelector('.q:not(.arming)')
      const asked = await readQuestion(page)
      check(`the question names the Account (${asked.title})`, asked.title === 'Update Fixture Keys?')
      check(`it asks in one row that the code which holds the keys is replaced (${JSON.stringify(asked.choices)})`, asked.choices.length === 1 && asked.choices[0]?.includes('Replaces the code that holds your keys') === true)
      check(`and has the two buttons (${JSON.stringify(asked.buttons)})`, JSON.stringify(asked.buttons) === JSON.stringify(['Keep the old version', 'Update']))
      await answerQuestion(app, 'Keep the old version')
      check('keeping the old version is an outcome of kept', (await last(app, 'updated', 1)).outcome === 'kept')
      check('and the record, its declaration and the files the Account runs from are as they were', recordOf(userData, 'keys')?.bundleHash === before && recordOf(userData, 'keys')?.declarationHash === declaration && bundleOf(userData) === before)
      await call(app, 'update', ORIGIN)
      check('the same build is not asked about again', (await last(app, 'updated', 2)).outcome === 'kept' && await questionGone(app))
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // The name moves to build 3: asked again, and Update moves the Account to the new files with its declaration as it was.
      app = await launchPhase(rig, { names: { [SITE]: 'v3' }, owners: { [SITE]: ALICE }, reuse: userData })
      await stubNativeDialogs(app)
      userData = profileOf(app)
      await call(app, 'update', ORIGIN)
      check('a further move of the name asks again', (await readQuestion(await waitQuestion(app, 120_000))).title === 'Update Fixture Keys?')
      await answerQuestion(app, 'Update')
      const moved = await last(app, 'updated', 1)
      check(`Update moves the Account (${JSON.stringify(moved)})`, moved.outcome === 'updated' && moved.bundleHash !== undefined && moved.bundleHash !== before)
      check('its record and the integrations\' store name the new files, and its declaration is the one accepted', recordOf(userData, 'keys')?.bundleHash === moved.bundleHash && bundleOf(userData) === moved.bundleHash && recordOf(userData, 'keys')?.declarationHash === declaration)
      await call(app, 'update', ORIGIN)
      check('nothing more is asked once the build is accepted', (await last(app, 'updated', 2)).outcome === 'none' && await questionGone(app))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)
