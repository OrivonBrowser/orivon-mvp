// The web3:// protocol the browser adds at its first start and a site that offers the same protocol are one thing to the browser: the packet's row is
// an installed row like any other. A test site serves the exact files the packet is built from, under a manifest of its own that declares the same
// integration, and is added beside the packet's row, which Keep leaves in use. Then the site's row is made the one in use, and the pages of the same
// addresses, read from the same node, come back with the same status, headers and body (the ETag names the row that served the page and the mount that
// read it, so it is compared without its row handle and its mount's token, and each row's pages carry a token of the mount of that row), the list shows the two rows with the same controls and health in
// the same states, and their pages tell the same sections and the same uses. The install question of the site's row asks for no server: the
// declaration, like the packet's, holds no network kind.
//   - not here: the level a page shows, the note that caps it and the hold, which a Web3 Score provider's verdict on each integration
//     decides the same way (e2e-web3-protocol-trust.test.ts runs them through each row).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-web3-protocol-parity.test.ts
import { fileURLToPath } from 'node:url'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { WEB3_DECLARATION } from '../../src/packages/web3/integration/declaration.js'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { EMPTY_ADDRESS, MANUAL_SITE, RESOURCE_SITE } from '../support/devnets/web3-sites.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { builtIn, describeBuiltIns, entryPath, openIntegrations, rowFacts } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { installedRows } from '../support/preinstalled-packets.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { findChrome, findViewShowing, waitFor } from '../support/smoke-helpers.mjs'
import { startWeb3Chain } from '../support/web3-chain-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { seam, startInstall } from './install-seam-support.js'
import { installedOutcomes } from './protocol-support.js'
import { probe, shownPage } from './protocol-serving-support.js'
import { builtWeb3Packet, ETHEREUM_CODE, originOf, WEB3_HEADING, WEB3_PACKET_SITE, WEB3_ROW_ID, WEB3_ROW_NAME } from './web3-protocol-support.js'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 16 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 4 + 600_000
const SITE = 'web3twin.eth'
const ORIGIN = `https://${SITE}`
const TWIN_ROW_ID = `${ORIGIN}#${WEB3_DECLARATION.id}`
const TWIN_NAME = `${WEB3_ROW_NAME} (${SITE})`
/** How the questions and the buttons name the packet's row: its name with the site it was added from. */
const PACKET_NAME = `${WEB3_ROW_NAME} (${WEB3_PACKET_SITE})`
const ETHEREUM_NODE = { ...builtIn('Test node', 'network-node', ETHEREUM_CODE), provides: [ETHEREUM_CODE] }
const REPLACE_TITLE = 'Open web3:// addresses with'

/** The paths read from each contract. */
const PATHS: ReadonlyArray<readonly [string, readonly string[]]> = [
  [MANUAL_SITE, ['/', '/note.txt', '/echo?a=1&b=two', '/nope']],
  [RESOURCE_SITE, ['/', '/echo?a=1&b=two%20words', '/nope', '/chunked/0']]
]

let chain: RunningEthRpcFixture
let rig: Rig
let app: ElectronApplication | undefined

beforeAll(async () => {
  chain = await startWeb3Chain()
  const packet = await builtWeb3Packet(ROOT)
  const files: Record<string, string | Uint8Array> = {}
  for (const [path, bytes] of packet.files) if (path !== '/.well-known/orivon-ddoc.json') files[path.slice(1)] = bytes
  const stated = JSON.parse(new TextDecoder().decode(packet.files.get('/.well-known/orivon.json'))) as Record<string, unknown>
  files['.well-known/orivon.json'] = JSON.stringify({ ...stated, id: 'web3.twin.example', name: 'Twin of web3://' }, null, 2)
  rig = await startRig({ twin: await withDeclaredTree(files) }, {})
}, 120_000)

afterAll(async () => {
  if (app !== undefined) await closeElectron(app).catch(() => {})
  await rig?.close()
  await chain?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The token a mount of a row that names no version puts at the end of its pages' entity tag. */
const MOUNT_TOKEN = /#([A-Za-z0-9_-]{16})"$/

/** What one read of each path of each contract came to, and what the page of an address with no contract says: everything the page could tell, the time of the answer, the row that served the entity tag and the token of its mount apart; and the token of each page that has a tag. */
async function pagesRead (running: ElectronApplication, chrome: Page): Promise<{ read: Record<string, unknown>, tokens: Record<string, string | undefined> }> {
  const read: Record<string, unknown> = {}
  const tokens: Record<string, string | undefined> = {}
  for (const [address, paths] of PATHS) {
    await clickAddressBarRetrying(chrome, `web3://${address}/`)
    expect(await waitFor(() => findViewShowing(running, chrome, `${originOf(address)}/`) !== undefined, 60_000)).toBe(true)
    const view = findViewShowing(running, chrome, `${originOf(address)}/`) as Page
    await view.waitForLoadState('load')
    for (const path of paths) {
      const { url: _url, redirected: _redirected, headers, ...answer } = await probe(view, path)
      const { date: _date, etag, ...kept } = headers
      const tag = etag?.replace(/^"[^/]*\//, '"')
      if (tag !== undefined) tokens[`${address}${path}`] = MOUNT_TOKEN.exec(tag)?.[1]
      read[`${address}${path}`] = { ...answer, headers: { ...kept, etag: tag?.replace(MOUNT_TOKEN, '"') } }
    }
  }
  await clickAddressBarRetrying(chrome, `web3://${EMPTY_ADDRESS}/`)
  read[`${EMPTY_ADDRESS}/`] = await shownPage(running, chrome, `${originOf(EMPTY_ADDRESS)}/`)
  return { read, tokens }
}

/** What a list row offers and says, apart from where it came from and the mark it carries. */
const stripped = (row: { health: string, badge: number, makeDefault: boolean } | undefined): unknown => row === undefined ? undefined : { health: row.health, badge: row.badge, makeDefault: row.makeDefault }

/** The sections of an integration's page and the uses it lists. */
async function detailOf (running: ElectronApplication, chrome: Page, id: string): Promise<unknown> {
  const page = await openIntegrations(running, chrome, entryPath(id))
  await page.waitForSelector('section.entry-section')
  return await page.evaluate(() => ({
    // The actions section holds what only an installed row has: removing it and asking its site for an update.
    sections: [...document.querySelectorAll('section.entry-section')].filter((section) => section.id !== 'section-actions').map((section) => `${section.id}: ${section.querySelector('h3')?.textContent ?? ''}`),
    uses: [...document.querySelectorAll('#section-uses .use-row')].map((use) => (use.textContent ?? '').trim())
  }))
}

it('[app:web3-installed-copy-serves-as-the-packet-row] a site that offers the same protocol, added beside the packet\'s row and made the one in use, serves the same pages and is listed with the same controls and health, and its install question asks for no server', async () => {
  await runPhase('web3-protocol-parity', async (check) => {
    app = await launchPhase(rig, { names: { [SITE]: 'twin' }, owners: ownedByPublisher(SITE), env: { ORIVON_TEST_ETH_RPC: chain.url } })
    const running = app
    const chrome = findChrome(running) as Page
    await stubNativeDialogs(running)
    await describeBuiltIns(running, [ETHEREUM_NODE])
    const userData = profileOf(running)
    // The rows the person added are in the profile's store, the rows of the packets every profile holds from its first start (web3://'s, eth://'s) apart.
    const added = (): Array<[string, string]> => installedRows(userData).filter((entry) => entry.type === 'protocol' && !entry.builtIn).map((entry) => [entry.id, entry.state])
    const groupRows = async (count: number): Promise<Awaited<ReturnType<typeof rowFacts>>> => {
      const page = await openIntegrations(running, chrome, '/type/protocol')
      await waitFor(async () => (await rowFacts(page, WEB3_HEADING)).length === count, 20_000)
      return await rowFacts(page, WEB3_HEADING)
    }

    // ---- 1. the packet's row alone: the pages it serves, and how the list shows it ----
    check(`nothing is added, and the packet's row opens web3 (${JSON.stringify(added())})`, added().length === 0)
    const { read: packetPages, tokens: packetTokens } = await pagesRead(running, chrome)
    const packetActive = await groupRows(1)
    const packetDetail = await detailOf(running, chrome, WEB3_ROW_ID)
    check(`its list row is the one in use and works (${JSON.stringify(packetActive)})`, packetActive.length === 1 && packetActive[0]?.badge === 1 && packetActive[0].health.startsWith('Working'))

    // ---- 2. the site is added; Keep leaves the packet's row in use and the site's row idle ----
    await startInstall(running, ORIGIN)
    const install = await waitQuestion(running, 90_000)
    await install.waitForSelector('.q:not(.arming)')
    const asked = (await install.textContent('.q')) ?? ''
    check(`the install question asks for no server: the declaration holds no network kind, as the packet's does (${asked.slice(0, 300)})`, !asked.includes('Connect to') && !asked.includes('Connects to') && !asked.includes('connects only to the servers named below'))
    await answerQuestion(running, 'Add to browser')
    const replacing = await waitQuestion(running, 90_000)
    await replacing.waitForSelector('.q:not(.arming)')
    check(`it is asked whether to open web3:// addresses with the site's row (${(await replacing.textContent('.q'))?.slice(0, 120)})`, ((await replacing.textContent('.q')) ?? '').includes(REPLACE_TITLE))
    await answerQuestion(running, `Keep ${PACKET_NAME}`)
    expect(await waitFor(async () => (await installedOutcomes(running)).length === 1, 90_000), `the install ended with ${JSON.stringify(await installedOutcomes(running))}`).toBe(true)
    check(`the site's row is added idle (${JSON.stringify(added())})`, await waitFor(() => JSON.stringify(added()) === JSON.stringify([[TWIN_ROW_ID, 'idle']]), 20_000))
    const kept = await groupRows(2)
    const twinIdle = kept.find((row) => row.origin.includes(SITE))
    const packetStillActive = kept.find((row) => !row.origin.includes(SITE))
    check(`the list shows the site's row idle with Make default, as it shows any idle row (${JSON.stringify(kept)})`, twinIdle?.badge === 0 && twinIdle.makeDefault && packetStillActive?.badge === 1)

    // ---- 3. the site's row is made the one in use, by the same question and the same two presses ----
    const page = await openIntegrations(running, chrome, '/type/protocol')
    await page.getByRole('button', { name: `Make ${TWIN_NAME} the default` }).click()
    await waitQuestion(running)
    await answerQuestion(running, `Open with ${TWIN_NAME}`)
    check(`the site's row is in use (${JSON.stringify(added())})`, await waitFor(() => JSON.stringify(added()) === JSON.stringify([[TWIN_ROW_ID, 'on']]), 20_000))

    // ---- 4. the same addresses, read from the same node, through the site's row ----
    const { read: twinPages, tokens: twinTokens } = await pagesRead(running, chrome)
    const live = await seam<readonly string[]>(running, 'live')
    check(`the site's host is the one that answered (${JSON.stringify(live)})`, live.includes(integrationPrincipal(ORIGIN, WEB3_DECLARATION.id) ?? ''))
    for (const key of Object.keys(packetPages)) check(`${key}: the same status, headers and body (${JSON.stringify(packetPages[key]).slice(0, 160)})`, JSON.stringify(twinPages[key]) === JSON.stringify(packetPages[key]), JSON.stringify([packetPages[key], twinPages[key]]))
    // The tag names the mount that read the page, and the two rows are two mounts: every tagged page carries a token under each row, and no token is the same under both.
    const tagged = Object.keys(packetTokens)
    check(`every tagged page carries a mount token under both rows (${tagged.length} pages)`, tagged.length > 0 && Object.keys(twinTokens).length === tagged.length && tagged.every((key) => packetTokens[key] !== undefined && twinTokens[key] !== undefined), JSON.stringify([packetTokens, twinTokens]))
    check('and the two rows, being two mounts, give no page the same token', tagged.every((key) => packetTokens[key] !== twinTokens[key]), JSON.stringify([packetTokens, twinTokens]))

    // ---- 5. the list shows each in each state the same way, and the pages of the two tell the same ----
    const swapped = await groupRows(2)
    const twinActive = swapped.find((row) => row.origin.includes(SITE))
    const packetIdle = swapped.find((row) => !row.origin.includes(SITE))
    check(`the site's row in use reads as the packet's row did in use (${JSON.stringify([stripped(packetActive[0]), stripped(twinActive)])})`, JSON.stringify(stripped(twinActive)) === JSON.stringify(stripped(packetActive[0])))
    check(`the packet's row idle reads as the site's row did idle (${JSON.stringify([stripped(twinIdle), stripped(packetIdle)])})`, JSON.stringify(stripped(packetIdle)) === JSON.stringify(stripped(twinIdle)))
    const twinDetail = await detailOf(running, chrome, TWIN_ROW_ID)
    check(`their pages list the same sections and the same uses (${JSON.stringify([packetDetail, twinDetail])})`, JSON.stringify(twinDetail) === JSON.stringify(packetDetail))

    check('no native message box was opened', (await noNativeDialogs(running)).length === 0)
  })
}, TEST_TIMEOUT_MS)
