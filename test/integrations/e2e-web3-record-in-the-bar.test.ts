// A name whose chosen record is a contract (`web3`) opens in the address bar, at the name's own origin, through the web3:// integration the browser adds at its first start.
// A name resolver installed from a site answers NAMES_0_2 with a `web3` record that names a contract of the local chain. What the walk checks:
//   - typing https://x.<namespace>/ opens the contract's page at that address, with no redirect to a host of the web3:// scheme;
//   - a name that holds a record of IPFS beside its `web3` record opens the one whose row stands higher in the person's order, and by default that is the
//     IPFS one: the public gateways check what they serve, and the Web3 row serves the integration's word, so it stands below them;
//   - a record on a chain the integration does not read is a page that says so in the integration's words, said under the integration's name, and mounts nothing;
//   - with the integration switched off, a name that opened before and a name that never did are both a page that says no integration serves web3:// addresses,
//     and each loads again once it is on;
//   - the page's level is the lowest of the limits it rests on: the name resolver that chose the record, the load row that loaded it and the integration that read
//     the contract (a page reached through an integration's answer shows Level 2 at most until a Web3 Score provider judges that integration). A provider rates the
//     contract Level 4; each limit in turn is the unrated one and the page shows Level 2, naming the limits that hold it, and once all are rated it shows Level 4.
//     An installed resolver is judged on the integration subject as every integration is, so a provider can rate it Level 4: the Level 4 end is read at a name it chose,
//     and the limits of the load row and of the integration are read at a name of the built-in `.eth` resolver;
//   - a page of a site that holds a broad grant is held before it loads, with the question naming the integration that reads the contract;
//   - the address bar writes the name by what served it: `web3://<name>/` once the row that reads the contract was tried, and it stays so when the contract refuses the
//     read; a name nothing was found for is the page "Nothing here" and the bar writes it bare, as the name.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-web3-record-in-the-bar.test.ts
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { MANUAL_SITE } from '../support/devnets/web3-sites.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { ABSENCE_SETTLE_MS, findChrome, findViewShowing, tabViews, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { startWeb3Chain } from '../support/web3-chain-fixture.js'
import { reasonRevert, withMode } from '../../src/packages/web3/client/tests/synthetic.test-helpers.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { heldQuestion, HOLDING_TITLE, LOAD_TIMEOUT_MS, onHoldingPage, pressHeld, tracing } from '../web3/reask-support.js'
import { readScore } from '../web3/score-provider-support.js'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { WEB3_ROW } from '../support/load-order-support.js'
import { ENS_DECLARATION_ID } from '../../src/packages/ens/integration/declaration.js'
import { integrationIdOf } from '../../src/trust/integration-subject.js'
import { readPage, shownPage } from './protocol-serving-support.js'
import type { ShownPage } from './protocol-serving-support.js'
import { FILES_KEPT_MS, HELD_BACK_MS, installedIntegrationId, seedBroadGrant, startTrustProvider } from './protocol-trust-support.js'
import type { TrustProvider } from './protocol-trust-support.js'
import { builtWeb3Packet, packetWeb3Id, request, WEB3_PACKET_SITE, WEB3_ROW_ID, WEB3_ROW_NAME, WEB3_SCHEME } from './web3-protocol-support.js'
import { GATEWAYS_ROW_ID as IPFS_GATEWAYS } from '../../src/packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SITE = 'fixturens-resolver.eth'
const ORIGIN = `https://${SITE}`
const NAMESPACE = 'fixturens'
const SERVED = `x.${NAMESPACE}`
const BOTH = `both.${NAMESPACE}`
const ALSO = `also.${NAMESPACE}`
const OTHER_CHAIN = `chain.${NAMESPACE}`
const SWITCHED = `off.${NAMESPACE}`
/** A name whose contract refuses to say how it answers, and a name the resolver holds no record for. */
const REFUSED = `refused.${NAMESPACE}`
const NOTHING = `nothing.${NAMESPACE}`
const REFUSING_SITE = '0x00000000000000000000000000000000000a11ff'
/** A name the built-in `.eth` resolver chooses a contract for, whose page the table of levels is read at once the installed resolver's own limit is shown. */
const TABLE = 'table.eth'
const RESOLVER_NAME = 'Fixture names'
/** A name ENS proves, so the only thing between its page and the person is the integration that reads the contract. */
const HELD = 'held.eth'
const IPFS_PAGE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>from ipfs</title><body>a page of IPFS</body>' }
const PROVIDER_NAME = 'Web3 record trust provider'
const NO_SERVICE = 'no integration is on for web3:// addresses'
const ONLY_MAINNET = 'Only Ethereum mainnet is read.'
/** What the load row is called where a page says it loaded through it. */
const LOAD_ROW_NAME = 'Web3 Sites on Ethereum'
/** How a page's note and an integration's own words name the web3:// row: an installed row is named with the site it was added from. */
const WEB3_NAMED = `${WEB3_ROW_NAME} from ${WEB3_PACKET_SITE}`
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 16 + DEFAULT_ACTION_TIMEOUT_MS * 80 + APP_CLOSE_RACE_MS * 4 + LOAD_TIMEOUT_MS * 12 + HELD_BACK_MS * 2 + 600_000

let chain: RunningEthRpcFixture
beforeAll(async () => { chain = await startWeb3Chain(new Map([[REFUSING_SITE, withMode('revert', () => reasonRevert('this contract serves nothing'))]])) })
afterAll(async () => {
  await chain.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Hook {
  readonly outcomes: Array<{ outcome: string }>
}

async function installOutcomes (app: ElectronApplication): Promise<string[]> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return hook.outcomes.map((entry) => entry.outcome)
  })
}

/** What a person sees of a page's level: the shield, the heading of the Web3 Score page, and the line that says why it is capped. */
interface Shown {
  readonly level: string | null
  readonly heading: string
  readonly cap: string | null
  readonly label: string
}

/** The tab at `prefix` whose page text says `wanted`, once one does: a name opened again is shown by another tab, and the one that showed it first keeps what it showed. */
async function viewSaying (app: ElectronApplication, chrome: Page, prefix: string, wanted: string, timeoutMs = 60_000): Promise<{ readonly view: Page, readonly page: ShownPage } | undefined> {
  let found: { readonly view: Page, readonly page: ShownPage } | undefined
  await waitFor(async () => {
    for (const view of tabViews(app, chrome) as Page[]) {
      if (!view.url().startsWith(prefix)) continue
      const page = await readPage(view).catch(() => undefined)
      if (page?.text.includes(wanted) === true) { found = { view, page }; return true }
    }
    return false
  }, timeoutMs)
  return found
}

const pageSaying = async (app: ElectronApplication, chrome: Page, prefix: string, wanted: string): Promise<ShownPage | undefined> => (await viewSaying(app, chrome, prefix, wanted))?.page

/** Reads the shield and the Web3 Score page until the page text says `wanted`: the first read can come before the provider answered. */
async function readUntil (app: ElectronApplication, level: string, wanted: string): Promise<Shown & { readonly text: string }> {
  let last = await readScore(app, level)
  for (let attempt = 0; attempt < 8 && !last.text.includes(wanted); attempt += 1) last = await readScore(app, level)
  return { level: last.level, heading: last.heading, cap: /Capped at Level \d: [^\n]*/.exec(last.text)?.[0] ?? null, label: last.label, text: last.text }
}

it('[app:web3-record-opens-in-the-address-bar] a name whose chosen record is a contract opens at the name\'s own address through the integration that serves web3:// addresses, the person\'s order says which record loads, the integration off or a chain it does not read is a page that says so, the page is held to the lower of its two limits, and a site with a broad grant is held first', async () => {
  await runPhase('web3-record-in-the-bar', async (recorded) => {
    const check = tracing(recorded)
    const ipfsProbe = await startFixtureGateway({ ipfs: IPFS_PAGE })
    const ipfsRoot = ipfsProbe.roots['ipfs']!
    await ipfsProbe.close()
    const packet = await builtWeb3Packet(ROOT)
    const protocolId = packetWeb3Id(ROOT)
    expect(protocolId).toBe(`integration:${packet.site.bundleHash.slice('sha256:'.length)}#web3`)
    // The row is the web3:// integration's own: a provider rates it under the integration's identifier, and `arrangeLoading` below refuses a row the registry does not hold.
    const loadRowId = protocolId
    const record = (type: string, value: string): { type: string, value: string } => ({ type, value })
    const resolver = await withDeclaredTree(fixturensResolverFiles({
      codes: ['NAMES_0_1', 'NAMES_0_2'],
      names: {
        [SERVED]: { records: [record('web3', `web3://${MANUAL_SITE}`)] },
        [BOTH]: { records: [record('ipfs', `ipfs://${ipfsRoot}`), record('web3', `web3://${MANUAL_SITE}`)] },
        [ALSO]: { records: [record('ipfs', `ipfs://${ipfsRoot}`), record('web3', `web3://${MANUAL_SITE}`)] },
        [OTHER_CHAIN]: { records: [record('web3', `web3://${MANUAL_SITE}:5`)] },
        [SWITCHED]: { records: [record('web3', `web3://${MANUAL_SITE}`)] },
        [REFUSED]: { records: [record('web3', `web3://${REFUSING_SITE}`)] }
      }
    }))
    const rig: Rig = await startRig({ resolver, ipfs: IPFS_PAGE }, {})
    const provider: TrustProvider = await startTrustProvider(PROVIDER_NAME)
    provider.judge('website', `address:web3://${MANUAL_SITE}`, 'Manual page', 4)
    const env = (): Record<string, string> => ({
      ORIVON_TEST_ETH_RPC: chain.url,
      ORIVON_TEST_SCORE_ANSWER_KEPT_MS: String(FILES_KEPT_MS),
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ [SITE]: `ipfs://${rig.gateway.roots['resolver']!}`, [HELD]: { contentcontract: MANUAL_SITE }, [TABLE]: { contentcontract: MANUAL_SITE } })
    })
    try {
      // The run that installs the resolver; the pages open in a second run on the same profile, so what the install kept is what they read.
      let app = await launchPhase(rig, {
        names: {},
        env: env(),
        seed: async (dir) => {
          await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': provider.address } }))
          seedBroadGrant(dir, `https://${HELD}`)
        }
      })
      await stubNativeDialogs(app)
      const profile = profileOf(app)
      await app.evaluate((_, url) => {
        (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
      }, `${ORIGIN}/`)
      const asking = await waitQuestion(app, 90_000)
      await asking.waitForSelector('.q:not(.arming)')
      await answerQuestion(app, 'Add to browser')
      check('the resolver is added', await waitFor(async () => (await installOutcomes(app)).includes('installed'), 90_000))
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      app = await launchPhase(rig, { names: {}, reuse: profile, env: env() })
      await stubNativeDialogs(app)
      const running = app
      const chrome = findChrome(running) as Page
      const go = async (name: string): Promise<void> => { await clickAddressBarRetrying(chrome, `https://${name}/`) }
      const barIs = async (wanted: string): Promise<{ readonly ok: boolean, readonly shown: string }> => {
        let shown = ''
        const ok = await waitFor(async () => {
          shown = await chrome.evaluate(() => (document.querySelector('#address') as HTMLInputElement | null)?.value ?? '')
          return shown === wanted
        }, 20_000)
        return { ok, shown }
      }
      const web3Host = (): boolean => (tabViews(running, chrome) as Page[]).some((view) => /\.web3\.orivon/.test(view.url()))

      // ---- 1. the name opens at its own address ----
      await go(SERVED)
      const served = await shownPage(running, chrome, `https://${SERVED}/`, 60_000)
      check(`the name opens the contract's page at its own address (${JSON.stringify(served)})`, served?.title === 'manual' && served.text.includes('manual mode'))
      check('and no tab was sent to a host of the web3:// scheme', !web3Host())
      const bar = await barIs(`web3://${SERVED}/`)
      check(`the address bar writes the name by the scheme that served it (${JSON.stringify(bar.shown)})`, bar.ok)

      // ---- 2. a source that checks its bytes stands above the contract; the person's order can change that ----
      // The harness has no IPFS node, so the gateways are the IPFS source it reads through, and they stand above the Web3 row by default.
      await go(BOTH)
      const checked = await shownPage(running, chrome, `https://${BOTH}/`, 60_000)
      check(`with no node and the gateways on, a name with a record of IPFS and a record of a contract opens through the gateways, not the contract (${JSON.stringify(checked)})`, checked?.title === 'from ipfs')
      const arranged = await request(await openIntegrations(running, chrome), { type: 'arrangeLoading', rows: [{ id: WEB3_ROW, mode: 'on' }, { id: IPFS_GATEWAYS, mode: 'on' }] })
      check(`the Web3 row is moved above the gateways (${JSON.stringify(arranged)})`, JSON.stringify(arranged) === '{"ok":true}')
      await go(ALSO)
      const above = await shownPage(running, chrome, `https://${ALSO}/`, 60_000)
      check(`with it above them, a name with both records opens the contract (${JSON.stringify(above)})`, above?.title === 'manual')
      await request(await openIntegrations(running, chrome), { type: 'arrangeLoading', rows: [{ id: IPFS_GATEWAYS, mode: 'on' }, { id: WEB3_ROW, mode: 'on' }] })

      // ---- 3. a chain the integration does not read ----
      await go(OTHER_CHAIN)
      const other = await shownPage(running, chrome, `https://${OTHER_CHAIN}/`, 60_000)
      check(`a record on another chain is a page that gives the integration's refusal under the integration's name (${JSON.stringify(other)})`, other !== undefined && other.text.includes(`${WEB3_NAMED} says: `) && other.text.includes(ONLY_MAINNET))

      // ---- 3b. the row was tried, so the bar names its scheme whether or not the contract answers; a name with nothing found is bare ----
      await go(REFUSED)
      const refused = await shownPage(running, chrome, `https://${REFUSED}/`, 60_000)
      check(`a contract that refuses to say how it answers is a page that says so (${JSON.stringify(refused)})`, refused !== undefined && refused.text.includes('The contract refused this request'))
      const refusedBar = await barIs(`web3://${REFUSED}/`)
      check(`and the bar still writes the name under the scheme of the row that read it (${JSON.stringify(refusedBar.shown)})`, refusedBar.ok)
      await go(NOTHING)
      const nothing = await waitForTab(chrome, { title: 'Nothing here' }, 60_000)
      check(`a name the resolver holds no record for is the page "Nothing here" (${JSON.stringify(nothing.info)})`, nothing.ok)
      const bare = await barIs(NOTHING)
      check(`and the bar writes it as the bare name, with no scheme and no origin (${JSON.stringify(bare.shown)})`, bare.ok)

      // ---- 4. the level: the lowest of the limits the page rests on ----
      const visit = async (name: string): Promise<void> => {
        await chrome.waitForTimeout(FILES_KEPT_MS + 500)
        await go(name)
        await waitFor(() => findViewShowing(running, chrome, `https://${name}/`) !== undefined, LOAD_TIMEOUT_MS)
      }
      const shownAt = async (name: string, level: string, wanted: string): Promise<Shown> => {
        await visit(name)
        const { text: _text, ...shown } = await readUntil(running, level, wanted)
        return shown
      }
      // The page is the contract's, so a provider that rated the contract Level 4 rates it for this name too. What it shows is the lowest of that and what the page rests on
      // is rated at: the resolver that chose the record, the load row and the integration that read the contract, and it names the ones that hold the page.
      const resolverId = installedIntegrationId(profile, 'fixturens') ?? ''
      check(`the install left a record the resolver is rated under (${resolverId})`, resolverId !== '')
      const ensId = installedIntegrationId(profile, ENS_DECLARATION_ID) ?? ''
      check(`the first start left a record the ENS package's resolver is rated under (${ensId})`, ensId !== '')
      const capped = (shown: Shown, level: string, names: string, rated: string): boolean => shown.level === level && shown.heading === `Website level ${level}` && shown.cap !== null && shown.cap.startsWith(`Capped at Level ${level}: loaded through ${names}, which ${names.includes(' and ') ? 'are' : 'is'} ${rated}`)
      const both = `${LOAD_ROW_NAME} and ${WEB3_NAMED}`
      const all = `${RESOLVER_NAME} and ${both}`

      // the installed resolver's own limit, at a name it chose a record for
      const nothingRated = await shownAt(SERVED, '2', 'Capped at Level 2')
      check(`with nothing the page rests on rated, it shows Level 2 and names the three (${JSON.stringify(nothingRated)})`, capped(nothingRated, '2', all, 'not rated'))
      provider.judge('integration', loadRowId, LOAD_ROW_NAME, 4)
      provider.judge('integration', protocolId, WEB3_ROW_NAME, 4)
      const resolverUnrated = await shownAt(SERVED, '2', 'Capped at Level 2')
      check(`with the load row and the integration rated Level 4 and the resolver not rated, the resolver's limit holds the page at Level 2 and it alone is named (${JSON.stringify(resolverUnrated)})`, capped(resolverUnrated, '2', RESOLVER_NAME, 'not rated'))
      provider.judge('integration', resolverId, RESOLVER_NAME, 3)
      const resolverLevel3 = await shownAt(SERVED, '3', 'Capped at Level 3')
      check(`with the resolver rated Level 3, the page shows Level 3 (${JSON.stringify(resolverLevel3)})`, capped(resolverLevel3, '3', RESOLVER_NAME, 'rated Level 3'))
      provider.judge('integration', resolverId, RESOLVER_NAME, 4)
      const resolverLevel4 = await shownAt(SERVED, '4', 'judged by')
      check(`with the resolver rated Level 4, as any integration can be, the page shows the Level 4 its contract was judged, with no cap (${JSON.stringify(resolverLevel4)})`, resolverLevel4.level === '4' && resolverLevel4.heading === 'Website level 4' && resolverLevel4.cap === null && !resolverLevel4.label.includes('capped'))

      // the two limits of the integration and the load row, at a name the built-in resolver (rated Level 4) chose a record for
      provider.judge('integration', ensId, "Orivon's ENS resolver", 4)
      provider.withdraw('integration', loadRowId)
      provider.withdraw('integration', protocolId)
      const bothUnrated = await shownAt(TABLE, '2', 'Capped at Level 2')
      check(`with neither source rated the page shows Level 2 and says so (${JSON.stringify(bothUnrated)})`, capped(bothUnrated, '2', both, 'not rated'))

      provider.judge('integration', loadRowId, LOAD_ROW_NAME, 4)
      const integrationUnrated = await shownAt(TABLE, '2', 'Capped at Level 2')
      check(`with the load row rated Level 4 and the integration not rated, the integration's limit holds the page at Level 2 (${JSON.stringify(integrationUnrated)})`, capped(integrationUnrated, '2', WEB3_NAMED, 'not rated'))

      provider.withdraw('integration', loadRowId)
      provider.judge('integration', protocolId, WEB3_ROW_NAME, 4)
      const rowUnrated = await shownAt(TABLE, '2', 'Capped at Level 2')
      check(`with the integration rated Level 4 and the load row not rated, the load row's limit holds the page at Level 2 (${JSON.stringify(rowUnrated)})`, capped(rowUnrated, '2', LOAD_ROW_NAME, 'not rated'))

      provider.judge('integration', loadRowId, LOAD_ROW_NAME, 3)
      const rowLevel3 = await shownAt(TABLE, '3', 'Capped at Level 3')
      check(`with the load row rated Level 3 and the integration Level 4, the page shows Level 3 (${JSON.stringify(rowLevel3)})`, capped(rowLevel3, '3', LOAD_ROW_NAME, 'rated Level 3'))

      provider.judge('integration', loadRowId, LOAD_ROW_NAME, 4)
      provider.judge('integration', protocolId, WEB3_ROW_NAME, 3)
      const integrationLevel3 = await shownAt(TABLE, '3', 'Capped at Level 3')
      check(`with the integration rated Level 3 and the load row Level 4, the page shows Level 3 (${JSON.stringify(integrationLevel3)})`, capped(integrationLevel3, '3', WEB3_NAMED, 'rated Level 3'))

      provider.judge('integration', protocolId, WEB3_ROW_NAME, 4)
      const bothRated = await shownAt(TABLE, '4', 'judged by')
      check(`with all rated Level 4 the page shows the Level 4 its contract was judged, with no cap (${JSON.stringify(bothRated)})`, bothRated.level === '4' && bothRated.heading === 'Website level 4' && bothRated.cap === null && !bothRated.label.includes('capped'))

      // ---- 5. the integration off ----
      // The table ended at another name's page: the name this step switches the integration off under is opened again first.
      await visit(SERVED)
      const opened = await viewSaying(running, chrome, `https://${SERVED}/`, 'manual mode')
      const switched = async (state: 'on' | 'off'): Promise<string> => JSON.stringify(await request(await openIntegrations(running, chrome), { type: 'setState', id: WEB3_ROW_ID, key: WEB3_SCHEME, state }))
      check('the integration is switched off', await switched('off') === '{"ok":true}')
      // A file the page that is open asks for is not answered from what the integration mounted before: the integration's absence is what it meets.
      const fileRead: { text?: string } = {}
      const view = opened?.view
      if (view !== undefined) {
        await waitFor(async () => {
          fileRead.text = await view.evaluate(async () => await (await fetch('/', { cache: 'no-store' })).text()).catch((error: unknown) => String(error))
          return fileRead.text.includes(NO_SERVICE)
        }, 15_000).catch(() => undefined)
      }
      check(`with it off, a file the open page asks for is answered in the words of there being no integration (${JSON.stringify(fileRead.text?.slice(0, 200))})`, fileRead.text?.includes(NO_SERVICE) === true)
      await go(SWITCHED)
      const unavailable = await pageSaying(running, chrome, `https://${SWITCHED}/`, NO_SERVICE)
      check(`with it off, a name that never opened is a page that says no integration serves web3:// addresses (${JSON.stringify(unavailable)})`, unavailable !== undefined)
      // The name that opened above was mounted through the integration that is off now: it is not served from that mount.
      await go(SERVED)
      const forgotten = await pageSaying(running, chrome, `https://${SERVED}/`, NO_SERVICE)
      check(`with it off, a name that opened before is the same page, not what the integration served earlier (${JSON.stringify(forgotten)})`, forgotten !== undefined && !forgotten.text.includes('manual mode'))
      check('the integration is switched on again', await switched('on') === '{"ok":true}')
      await go(SWITCHED)
      const loads = await pageSaying(running, chrome, `https://${SWITCHED}/`, 'manual mode')
      check(`with it on again, the name that was unavailable opens (${JSON.stringify(loads)})`, loads?.title === 'manual')

      // ---- 6. a site with a broad grant is held ----
      await go(HELD)
      const holding = await onHoldingPage(chrome)
      const question = await heldQuestion(running, HELD)
      const asked = question === undefined ? undefined : (await readQuestion(question)).message
      if (question !== undefined) await pressHeld(question, 'Not now')
      await chrome.waitForTimeout(ABSENCE_SETTLE_MS)
      const stays = (await waitForTab(chrome, { title: HOLDING_TITLE }, 1_000)).ok
      check(`the page of the site that holds a broad grant is held, with the question naming the integration (${String(asked)})`, holding && asked !== undefined && asked.includes('Orivon cannot check what the integration that serves web3:// addresses sends') && stays)

      check('no native message box was opened', (await noNativeDialogs(running)).length === 0)
      await closeElectronApp(running)
    } finally {
      await provider.close()
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
