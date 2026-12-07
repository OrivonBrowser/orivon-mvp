// A protocol integration that declares a row of "Load sites from" brings it to the person's order, and the row follows the integration, in the real shell.
// The site of test/apps/integrations/fixture-protocol/ is added with a row for the records of EthFS (`FIXTURE_ROW`), and a name resolver installed from a site holds names
// whose `ethfs` record names the file that protocol serves:
//   - the row lands right after the last row of its record type (the row the eth:// integration declares), and so never ahead of it, though it is of the part of the order
//     tried first and lands above a source of another type the person had moved down;
//   - the row is read by the integration that declared it, and a name loads from it, at the name's own address, under the row's own name;
//   - with the integration off the row stays where the person has it and nothing is read through it, not even for a name that opened before; with it on again a name loads;
//   - with the integration removed the row is gone, and a name no longer loads from it;
//   - added again, the row lands right after the row of its record type again, where the person moved that one.
// A row that is the first of its part to land right after the owner's own record cannot be shown here: the browser's own IPFS and Swarm rows are of the part tried first, so a profile
// always has one; that case is in src/integrations/tests/load-rows.test.ts.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-protocol-load-row.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { FIXTURE_ROW, FIXTURE_ROW_POINTER, FIXTURE_ROW_RECORD, fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { openIntegrations, pressRowMenu } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../support/launch-env.mjs'
import { dragBefore, ETHFS_ROW, FRESH_ROW_IDS, loadRowModes, savedLoadOrder, setLoadRowMode, WEB3_ROW } from '../support/load-order-support.js'
import { prepareWindow } from '../support/qa-visual.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { ABSENCE_SETTLE_MS, findChrome, tabViews, waitFor } from '../support/smoke-helpers.mjs'
import { openLoadedFrom } from '../support/site-info-support.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { outcomes, startInstall } from './install-seam-support.js'
import { NAME_A, ORIGIN_A, SITE_A } from './protocol-support.js'
import { readPage } from './protocol-serving-support.js'
import type { ShownPage } from './protocol-serving-support.js'
import { request } from './web3-protocol-support.js'
import { GATEWAYS_ROW_ID as IPFS_GATEWAYS, NODE_ROW_ID as IPFS_NODE } from '../../src/packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { SWARM_ROW } from '../support/load-order-support.js'

const RESOLVER_SITE = 'fixturens-resolver.eth'
const RESOLVER_ORIGIN = `https://${RESOLVER_SITE}`
const NAMESPACE = 'fixturens'
/** Names the resolver holds, each with the one `ethfs` record that names the file the fixture protocol serves: one name for each time a page is opened, so a tab that stayed open from before never stands for a load. */
const FIRST = `first.${NAMESPACE}`
const OFF = `off.${NAMESPACE}`
const ON_AGAIN = `again.${NAMESPACE}`
const REMOVED = `removed.${NAMESPACE}`
const ADDED_AGAIN = `added.${NAMESPACE}`
const NAMES = [FIRST, OFF, ON_AGAIN, REMOVED, ADDED_AGAIN]
/** The page the fixture serves for the file. */
const SERVED_TITLE = 'fixture row'
const SERVED_TEXT = 'Served through the row of the fixture protocol.'
const PROTOCOL_ID = `${ORIGIN_A}#fix`
const FIXTURE_ROW_ID = `${PROTOCOL_ID}@${FIXTURE_ROW_RECORD}`
/** What the row is called where a page says it loaded through it: the badge of its record type, then the source its declaration names. */
const ROW_NAME = `EthFS ${FIXTURE_ROW.source}`
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 10 + DEFAULT_ACTION_TIMEOUT_MS * 100 + APP_CLOSE_RACE_MS * 4 + 600_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const idsOf = async (page: Page): Promise<string[]> => await page.locator('.load-order .lo-row').evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset['id'] ?? ''))

/** Waits for the ladder to stand in `expected`, then asserts it, so a failure prints the order the page has. */
async function expectOrder (page: Page, expected: readonly string[]): Promise<void> {
  await waitFor(async () => (await idsOf(page)).join() === expected.join(), 20_000)
  expect(await idsOf(page)).toEqual(expected)
}

/** The tab at `prefix` whose page text says `wanted`, once one does. */
async function pageSaying (app: ElectronApplication, chrome: Page, prefix: string, wanted: string, timeoutMs = 60_000): Promise<ShownPage | undefined> {
  let found: ShownPage | undefined
  await waitFor(async () => {
    for (const view of tabViews(app, chrome) as Page[]) {
      if (!view.url().startsWith(prefix)) continue
      const page = await readPage(view).catch(() => undefined)
      if (page?.text.includes(wanted) === true) { found = page; return true }
    }
    return false
  }, timeoutMs)
  return found
}

/** What the tab at `prefix` shows once its load has ended and has stayed so; a tab that is open is loaded again first, so that it does not stand for what it showed before. */
async function settledPage (app: ElectronApplication, chrome: Page, prefix: string, reload = false): Promise<ShownPage | undefined> {
  if (!await waitFor(() => (tabViews(app, chrome) as Page[]).some((view) => view.url().startsWith(prefix)), 60_000)) return undefined
  const view = (tabViews(app, chrome) as Page[]).find((candidate) => candidate.url().startsWith(prefix)) as Page
  if (reload) await view.reload({ waitUntil: 'load' })
  await view.waitForLoadState('load')
  await chrome.waitForTimeout(ABSENCE_SETTLE_MS)
  return await readPage(view)
}

/** Adds the integration the site at `origin` offers, answering its question, and waits for the install to end. */
async function addFrom (app: ElectronApplication, origin: string): Promise<string | undefined> {
  const before = (await outcomes(app)).length
  await startInstall(app, origin)
  const asking = await waitQuestion(app, 90_000)
  await asking.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Add to browser')
  await waitFor(async () => (await outcomes(app)).length === before + 1, 90_000)
  return (await outcomes(app))[before]?.outcome
}

it('[app:protocol-brings-load-rows] [app:declared-row-follows-its-integration] a row a protocol declares joins the order next to the row of its record type, loads the names that record names, and goes when the integration is off or removed', async () => {
  await runPhase('protocol-load-row', async (check) => {
    const protocol = await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.a.example', protocolId: 'fix', protocolName: NAME_A, loadRows: [FIXTURE_ROW], rowIdentity: FIXTURE_ROW_RECORD }))
    const resolver = await withDeclaredTree(fixturensResolverFiles({
      names: Object.fromEntries(NAMES.map((name) => [name, { records: [{ type: FIXTURE_ROW_RECORD, value: `eth://${FIXTURE_ROW_POINTER}` }] }]))
    }))
    const rig: Rig = await startRig({ a: protocol, resolver }, {})
    const sites = { [SITE_A]: 'a', [RESOLVER_SITE]: 'resolver' }
    // The names have an owner, so an install proves who publishes its site and leaves its rows on at the next launch: a name with none has records no chain proved, and its install stops the rows.
    const owners = ownedByPublisher(SITE_A, RESOLVER_SITE)
    try {
      // ---- 1. a fresh profile; the person moves the Swarm row down, among the sources tried after the first; the integrations are added ----
      let app = await launchPhase(rig, { names: sites, owners, env: REAL_IPFS_NODE })
      await prepareWindow(app)
      await stubNativeDialogs(app)
      const profile = profileOf(app)
      let chrome = findChrome(app) as Page
      let page = await openIntegrations(app, chrome, '/loading')
      await page.waitForSelector('.load-order .lo-row')
      check(`a fresh profile lists the built-in rows and the rows the packages declare (${JSON.stringify(await idsOf(page))})`, (await idsOf(page)).join() === FRESH_ROW_IDS.join())
      await dragBefore(page, SWARM_ROW, 'https')
      await page.mouse.up()
      const swarmDown = ['owner', IPFS_NODE, ETHFS_ROW, IPFS_GATEWAYS, WEB3_ROW, SWARM_ROW, 'https', 'http']
      await expectOrder(page, swarmDown)
      check('the person has the Swarm row among the sources tried last, and it is kept', await waitFor(async () => await savedLoadOrder(app) === `owner:on ${IPFS_NODE}:on ${ETHFS_ROW}:on ${IPFS_GATEWAYS}:ask ${WEB3_ROW}:on ${SWARM_ROW}:on https:on http:off`, 15_000))
      check('the name resolver is added', await addFrom(app, RESOLVER_ORIGIN) === 'installed')
      check('and the protocol that declares the row', await addFrom(app, ORIGIN_A) === 'installed')

      // ---- 2. where the row landed ----
      page = await openIntegrations(app, chrome, '/loading')
      await page.waitForSelector('.load-order .lo-row')
      const landed = ['owner', IPFS_NODE, ETHFS_ROW, FIXTURE_ROW_ID, IPFS_GATEWAYS, WEB3_ROW, SWARM_ROW, 'https', 'http']
      await expectOrder(page, landed)
      check(`the row stands right after the row of its record type, not ahead of it, and above the Swarm row the person had moved down (${JSON.stringify(await idsOf(page))})`, (await idsOf(page)).join() === landed.join())
      check('it starts in the mode its declaration gives', (await loadRowModes(page)).includes(`${FIXTURE_ROW_ID}:${FIXTURE_ROW.mode}`))
      const row = page.locator(`.load-order .lo-row[data-id="${FIXTURE_ROW_ID}"]`)
      // The table says which site brought the row, then quotes the words the integration gave it, so that a row never reads as one of the browser's own.
      const noted = await row.locator('.lo-note-text').textContent()
      check(`it is worded as its declaration words it: the source beside its badge, and the note quoted after the site that brought it (${JSON.stringify(noted)})`, (await row.textContent())?.includes(FIXTURE_ROW.source) === true && noted === `Brought by ${SITE_A}, which says: "${FIXTURE_ROW.note}"`)
      const kept = readInstalledEntries(profile).find((entry) => entry.id === FIXTURE_ROW_ID)
      check(`the registry keeps it as a source of the integration that declared it (${JSON.stringify(kept)})`, kept?.type === 'data-gathering' && kept.key === FIXTURE_ROW_RECORD && kept.state === 'on')
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      // ---- 3. a name loads from the row ----
      app = await launchPhase(rig, { names: sites, owners, reuse: profile, env: REAL_IPFS_NODE })
      await prepareWindow(app)
      await stubNativeDialogs(app)
      const running = app
      chrome = findChrome(running) as Page
      const go = async (name: string): Promise<void> => { await clickAddressBarRetrying(chrome, `https://${name}/`) }
      page = await openIntegrations(running, chrome, '/loading')
      await page.waitForSelector('.load-order .lo-row')
      await expectOrder(page, landed)
      check('the row is where the person left it after a restart', (await idsOf(page)).join() === landed.join())
      // The row of the eth:// integration is the one the file would be read through first; the Ethereum nodes are not what this spec is about.
      await setLoadRowMode(page, ETHFS_ROW, 'off')
      check('the row the eth:// integration declares is off', await waitFor(async () => (await savedLoadOrder(running))?.includes(`${ETHFS_ROW}:off`) === true, 15_000))
      await go(FIRST)
      const served = await pageSaying(running, chrome, `https://${FIRST}/`, SERVED_TEXT)
      check(`the name loads the file at its own address, read by the integration that declared the row (${JSON.stringify(served)})`, served?.title === SERVED_TITLE)
      const info = await openLoadedFrom(running, chrome)
      const loadedFrom = await info.locator('#loaded-from').innerText()
      check(`the site info names the row as the source (${loadedFrom.slice(0, 300).replaceAll('\n', ' | ')})`, loadedFrom.includes(ROW_NAME))
      await chrome.click('#web3-score-btn')

      // ---- 4. the integration off: the row stays where it is and reads nothing ----
      const switched = async (state: 'on' | 'off'): Promise<string> => JSON.stringify(await request(await openIntegrations(running, chrome), { type: 'setState', id: PROTOCOL_ID, key: 'fixproto', state }))
      check('the integration is switched off', await switched('off') === '{"ok":true}')
      await go(OFF)
      const unavailable = await settledPage(running, chrome, `https://${OFF}/`)
      check(`a name that never opened is not served through the row (${JSON.stringify(unavailable)})`, unavailable !== undefined && !unavailable.text.includes(SERVED_TEXT) && unavailable.title !== SERVED_TITLE)
      const forgotten = await settledPage(running, chrome, `https://${FIRST}/`, true)
      check(`and the name that opened before, loaded again, is not served from what the integration mounted earlier (${JSON.stringify(forgotten)})`, forgotten !== undefined && !forgotten.text.includes(SERVED_TEXT) && forgotten.title !== SERVED_TITLE)
      page = await openIntegrations(running, chrome, '/loading')
      await page.waitForSelector('.load-order .lo-row')
      check(`the row keeps its place while the integration is off (${JSON.stringify(await idsOf(page))})`, (await idsOf(page)).join() === landed.join())
      check('the integration is switched on again', await switched('on') === '{"ok":true}')
      await go(ON_AGAIN)
      const again = await pageSaying(running, chrome, `https://${ON_AGAIN}/`, SERVED_TEXT)
      check(`with it on again a name loads from the row (${JSON.stringify(again)})`, again?.title === SERVED_TITLE)

      // ---- 5. the integration removed: the row goes, and nothing loads from it ----
      const protocols = await openIntegrations(running, chrome, '/type/protocol')
      await pressRowMenu(protocols.locator('.irow', { hasText: NAME_A }))
      await protocols.getByRole('menuitem', { name: 'Remove' }).click()
      await protocols.getByRole('button', { name: `Confirm removing ${NAME_A}` }).click()
      check('its rows are gone from the registry', await waitFor(() => readInstalledEntries(profile).every((entry) => !entry.id.startsWith(PROTOCOL_ID)), 30_000))
      page = await openIntegrations(running, chrome, '/loading')
      await page.waitForSelector('.load-order .lo-row')
      const withoutRow = landed.filter((id) => id !== FIXTURE_ROW_ID)
      await expectOrder(page, withoutRow)
      check(`the order is what it was without the row (${JSON.stringify(await idsOf(page))})`, (await idsOf(page)).join() === withoutRow.join())
      await go(REMOVED)
      const gone = await settledPage(running, chrome, `https://${REMOVED}/`)
      check(`a name no longer loads from it (${JSON.stringify(gone)})`, gone !== undefined && !gone.text.includes(SERVED_TEXT) && gone.title !== SERVED_TITLE)

      // ---- 6. added again: the row of its record type is where the person put it, and the row lands right after that one ----
      // The name of step 5 loaded in the tab that held the Integrations page, so the page is opened again.
      page = await openIntegrations(running, chrome, '/loading')
      await page.waitForSelector('.load-order .lo-row')
      await dragBefore(page, ETHFS_ROW, 'https')
      await page.mouse.up()
      const moved = ['owner', IPFS_NODE, IPFS_GATEWAYS, WEB3_ROW, SWARM_ROW, ETHFS_ROW, 'https', 'http']
      await expectOrder(page, moved)
      check('the person has the eth:// integration\'s row below the sources tried first', (await idsOf(page)).join() === moved.join())
      check('the protocol is added again', await addFrom(running, ORIGIN_A) === 'installed')
      page = await openIntegrations(running, chrome, '/loading')
      await page.waitForSelector('.load-order .lo-row')
      const added = ['owner', IPFS_NODE, IPFS_GATEWAYS, WEB3_ROW, SWARM_ROW, ETHFS_ROW, FIXTURE_ROW_ID, 'https', 'http']
      await expectOrder(page, added)
      check(`the row lands right after the row of its record type, where the person put that one (${JSON.stringify(await idsOf(page))})`, (await idsOf(page)).join() === added.join())
      await go(ADDED_AGAIN)
      const back = await pageSaying(running, chrome, `https://${ADDED_AGAIN}/`, SERVED_TEXT)
      check(`and a name loads from it again (${JSON.stringify(back)})`, back?.title === SERVED_TITLE)
      check('no native message box was opened', (await noNativeDialogs(running)).length === 0)
      await closeElectronApp(running)
    } finally {
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
