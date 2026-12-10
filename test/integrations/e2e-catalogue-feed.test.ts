// A catalogue added from a site, in the real shell: its feed is read by content identifier ahead of any need and kept in the
// profile, and a page that is allowed a code nothing provides is offered the entries that provide it, best score first, from
// that file alone. The catalogue is named by the row the person added, never by the feed's own name; an entry the browser
// cannot add from a name, and an entry that does not provide the code, are not offered; Continue opens the install question of
// the entry's site; and a Health card's 'Find one' lists the same entries, for a code a row of the list needs and nothing answers
// (a fixture name resolver, listed as a packet beside the build's own, that declares it uses a read-only code). The offering site,
// the entries' sites and the feed are served by the fixture gateway, and the scores by the rig's provider. The entries' addresses
// are `.eth` names because the build's own name resolver serves `.eth`; an entry at a name under a top-level domain no resolver
// serves is read and kept in the feed's file, and is neither rated nor offered.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-catalogue-feed.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { launchPhase, profileOf, startRig, ownedByPublisher } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { scoreSiteFiles } from '../apps/integrations/score-site/site.mjs'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { listFixtureSite, writeListing } from './preinstalled-support.js'
import { feedCid, feedText } from './catalogue-support.js'
import type { FixtureEntry } from './catalogue-support.js'
import { askUseTracked, leaveBitcoinUnprovided, registerBareSite, startAppServer, waitMissingProviderSheet } from './use-support.js'
import type { AppServer } from './use-support.js'

const OFFERING = 'catsite.eth'
const BEST = 'nodesite.eth'
const OTHER = 'othernode.eth'
/** A name under a top-level domain no name resolver of the build serves: kept in the feed, never offered, never rated. */
const UNSERVED = 'nobody.unserved'
const CODE = 'BTC_NET_0_1'
const READ_CODE = 'ETH_NET_0_1_READONLY'
const INSTALL_TIMEOUT_MS = 90_000
/** The fixture packet whose card asks for a node nobody provides: a name resolver listed beside the build's own that declares it uses `READ_CODE`. */
const NEEDY_SITE = 'needy-names.eth'
const NEEDY_FOLDER = 'needy-names'
const NEEDY_ROW = `https://${NEEDY_SITE}#fixturens`
const NEEDY_PUBLISHER = { kind: 'owner' as const, owner: `0x${'a1'.repeat(20)}` }

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** What the feed lists. The feed's own name is not the row's, the sponsored field is not part of the format, and the order is not the order of the sheet. */
const entriesWith = (contentAddress: string): readonly FixtureEntry[] => [
  { address: OTHER, name: 'Second node', provides: { codes: [CODE] } },
  { address: BEST, name: 'Bitcoin node', summary: 'Reads the Bitcoin network.', provides: { codes: [CODE, READ_CODE] }, sponsored: true, rank: 1 },
  { address: 'ethonly.eth', name: 'Ethereum only', provides: { codes: [READ_CODE] } },
  { address: UNSERVED, name: 'Nobody serves this', provides: { codes: [CODE, READ_CODE] } },
  { address: `ipfs://${contentAddress}`, name: 'By content address', provides: { codes: [CODE] } }
]

async function installFrom (app: ElectronApplication, url: string): Promise<void> {
  await app.evaluate((_, address) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(address as string)
  }, url)
}

const installOutcomes = async (app: ElectronApplication): Promise<string[]> => await app.evaluate(() =>
  [...((globalThis as unknown as { __orivonDevIntegrationInstall?: { outcomes: Array<{ outcome: string }> } }).__orivonDevIntegrationInstall?.outcomes ?? [])].map((entry) => entry.outcome))

const optionDetails = async (panel: Page): Promise<string[]> => await panel.locator('.q .q-option-detail').allTextContents()

/** The sheet, or, when it does not come, what the panel shows instead. */
async function sheetOrWhatIsShown (app: ElectronApplication): Promise<Page> {
  try {
    return await waitMissingProviderSheet(app)
  } catch (error) {
    const shown = await waitQuestion(app, 2_000).then(async (panel) => JSON.stringify(await readQuestion(panel)), () => 'nothing')
    throw new Error(`no missing-provider sheet; the panel shows ${shown}`, { cause: error })
  }
}

/** The sheet a Health card's 'Find one' opens for the code: it names no site, so its title is not the one that follows an Allow. */
async function waitFindOneSheet (app: ElectronApplication, code: string = CODE): Promise<Page> {
  let panel: Page | undefined
  const found = await waitFor(async () => {
    try {
      panel = await waitQuestion(app, 3_000)
      const title = (await readQuestion(panel)).title
      return title.startsWith('Your browser has no provider for ') && title.endsWith(`(${code}) yet.`)
    } catch {
      return false
    }
  }, INSTALL_TIMEOUT_MS)
  expect(found, 'the sheet of Find one is on screen').toBe(true)
  await (panel as Page | undefined)?.waitForSelector('.q:not(.arming)')
  return panel as unknown as Page
}

const gatewayAsked = (rig: Rig, cid: string): number => rig.gateway.requests.filter((path: string) => path.includes(cid)).length

it('a catalogue added from a site is read ahead of any need, and a code nothing provides is offered its entries from the file alone', async () => {
  const entries = entriesWith(await feedCid('a site that is not a catalogue'))
  const feed = feedText('Feed that calls itself something else', entries)
  const cid = await feedCid(feed)
  const sites = {
    [OFFERING]: await withDeclaredTree(scoreSiteFiles({ appId: 'catsite.score.example', scoreAddress: OFFERING, feedUrl: `ipfs://${cid}`, declare: ['catalogue'] })),
    [BEST]: await withDeclaredTree(scoreSiteFiles({ appId: 'nodesite.score.example', scoreAddress: BEST, feedUrl: `ipfs://${cid}`, declare: ['search'] })),
    [OTHER]: { 'index.html': '<!doctype html><title>Second node</title>' },
    feed
  }
  const needy = await withDeclaredTree(fixturensResolverFiles({ appId: `orivon.${NEEDY_FOLDER}`, uses: [{ code: READ_CODE, why: 'To read the chain for the names it answers.' }] })) as Record<string, string>
  const listing = writeListing([], [await listFixtureSite(NEEDY_SITE, ['fixturens'], needy, NEEDY_PUBLISHER, NEEDY_FOLDER)], undefined, true)
  let rig: Rig | undefined
  let app: ElectronApplication | undefined
  const servers: AppServer[] = []
  try {
    rig = await startRig(sites, { [BEST]: 4, [OTHER]: 2 }, { [BEST]: [BEST], [OTHER]: [OTHER] })
    expect(rig.gateway.roots['feed'], 'the feed is served at the identifier the site names').toBe(cid)
    app = await launchPhase(rig, { names: { [OFFERING]: OFFERING, [BEST]: BEST, [OTHER]: OTHER }, owners: ownedByPublisher(OFFERING, BEST, OTHER), env: listing.env })
    await stubNativeDialogs(app)
    await leaveBitcoinUnprovided(app)
    const chrome = findChrome(app)
    const feedFile = join(profileOf(app), 'integrations', 'feeds', `${cid}.json`)

    // Nothing is read before a catalogue is added: the built-in Featured one has no file.
    expect(existsSync(feedFile)).toBe(false)
    expect(gatewayAsked(rig, cid)).toBe(0)

    // Added from the site that offers it: one question, then the feed is fetched and kept.
    await installFrom(app, `https://${OFFERING}/`)
    await waitQuestion(app, INSTALL_TIMEOUT_MS)
    await answerQuestion(app, 'Add to browser')
    expect(await waitFor(async () => (await installOutcomes(app!)).includes('installed'), INSTALL_TIMEOUT_MS), 'the catalogue is added').toBe(true)
    await app.evaluate(async () => { await (globalThis as unknown as { __orivonDevCatalogue: { refresh: () => Promise<void> } }).__orivonDevCatalogue.refresh() })
    expect(await waitFor(() => existsSync(feedFile), 30_000), 'the feed is kept in the profile').toBe(true)
    expect(JSON.parse(readFileSync(feedFile, 'utf8')).name).toBe('Feed that calls itself something else')
    expect(JSON.parse(readFileSync(feedFile, 'utf8')).entries).toHaveLength(entries.length)
    const readOnce = gatewayAsked(rig, cid)
    expect(readOnce, 'fetched by its identifier, through the gateway').toBeGreaterThan(0)

    // The catalogue matches on this computer, rated by the provider: the best first, and the entry at a content address is matched too.
    const offered = await app.evaluate(async (_, code) => await (globalThis as unknown as { __orivonDevCatalogue: { candidates: (code: string) => Promise<Array<{ name: string, level: number | null | undefined }>> } }).__orivonDevCatalogue.candidates(code as string), CODE)
    expect(offered.map((candidate) => `${candidate.name} ${String(candidate.level)}`)).toEqual(['Bitcoin node 4', 'Second node 2', 'By content address null'])

    // A page allowed a code nothing provides: the sheet lists the matching, addable entries, best score first.
    const site = await startAppServer()
    servers.push(site)
    await registerBareSite(app, site.origin, 'catalogue-asker')
    const view = await visit(app, chrome, `${site.origin}/`)
    const asked = askUseTracked(site, view, [CODE])
    await waitQuestion(app)
    await answerQuestion(app, 'Allow on this site')
    expect(await asked.outcome).toEqual({ handles: [null] })
    const panel = await sheetOrWhatIsShown(app)
    const said = await readQuestion(panel)
    expect(said.options).toEqual(['Add Bitcoin node to the browser', 'Add Second node to the browser', 'Look for one in Explore', 'Not now'])
    expect(await optionDetails(panel)).toEqual(['from Site catalogue · Score L4', 'from Site catalogue · Score L2', `Opens Explore in a new tab, searching for ${CODE}.`])
    expect(await panel.locator('.q-option[data-option^="catalogue-"] .q-badge').evaluateAll((badges) => badges.map((badge) => badge.getAttribute('aria-label')))).toEqual(['Web3 Score level 4', 'Web3 Score level 2'])
    expect(said.picked).toBe('Not now')
    expect(gatewayAsked(rig, cid), 'the need was matched on this computer: the feed was not asked for again').toBe(readOnce)

    // Continue on an entry opens the install question of the site at that name, which says what it would be given.
    await panel.locator('.q-option[data-option="catalogue-0"]').click()
    await answerQuestion(app, 'Continue')
    const install = await waitFor(async () => {
      try {
        return (await readQuestion(await waitQuestion(app!, 3_000))).title.startsWith('Add Site search to your browser?')
      } catch {
        return false
      }
    }, INSTALL_TIMEOUT_MS)
    expect(install, 'the install question of the first entry is on screen').toBe(true)
    await answerQuestion(app, 'Cancel')
    expect(await waitFor(async () => await questionGone(app!))).toBe(true)

    // A Health card's 'Find one' for the code lists the same entries.
    const found = app.evaluate(async (_, code) => { await (globalThis as unknown as { __orivonDevCatalogue: { findOne: (code: string) => Promise<void> } }).__orivonDevCatalogue.findOne(code as string) }, CODE)
    const again = await waitFindOneSheet(app)
    expect((await readQuestion(again)).options.slice(0, 2)).toEqual(['Add Bitcoin node to the browser', 'Add Second node to the browser'])
    await answerQuestion(app, 'Cancel')
    expect(await waitFor(async () => await questionGone(app!))).toBe(true)
    await found

    // The card of the fixture resolver is unmet in this build: it needs a read-only node nobody provides, and the code it names finds the entries that provide it.
    const cardCode = await app.evaluate((_, id) => (globalThis as unknown as { __orivonDevCatalogue: { cardCode: (id: string) => string | undefined } }).__orivonDevCatalogue.cardCode(id as string), NEEDY_ROW)
    expect(cardCode).toBe(READ_CODE)
    const foundRead = app.evaluate(async (_, code) => { await (globalThis as unknown as { __orivonDevCatalogue: { findOne: (code: string) => Promise<void> } }).__orivonDevCatalogue.findOne(code as string) }, cardCode as string)
    const readSheet = await waitFindOneSheet(app, READ_CODE)
    const readOptions = (await readQuestion(readSheet)).options
    expect(readOptions.slice(0, 2)).toEqual(['Add Bitcoin node to the browser', 'Add Ethereum only to the browser'])
    expect(readOptions, 'the entry at a name nobody serves provides this code too and is not offered').not.toContain('Add Nobody serves this to the browser')
    await answerQuestion(app, 'Cancel')
    expect(await waitFor(async () => await questionGone(app!))).toBe(true)
    await foundRead
    expect(await noNativeDialogs(app)).toEqual([])
  } finally {
    await Promise.all(servers.map(async (server) => { await server.close() }))
    if (app !== undefined) await closeElectron(app)
    await rig?.close()
    listing.dispose()
  }
}, QA_TEST_TIMEOUT_MS * 4)
