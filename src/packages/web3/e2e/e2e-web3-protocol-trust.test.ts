// The trust half of the web3:// parity: the protocol the browser adds at its first start and a site that offers the same protocol are one thing to the
// trust of a page too. A test site serves the exact files the packet is built from under a manifest of its own that declares the same integration; it
// is added and made the one in use after the packet's row has been through the same run. A Web3 Score provider on loopback rates the addresses of two
// contracts Level 4 and says nothing of either integration at first. Each row, in turn, is the one that serves:
//   - the page of an address shows Level 2 and says it is capped by the integration, which nobody rates;
//   - the page of a site that holds a broad grant is held before it loads, with the question naming the integration;
//   - once the provider rates the integration Level 3 the page shows Level 3 and says so, and rated Level 4 it shows the Level 4 it was judged,
//     with no cap, and the held page loads with no question.
// What the person sees is recorded for each row, and the two records are one, but for the site a row's name carries ("web3:// on Ethereum from <site>"). Each is filed under its code: the packet's row under the bundle
// its site pinned at the first start (the build recorded it in out/main/shipped-integrations), the copy under the bundle its own site pinned. The provider rates the packet's row Level 4
// before the site's row is added and never the copy until its own run says so: its files are not the packet's, so it starts unrated.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/web3/e2e/e2e-web3-protocol-trust.test.ts
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { WEB3_DECLARATION, WEB3_ORIGIN } from '../integration/declaration.js'
import { MANUAL_SITE, RESOURCE_SITE } from '../../../../test/support/devnets/web3-sites.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase } from '../../../../test/support/e2e-helpers.js'
import { builtIn, describeBuiltIns, openIntegrations } from '../../../../test/support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { installedRows } from '../../../../test/support/preinstalled-packets.js'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { ABSENCE_SETTLE_MS, findChrome, findViewShowing, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { startWeb3Chain } from '../../../../test/support/web3-chain-fixture.js'
import type { RunningEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import { heldQuestion, HOLDING_TITLE, LOAD_TIMEOUT_MS, onHoldingPage, pressHeld } from '../../../../test/web3/reask-support.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../../../../test/web3/app-update-support.js'
import type { Rig } from '../../../../test/web3/app-update-support.js'
import { withDeclaredTree } from '../../../../test/web3/first-visit-support.js'
import { readScore } from '../../../../test/web3/score-provider-support.js'
import { seam, startInstall } from '../../../../test/integrations/install-seam-support.js'
import { installedOutcomes } from '../../../../test/integrations/protocol-support.js'
import { FILES_KEPT_MS, HELD_BACK_MS, installedIntegrationId, seedBroadGrant, startTrustProvider } from '../../../../test/integrations/protocol-trust-support.js'
import type { TrustProvider } from '../../../../test/integrations/protocol-trust-support.js'
import { builtWeb3Packet, ETHEREUM_CODE, originOf, packetWeb3Id, WEB3_PACKET_SITE, WEB3_ROW_NAME } from '../../../../test/integrations/web3-protocol-support.js'

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 24 + DEFAULT_ACTION_TIMEOUT_MS * 80 + APP_CLOSE_RACE_MS * 4 + LOAD_TIMEOUT_MS * 16 + HELD_BACK_MS * 4 + 600_000
const PROVIDER_NAME = 'Web3 protocol trust provider'
const SITE = 'web3twin.eth'
const ORIGIN = `https://${SITE}`
const TWIN_ROW_ID = `${ORIGIN}#${WEB3_DECLARATION.id}`
const ETHEREUM_NODE = { ...builtIn('Test node', 'network-node', ETHEREUM_CODE), provides: [ETHEREUM_CODE] }
const REPLACE_TITLE = 'Open web3:// addresses with'
const HELD_HOST = new URL(originOf(MANUAL_SITE)).host
const TWIN_NAME = `${WEB3_ROW_NAME} (${SITE})`
/** How the questions and the buttons name the packet's row: its name with the site it was added from. */
const PACKET_NAME = `${WEB3_ROW_NAME} (${WEB3_PACKET_SITE})`

let chain: RunningEthRpcFixture
/** What the providers are asked about the integration the packet adds: filed under its code, as an installed copy of the same files is. */
let packetId = ''
let rig: Rig
let app: ElectronApplication | undefined

beforeAll(async () => {
  chain = await startWeb3Chain()
  const packet = await builtWeb3Packet(ROOT)
  packetId = packetWeb3Id(ROOT)
  expect(packetId).toBe(`integration:${packet.site.bundleHash.slice('sha256:'.length)}#${WEB3_DECLARATION.id}`)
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

/** What a person sees of a page's level: the shield, the heading of the Web3 Score page, the line that says why it is capped, and whether the label speaks of a cap. */
interface Shown {
  readonly level: string | null
  readonly heading: string
  readonly cap: string | null
  readonly label: string
}

/** Reads the shield and the Web3 Score page until the page text says `wanted`: the first read can come before the provider answered. */
async function readUntil (running: ElectronApplication, level: string, wanted: string): Promise<Shown & { readonly text: string }> {
  let last = await readScore(running, level)
  for (let attempt = 0; attempt < 8 && !last.text.includes(wanted); attempt += 1) last = await readScore(running, level)
  return { level: last.level, heading: last.heading, cap: /Capped at Level \d: [^\n]*/.exec(last.text)?.[0] ?? null, label: last.label, text: last.text }
}

/** The titles of the questions on screen now: what a held page's question is looked for among. */
async function questionTitles (running: ElectronApplication): Promise<string[]> {
  const titles: string[] = []
  for (const candidate of running.windows().filter((window) => window.url().includes('overlay=question') && !window.isClosed())) titles.push(await candidate.locator('.q-title').textContent({ timeout: 1_000 }).then((text) => text ?? '', () => ''))
  return titles
}

/** What each step of one run, with one row serving, put on screen: the record the two rows are compared by. */
interface Run {
  readonly unrated: Shown
  readonly held: { readonly holding: boolean, readonly asked: string | undefined, readonly stays: boolean }
  readonly level3: Shown
  readonly level4: Shown
  readonly loadedAsked: boolean
}

/** One run of the trust steps with the integration filed under `integration` serving every web3:// page, which a page names `named`. */
async function runWith (running: ElectronApplication, chrome: Page, provider: TrustProvider, integration: string, named: string, check: (name: string, pass: boolean, detail?: string) => void): Promise<Run> {
  const resource = `web3://${RESOURCE_SITE}/`
  const visit = async (address: string): Promise<void> => {
    await chrome.waitForTimeout(FILES_KEPT_MS + 500)
    await clickAddressBarRetrying(chrome, address)
  }
  const shownAt = async (address: string, level: string, wanted: string): Promise<Shown> => {
    await visit(address)
    await waitFor(() => findViewShowing(running, chrome, `${originOf(RESOURCE_SITE)}/`) !== undefined, LOAD_TIMEOUT_MS)
    const { text: _text, ...shown } = await readUntil(running, level, wanted)
    return shown
  }

  const unrated = await shownAt(resource, '2', 'Capped at Level 2')
  check(`${integration}: the page shows Level 2 though its address was judged Level 4 (${JSON.stringify(unrated)})`, unrated.level === '2' && unrated.heading === 'Website level 2' && unrated.cap === `Capped at Level 2: loaded through ${named}, which is not rated by any Web3 Score provider.`)

  await visit(`web3://${MANUAL_SITE}/`)
  const holding = await onHoldingPage(chrome)
  const question = await heldQuestion(running, HELD_HOST)
  const asked = question === undefined ? undefined : (await readQuestion(question)).message
  const onScreen = question === undefined ? await questionTitles(running) : []
  if (question !== undefined) await pressHeld(question, 'Not now')
  await chrome.waitForTimeout(ABSENCE_SETTLE_MS)
  const stays = (await waitForTab(chrome, { title: HOLDING_TITLE }, 1_000)).ok
  check(`${integration}: the page of the site that holds a broad grant is held, with the question naming the integration (${String(asked)})`, holding && asked !== undefined && asked.includes(`Orivon cannot check what ${named} sends`) && stays, JSON.stringify(onScreen))

  provider.judge('integration', integration, WEB3_ROW_NAME, 3)
  const level3 = await shownAt(resource, '3', 'Capped at Level 3')
  check(`${integration}: rated Level 3 it caps the page at Level 3 (${JSON.stringify(level3)})`, level3.level === '3' && level3.cap === `Capped at Level 3: loaded through ${named}, which is rated Level 3.`)

  provider.judge('integration', integration, WEB3_ROW_NAME, 4)
  const level4 = await shownAt(resource, '4', 'judged by')
  check(`${integration}: rated Level 4 it caps nothing (${JSON.stringify(level4)})`, level4.level === '4' && level4.heading === 'Website level 4' && level4.cap === null && !level4.label.includes('capped'))

  await visit(`web3://${MANUAL_SITE}/`)
  const loaded = await waitFor(() => findViewShowing(running, chrome, `${originOf(MANUAL_SITE)}/`) !== undefined, LOAD_TIMEOUT_MS)
  await chrome.waitForTimeout(ABSENCE_SETTLE_MS)
  const loadedAsked = await heldQuestion(running, HELD_HOST, 1_000) !== undefined
  check(`${integration}: the held page loads and the person is asked nothing (${String(loaded)}, ${String(loadedAsked)})`, loaded && !loadedAsked)
  // The question of a held site is put in the first tab that shows it, so no tab is left on the site for the next run.
  await visit(resource)
  await waitFor(() => findViewShowing(running, chrome, `${originOf(RESOURCE_SITE)}/`) !== undefined && findViewShowing(running, chrome, `${originOf(MANUAL_SITE)}/`) === undefined, LOAD_TIMEOUT_MS)
  return { unrated, held: { holding, asked, stays }, level3, level4, loadedAsked }
}

it('shows a page the packet\'s web3:// row serves and one a site\'s copy of it serves the same level, the same note and the same hold, each judged under its own identifier', async () => {
  await runPhase('web3-protocol-trust', async (check) => {
    const provider = await startTrustProvider(PROVIDER_NAME)
    provider.judge('website', `address:web3://${RESOURCE_SITE}`, 'Resource page', 4)
    provider.judge('website', `address:web3://${MANUAL_SITE}`, 'Manual page', 4)
    try {
      app = await launchPhase(rig, {
        names: { [SITE]: 'twin' },
        owners: ownedByPublisher(SITE),
        env: { ORIVON_TEST_ETH_RPC: chain.url, ORIVON_TEST_SCORE_ANSWER_KEPT_MS: String(FILES_KEPT_MS) },
        seed: async (dir) => {
          await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': provider.address } }))
          seedBroadGrant(dir, originOf(MANUAL_SITE))
        }
      })
      const running = app
      const chrome = findChrome(running) as Page
      await stubNativeDialogs(running)
      await describeBuiltIns(running, [ETHEREUM_NODE])
      const userData = profileOf(running)
      // The rows the person added are in the profile's store, the rows of the packets every profile holds from its first start (web3://'s, eth://'s) apart.
      const added = (): Array<[string, string]> => installedRows(userData).filter((entry) => entry.type === 'protocol' && !entry.builtIn).map((entry) => [entry.id, entry.state])

      // ---- 1. the packet's row serves: no provider rates it ----
      check(`nothing is added, and the packet's row serves (${JSON.stringify(added())})`, added().length === 0)
      check(`the packet's row is filed under the code its site pinned (${String(installedIntegrationId(userData, WEB3_DECLARATION.id, WEB3_ORIGIN))})`, installedIntegrationId(userData, WEB3_DECLARATION.id, WEB3_ORIGIN) === packetId)
      const packetRun = await runWith(running, chrome, provider, packetId, `${WEB3_ROW_NAME} from ${WEB3_PACKET_SITE}`, check)

      // ---- 2. the site's copy is added and made the one in use; the provider still rates the packet's row Level 4 and the copy nothing ----
      await startInstall(running, ORIGIN)
      await waitQuestion(running, 90_000)
      await answerQuestion(running, 'Add to browser')
      const replacing = await waitQuestion(running, 90_000)
      await replacing.waitForSelector('.q:not(.arming)')
      check(`it is asked whether to open web3:// addresses with the copy (${(await replacing.textContent('.q'))?.slice(0, 120)})`, ((await replacing.textContent('.q')) ?? '').includes(REPLACE_TITLE))
      await answerQuestion(running, `Keep ${PACKET_NAME}`)
      expect(await waitFor(async () => (await installedOutcomes(running)).length === 1, 90_000), `the install ended with ${JSON.stringify(await installedOutcomes(running))}`).toBe(true)
      const page = await openIntegrations(running, chrome, '/type/protocol')
      await page.getByRole('button', { name: `Make ${TWIN_NAME} the default` }).click()
      await waitQuestion(running)
      await answerQuestion(running, `Open with ${TWIN_NAME}`)
      check(`the copy is the row in use (${JSON.stringify(added())})`, await waitFor(() => JSON.stringify(added()) === JSON.stringify([[TWIN_ROW_ID, 'on']]), 20_000))
      const twinId = installedIntegrationId(userData, WEB3_DECLARATION.id, ORIGIN)
      check(`the copy is filed under an identifier of its own, not the packet row's (${String(twinId)})`, twinId !== undefined && twinId !== packetId)
      if (twinId === undefined) return

      // ---- 3. the same run with the copy serving ----
      const twinRun = await runWith(running, chrome, provider, twinId, `${WEB3_ROW_NAME} from ${SITE}`, check)
      const live = await seam<readonly string[]>(running, 'live')
      check(`the copy's host is the one that answered (${JSON.stringify(live)})`, live.includes(integrationPrincipal(ORIGIN, WEB3_DECLARATION.id) ?? ''))

      // ---- 4. what the person saw of one is what they saw of the other ----
      // The one difference is the name: each row carries the site it was added from.
      const withoutSite = (record: unknown): string => JSON.stringify(record).replaceAll(` from ${SITE}`, '').replaceAll(` from ${WEB3_PACKET_SITE}`, '')
      for (const key of ['unrated', 'level3', 'level4', 'held', 'loadedAsked'] as const) check(`the packet's row and the copy show the same: ${key} (${JSON.stringify(packetRun[key])})`, withoutSite(twinRun[key]) === withoutSite(packetRun[key]), JSON.stringify([packetRun[key], twinRun[key]]))
      check('no native dialog was asked', (await noNativeDialogs(running)).length === 0)
    } finally {
      await provider.close()
    }
  })
}, TEST_TIMEOUT_MS)
