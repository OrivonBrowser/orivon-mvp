// Adding what a site offers, from a real site at a `.eth` name in the real shell: one question names the integrations and what
// each would be granted, nothing is added until Add to browser is pressed, what is added is granted to the integration under its
// own principal and never to its site, removing it clears what it held and, with the site's last integration, the files held
// for it, and a site that changes a declaration changes nothing in the browser. The offering site, the provider two of its
// integrations point at and the standard it defines are the fixture of test/apps/integrations/score-site/. The install is the
// real one, driven through the test hook, and the question is answered in the panel.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integration-install.test.ts
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { codeGrantStorageFor } from '../../src/broker/grants/node-code-grant-storage.js'
import { originHash } from '../../src/broker/grants/origin-hash.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { blockedWords } from '../../src/main/integrations/blocked-lists.js'
import { readStoredGrants } from '../../src/main/integrations/grant-store.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { installedIds } from '../support/preinstalled-packets.js'
import { moduleJson } from '../../src/standards/tests/module-fixture.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, readChoiceDetails, readQuestion, readSwitches, stubNativeDialogs, switchRow, waitQuestion } from '../support/question-support.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { providerFiles, scoreSiteFiles } from '../apps/integrations/score-site/site.mjs'
import { feedCid, feedText } from './catalogue-support.js'

const SITE = 'scoresite.eth'
const PROVIDER = 'scoreprov.eth'
const ORIGIN = `https://${SITE}`
/** The grant records of the site under test: a fresh profile already holds the records of the rows the browser ships. */
const siteGrants = (userData: string, origin = ORIGIN) => readStoredGrants(userData).filter((record) => record.origin === origin)
const TRADE = `TRADE_0_1@${SITE}`
const IDS = ['score', 'catalogue', 'search', 'trade']
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 3 + 300_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex')

interface Hook {
  readonly outcomes: Array<{ outcome: string, ids?: readonly string[], bundleHash?: string, refusals?: ReadonlyArray<{ code: string, words: string }> }>
  readonly removals: Array<{ ok: boolean, reason?: string, bundleReleased?: boolean }>
}

async function hookState (app: ElectronApplication): Promise<Hook> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return { outcomes: [...hook.outcomes], removals: [...hook.removals] } as Hook
  })
}

async function startInstall (app: ElectronApplication, ids?: string[], origin = ORIGIN): Promise<void> {
  await app.evaluate((_, [url, only]) => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string, ids?: string[]) => void } }).__orivonDevIntegrationInstall
    hook.install(url as string, only as string[] | undefined)
  }, [`${origin}/`, ids] as const)
}

async function startRemoval (app: ElectronApplication, id: string): Promise<void> {
  await app.evaluate((_, removed) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { remove: (id: string) => void } }).__orivonDevIntegrationInstall.remove(removed as string)
  }, `${ORIGIN}#${id}`)
}

/** The question an install opened; when none opens, the way the install ended says why. */
async function openQuestion (app: ElectronApplication): Promise<Page> {
  try {
    return await waitQuestion(app, 90_000)
  } catch (error) {
    throw new Error(`no question opened; the install ended as ${JSON.stringify((await hookState(app)).outcomes)}`, { cause: error })
  }
}

/** Waits until the hook has `count` outcomes of installs, and returns the last. */
async function outcome (app: ElectronApplication, count: number): Promise<Hook['outcomes'][number]> {
  expect(await waitFor(async () => (await hookState(app)).outcomes.length === count, 90_000)).toBe(true)
  return (await hookState(app)).outcomes[count - 1]!
}

async function removal (app: ElectronApplication, count: number): Promise<Hook['removals'][number]> {
  expect(await waitFor(async () => (await hookState(app)).removals.length === count, 30_000)).toBe(true)
  return (await hookState(app)).removals[count - 1]!
}

const bundleDirectory = (userData: string, origin = ORIGIN): string => join(userData, 'integrations', 'bundles', originHash(origin))
const heldBy = (userData: string, principal: string): ReadonlyArray<{ code: string, group: string, askedAtInstall?: boolean }> => codeGrantStorageFor(userData, false).read(principal) ?? []
const codesOf = (userData: string, id: string): string[] => heldBy(userData, principalOf(id)).map((row) => `${row.code}.${row.group}`)

/** The site that offers the four integrations, as a version and a score name give its files, and the feed one of them lists. */
/** `withStandard` false leaves out the standard, whose code only the site named in it may define: a site at an address of its own content then offers three integrations. */
async function offeredSite (withStandard = true): Promise<{ site: (version: string, scoreName?: string) => Promise<Record<string, string>>, feed: string }> {
  const module = moduleJson()
  module.code = TRADE
  const body = JSON.stringify(module)
  const standard = { code: TRADE, file: 'trade.json', body, hash: sha256(body) }
  const feed = feedText('Fixture feed', [{ address: 'fixture.eth', name: 'Fixture entry' }])
  const feedUrl = `ipfs://${await feedCid(feed)}`
  const site = (version: string, scoreName?: string): Promise<Record<string, string>> =>
    withDeclaredTree(scoreSiteFiles({ version, scoreAddress: PROVIDER, feedUrl, ...(withStandard ? { standard } : {}), ...(scoreName === undefined ? {} : { scoreName }) }))
  return { site, feed }
}

it('[app:integration-install-asks-once] [app:integration-remove-clears-grants] [app:integration-update-ignored-until-accepted] one question adds what a site offers under the integrations\' own principals, removing clears it, and a changed declaration changes nothing', async () => {
  await runPhase('integration-install', async (check) => {
    const { site, feed } = await offeredSite()
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({ v1: await site('1.0.0'), v2: await site('2.0.0', 'Renamed score'), provider: providerFiles(), feed }, {})
      app = await launchPhase(rig, { names: { [SITE]: 'v1', [PROVIDER]: 'provider' }, owners: ownedByPublisher(SITE) })
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      // Cancel adds nothing and leaves no file.
      await startInstall(app)
      const first = await openQuestion(app)
      await first.waitForSelector('.q:not(.arming)')
      const asked = await readQuestion(first)
      check(`the question names how many integrations and where they come from (${asked.title})`, asked.title.startsWith('Add 4 integrations from ') && asked.title.includes(SITE))
      check(`it has a row for each grant and for the one code read (${JSON.stringify(asked.choices)})`, asked.choices.length === 6 && asked.choices.some((row) => row.startsWith('Web3 Score provider: ')) && asked.choices.some((row) => row.startsWith('Ethereum network (read)')))
      check(`the site's score is said (${JSON.stringify(asked.facts)})`, asked.facts.some((fact) => fact.startsWith('Web3 Score:')))
      const reason = (await readChoiceDetails(first)).find((row) => row.message.startsWith('Ethereum network (read)'))
      check(`the code it reads says the integration's own reason as the last line under its row (${JSON.stringify(reason?.lines)})`, reason?.lines.at(-1) === 'Site score says: "To read the contracts a site is built on."')
      const switches = await readSwitches(first)
      check(`only the row the site marked optional has a switch, and it starts on (${JSON.stringify(switches)})`, switches.length === 1 && switches[0]?.on === true)
      await answerQuestion(app, 'Cancel')
      check('Cancel is an outcome of cancelled', (await outcome(app, 1)).outcome === 'cancelled')
      check('nothing is added', installedIds(userData).length === 0 && siteGrants(userData).length === 0)
      check('no file of the site was kept', !existsSync(join(bundleDirectory(userData), 'pin.json')))

      // Add to browser with the optional row switched off.
      await startInstall(app)
      const second = await openQuestion(app)
      await second.waitForSelector('.q:not(.arming)')
      await switchRow(second, (await readSwitches(second))[0]!.capability, false)
      await answerQuestion(app, 'Add to browser')
      const added = await outcome(app, 2)
      check(`all four are added (${JSON.stringify(added)})`, added.outcome === 'installed' && added.ids?.length === 4)
      check('the person was asked once, and no second question is open', await waitFor(() => questionGone(app!), 5_000))
      check(`the rows are in the registry (${JSON.stringify(installedIds(userData))})`, JSON.stringify(installedIds(userData)) === JSON.stringify(IDS.map((id) => `${ORIGIN}#${id}`).sort()))
      const records = siteGrants(userData)
      check(`each has a record with the hash of its declaration and the bundle (${records.length})`, records.length === 4 && records.every((record) => /^[0-9a-f]{64}$/.test(record.declarationHash) && record.bundleHash === added.bundleHash))
      check('the switch left off is recorded off', records.find((record) => record.declarationId === 'search')?.grants.find((grant) => grant.id === 'background')?.on === false)
      check(`the code it uses is granted to the integration, not to its site (${JSON.stringify(codesOf(userData, 'score'))})`, JSON.stringify(codesOf(userData, 'score')) === JSON.stringify(['ETH_NET_0_1_READONLY.read']) && heldBy(userData, ORIGIN).length === 0)
      check('the grant is marked as asked at install', heldBy(userData, principalOf('score')).every((row) => row.askedAtInstall === true))
      check('the offering site\'s files are pinned in the integrations\' store', existsSync(join(bundleDirectory(userData), 'pin.json')))
      check('and not as the site\'s own app', !existsSync(join(userData, 'apps', originHash(ORIGIN))))

      // Adding it again is not asked: it is there.
      await startInstall(app)
      const again = await outcome(app, 3)
      check(`adding what is added already asks nothing (${JSON.stringify(again)})`, again.outcome === 'refused' && again.refusals?.[0]?.code === 'already-added' && await questionGone(app))

      // Removing one integration clears what it held and leaves the others and the files they run from.
      await startRemoval(app, 'score')
      check('removing the score provider succeeds', (await removal(app, 1)).ok === true)
      check('its row, its record and its code grants are gone', !installedIds(userData).includes(`${ORIGIN}#score`) && siteGrants(userData).every((record) => record.declarationId !== 'score') && codesOf(userData, 'score').length === 0)
      check('the others and the site\'s files stay', installedIds(userData).length === 3 && existsSync(join(bundleDirectory(userData), 'pin.json')))
      // Adding it back asks again and starts with nothing it held before.
      await startInstall(app, ['score'])
      const backAsk = await openQuestion(app)
      check('adding it back asks the question again', (await readQuestion(backAsk)).title.startsWith('Add Site score to your browser?'))
      check('and it holds no code grant while the question is open', codesOf(userData, 'score').length === 0)
      await answerQuestion(app, 'Cancel')
      await outcome(app, 4)

      // Removing the last integration of the site releases its files.
      for (const [index, id] of ['catalogue', 'search', 'trade'].entries()) {
        await startRemoval(app, id)
        await removal(app, index + 2)
      }
      check('nothing of the site is left', installedIds(userData).length === 0 && siteGrants(userData).length === 0 && !existsSync(bundleDirectory(userData)))

      // Add everything again, keeping the profile for the next phase.
      await startInstall(app)
      await answerQuestion(app, 'Add to browser')
      const kept = await outcome(app, 5)
      check('everything is added again', kept.outcome === 'installed' && kept.ids?.length === 4)
      const pinned = siteGrants(userData).map((record) => record.bundleHash)
      const declared = siteGrants(userData).map((record) => record.declarationHash)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      await closeElectron(app, { keepProfile: true })
      app = undefined

      // The site changes what it declares: the name now leads to another version and the browser keeps what the person accepted.
      app = await launchPhase(rig, { names: { [SITE]: 'v2', [PROVIDER]: 'provider' }, owners: ownedByPublisher(SITE), reuse: userData })
      await stubNativeDialogs(app)
      const restored = profileOf(app)
      await startInstall(app)
      const changed = await outcome(app, 1)
      check(`the changed declaration is not added, and the reason is said (${JSON.stringify(changed)})`, changed.outcome === 'refused' && changed.refusals?.[0]?.code === 'declared-differently' && /older version/.test(changed.refusals?.[0]?.words ?? ''))
      check('no question was asked', await questionGone(app))
      check('the records still hold the hashes the person accepted, and the bundle they accepted', JSON.stringify(siteGrants(restored).map((record) => record.declarationHash)) === JSON.stringify(declared) && JSON.stringify(siteGrants(restored).map((record) => record.bundleHash)) === JSON.stringify(pinned))
      check('the row keeps the name it was accepted under', readInstalledEntries(restored).find((entry) => entry.id === `${ORIGIN}#score`)?.name === 'Site score')
      check('the files held for it are those of the version accepted', readdirSync(bundleDirectory(restored)).includes('pin.json'))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)

/** The address of the unreadable-list phase's site: the one its content identifier gives. No package the build carries can read it while the list is unreadable, since the list refuses every packet, the IPFS package that reads the address and the ENS package too; the install is refused for the list before the site is read. */
const contentOrigin = (rig: Rig, key: string): string => `https://${rig.gateway.roots[key] ?? ''}.ipfs.orivon`

/** What a newer Orivon wrote: a list of a version this build does not read, holding one entry. */
const NEWER_INSTALLED = JSON.stringify({ version: 2, entries: [{ id: `${ORIGIN}#other`, origin: ORIGIN, future: true }] })

it('refuses an install while the list of installed integrations is one another version wrote: the words say which file and the way out, no question opens, and the file is the same with its copy beside it', async () => {
  await runPhase('integration-install-list-unreadable', async (check) => {
    const { site, feed } = await offeredSite(false)
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({ v1: await site('1.0.0'), provider: providerFiles(), feed }, {})
      const origin = contentOrigin(rig, 'v1')
      app = await launchPhase(rig, {
        names: { [SITE]: 'v1', [PROVIDER]: 'provider' },
        owners: ownedByPublisher(SITE),
        seed: (dir) => {
          mkdirSync(join(dir, 'integrations'), { recursive: true })
          writeFileSync(join(dir, 'integrations', 'installed.json'), NEWER_INSTALLED)
        }
      })
      await stubNativeDialogs(app)
      const userData = profileOf(app)
      const file = join(userData, 'integrations', 'installed.json')

      await startInstall(app, undefined, origin)
      const refused = await outcome(app, 1)
      const words = blockedWords(['installed.json'])
      check(`the install is refused before any question, as list-unreadable (${JSON.stringify(refused)})`, refused.outcome === 'refused' && refused.refusals?.length === 1 && refused.refusals[0]?.code === 'list-unreadable')
      check(`the words name the file and the way out (${refused.refusals?.[0]?.words})`, refused.refusals?.[0]?.words === words && words.includes('integrations/installed.json') && words.includes('Integrations, Health says how') && !words.includes('Try again'))
      check('no question was opened', await questionGone(app))
      check('the list is byte for byte what the newer version wrote', readFileSync(file, 'utf8') === NEWER_INSTALLED)
      check('a copy of it was set aside beside it', existsSync(`${file}.corrupt`) && readFileSync(`${file}.corrupt`, 'utf8') === NEWER_INSTALLED)
      check('nothing was added, no record of the site was written and no file of the site was kept', siteGrants(userData, origin).length === 0 && !existsSync(bundleDirectory(userData, origin)))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)

      // Moved away, which a new list does from Health, the next start has no list and the install is asked as usual.
      await closeElectron(app, { keepProfile: true })
      app = undefined
      rmSync(file)
      app = await launchPhase(rig, { names: { [SITE]: 'v1', [PROVIDER]: 'provider' }, owners: ownedByPublisher(SITE), reuse: userData })
      await stubNativeDialogs(app)
      await startInstall(app, undefined, origin)
      const asked = await openQuestion(app)
      check('after the file is moved away, the install asks its question again', (await readQuestion(asked)).title.startsWith('Add 3 integrations from '))
      await answerQuestion(app, 'Cancel')
      check('and Cancel adds nothing', (await outcome(app, 1)).outcome === 'cancelled' && installedIds(userData).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)
