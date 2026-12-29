// A site's first publish on a profile that has never said yes to announcing, from a real page in the real shell, against a fixture that stands in
// for the IPFS node Orivon runs and a second fixture node that stands for a peer. Until the person's first yes the node runs only to add and keep
// content: it was not started to announce. The page that keeps a folder, asks what is announced, and then asks to announce it is told what is true
// at each step: the list is empty or says the folder is held here and announced nowhere, never `unavailable`; a keep raises no question; the
// announce raises the question, and goes through once the node publishes. When the browser cannot do what the page asked, the page reads why.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-publish-announce-first-yes.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { publishSectionWhere, readPublishSection } from './ipfs-publish-report-support.js'
import type { PublishSectionReading } from './ipfs-publish-report-support.js'
import { NOT_ON_NETWORK_WORDS, NO_WAY_WORDS, PAUSED_WORDS } from '../integration/keep-words.js'
import { carOfDag } from '../library/tests/car.test-helpers.js'
import { buildDag } from '../library/tests/dag.test-helpers.js'
import { pageCall } from '../../../../test/app-behaviours/app-behaviour-support.js'
import { createFixtureNetwork, PLAIN_START_FEATURES, PUBLISHING_START_FEATURES, startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { bytesOf, openSite, runCode, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, CodeRun, StepOutcome } from '../../../../test/integrations/code-support.js'
import { seam } from '../../../../test/integrations/channel-support.js'
import { capabilityGrantId } from '../../../main/integrations/capability-grant-id.js'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { IPFS_ADDRESS, IPFS_NODE_DECLARATION_ID } from '../node/declaration.js'
import type { NodeSetting } from '../node-values.js'
import { setNodeSetting } from '../../../../test/web3/ipfs-node-page-support.js'

const CODE = 'IPFS_0_2'
/** The principal of the IPFS package's node page, which holds the grant to ask the router for a port. */
const NODE = integrationPrincipal(originOf({ address: IPFS_ADDRESS }), IPFS_NODE_DECLARATION_ID) ?? ''
const GROUPS = ['read', 'store', 'preview', 'publish', 'address']
const CHUNK = 60_000
const GOOD = { 'index.html': '<!doctype html><title>garden</title><body>tomatoes in May</body>' }
/** What the node advertises when it is started to keep and not to announce, and once it is started to publish. */
const READ_MODE = PLAIN_START_FEATURES
const PUBLISH_MODE = PUBLISHING_START_FEATURES

let app: ElectronApplication
let chrome: Page
let node: Awaited<ReturnType<typeof startFixtureGateway>>
let peer: Awaited<ReturnType<typeof startFixtureGateway>>
let publicGateway: Awaited<ReturnType<typeof startFixtureGateway>>
const servers: AppServer[] = []

beforeAll(async () => {
  const network = createFixtureNetwork()
  node = await startNamedGateway({}, { features: READ_MODE, network })
  peer = await startNamedGateway({}, { network })
  publicGateway = await startNamedGateway({})
  // No relay and no profile seeded: the router's port is the way to be reached, as on a profile nobody has touched.
  const launched = await launchShell({
    env: {
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
      ...ipfsGatewayEnv(publicGateway),
      ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
      ORIVON_TEST_IPFS_NODE: node.url,
      ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500',
      ORIVON_TEST_ROUTER_MAPPING: 'none',
      ORIVON_TEST_IPFS_SETTLE_MS: '0',
      // The node's page starts the stand-in as it starts the real node, so the report says how it was started.
      ORIVON_TEST_IPFS_STARTS: '1'
    }
  })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await Promise.all([node.close(), peer.close(), publicGateway.close()])
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The settings of the node's package, which the spec names as the browser once did: the relay and whether published sites stay announced. */
const NODE_SETTING: Readonly<Record<string, NodeSetting>> = { 'web3.ipfsPublishRelay': 'relay', 'web3.ipfsKeepAnnounced': 'announce' }

const setSetting = async (key: string, value: unknown): Promise<void> => {
  const setting = NODE_SETTING[key]
  if (setting === undefined) throw new Error(`${key} is not a setting of the node's package`)
  expect(await setNodeSetting(app, setting, value), `the node's page takes ${key}`).toBe(true)
}

/** The node's `tcp.router` grant, the person's word that the node's page may ask their router for a port: it is taken back and given back on the package's page, as the rows of Integrations do it. */
let routerGranted = true
const routerGrant = async (on: boolean): Promise<void> => {
  if (on === routerGranted) return
  await seam(app, 'setGrant', NODE, capabilityGrantId('tcp.router'), on)
  routerGranted = on
}

/** What the node's page counted so far, as the report states it (`packages.ipfs`). */
const reading = async (): Promise<PublishSectionReading> => await readPublishSection(app, chrome)

const listed = (before: PublishSectionReading, after: PublishSectionReading, outcome: 'ok' | 'unavailable'): number => (after.lists[outcome] ?? 0) - (before.lists[outcome] ?? 0)

const stepOf = (run: CodeRun): StepOutcome => run.steps[0] as StepOutcome

/** One call of the page's handle, with nothing in front of the person. */
async function callOnce (site: AppServer, view: Page, fn: string, args: unknown[] = []): Promise<StepOutcome> {
  return stepOf(await runCode(site, view, CODE, [{ fn, args }]))
}

/** What the page reads of words the node's page gave for a failed call: the words come under the node's name, cut at 80 characters, and the code is `unavailable` for a refusal made before anything was sent and `timeout` for a write that may have left. */
const saidByNode = (words: string): string => `Orivon's IPFS node: ${words.length > 80 ? `${words.slice(0, 79)}…` : words}`

/** What the page is told, in its code and its words, by one call of its handle that fails: or `answered` when it does not. */
async function toldBy (site: AppServer, view: Page, fn: string, args: unknown[] = []): Promise<{ code: string, message: string } | 'answered'> {
  return await pageCall(site, view, async (name: string, given: unknown[]): Promise<{ code: string, message: string } | 'answered'> => {
    const orivon = (window as unknown as { orivon: { use: (code: string) => Promise<Record<string, (...args: unknown[]) => Promise<unknown>> | null> } }).orivon
    const handle = await orivon.use('IPFS_0_2')
    const call = handle?.[name]
    if (call === undefined) return { code: 'absent', message: '' }
    try {
      await call(...given)
      return 'answered'
    } catch (error) {
      const { code, message } = error as { code: string, message: string }
      return { code, message }
    }
  }, fn, args)
}

/** `provide` of `cid` with the person's Allow on the gate's sheet, which every announce is asked on before the page can answer it: what the page is told after the yes, in its code and its words. */
async function toldAfterYes (site: AppServer, view: Page, cid: string): Promise<{ code: string, message: string } | 'answered'> {
  const told = toldBy(site, view, 'provide', [cid])
  await waitQuestion(app)
  await answerQuestion(app, 'Allow')
  return await told
}

/** A site that keeps `files` in its own space as a folder, and the content id it was answered. */
async function keeps (site: AppServer, view: Page, files: Record<string, string | Uint8Array>): Promise<string> {
  const dag = await buildDag(files)
  const car = carOfDag(dag)
  const chunks: Uint8Array[] = []
  for (let at = 0; at < car.length; at += CHUNK) chunks.push(car.subarray(at, at + CHUNK))
  const id = `folder-${dag.root.toString().slice(-8)}`
  const run = await runCode(site, view, CODE, [
    { fn: 'importBegin', args: [id, car.length] },
    ...chunks.map((chunk) => ({ fn: 'importChunk', args: [id, bytesOf(chunk)] })),
    { fn: 'importEnd', args: [id] }
  ])
  expect(run.steps.at(-1)).toMatchObject({ ok: true, value: { cid: dag.root.toString() } })
  return dag.root.toString()
}

/** The peer's answer for the root block of `cid`: 200 once a node announced it, 404 until then. */
async function peerHas (cid: string): Promise<boolean> {
  return (await fetch(`${peer.url}/ipfs/${cid}?format=raw`)).status === 200
}

it('[app:ipfs-code-published-lists-before-the-first-yes] lists what the site keeps as held here and announced nowhere, with no question, while the node has not been started to publish, and announces after the person\'s yes', async () => {
  const start = await reading()
  const opened = await openSite(app, chrome, 'first-yes', [{ code: CODE, groups: GROUPS }])
  servers.push(opened.site)
  const { site, view } = opened

  // Nothing kept: the list is empty, and what the page learns is that nobody can reach this computer yet.
  expect(await callOnce(site, view, 'published')).toMatchObject({ ok: true, value: { relay: 'none', reachable: false, sites: [] } })

  // A keep is a keep: the node adds, pins and lists without being started to announce, and nothing is asked of the person.
  const cid = await keeps(site, view, GOOD)
  expect(await callOnce(site, view, 'pin', [cid])).toMatchObject({ ok: true, value: { cid } })
  expect(await callOnce(site, view, 'published')).toMatchObject({
    ok: true, value: { relay: 'none', reachable: false, sites: [{ cid, held: 'this-computer', announced: 'no', names: [] }] }
  })
  expect(await questionGone(app)).toBe(true)
  expect(await peerHas(cid)).toBe(false)
  // The page counted both lists as answered (a node not started to publish is no failure of the list), and none as unavailable.
  const before = await publishSectionWhere(app, chrome, (section) => (section.lists['ok'] ?? 0) - (start.lists['ok'] ?? 0) >= 2)
  expect(listed(start, before, 'ok')).toBeGreaterThanOrEqual(2)
  expect(listed(start, before, 'unavailable')).toBe(0)
  expect(before.way.via, 'the node was not started to publish').toBe('none')

  // The announce is where the person is asked. The node is started to publish by that yes: the fixture advertises it from then on.
  const asking = callOnce(site, view, 'provide', [cid])
  const said = await readQuestion(await waitQuestion(app))
  expect(said.title).toBe('Allow this?')
  expect(said.buttons).toEqual(['Not now', 'Allow'])
  node.setFeatures(PUBLISH_MODE)
  await answerQuestion(app, 'Allow')
  expect(await asking).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  expect(await peerHas(cid)).toBe(true)
  expect(await callOnce(site, view, 'published')).toMatchObject({ ok: true, value: { reachable: true, sites: [{ cid, held: 'this-computer', announced: 'yes' }] } })
  const after = await publishSectionWhere(app, chrome, (section) => (section.announces['ok'] ?? 0) - (before.announces['ok'] ?? 0) >= 1 && listed(before, section, 'ok') >= 1)
  expect((after.announces['ok'] ?? 0) - (before.announces['ok'] ?? 0)).toBe(1)
  // The stand-in advertises what it is told to; the report says that the yes had the page start its node again with a way to be reached.
  expect((await publishSectionWhere(app, chrome, (section) => section.way.via !== 'none')).way.via).not.toBe('none')
  expect(listed(before, after, 'ok')).toBeGreaterThanOrEqual(1)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-unavailable-says-why-the-node-cannot] tells the page in words why an announce is refused when announcing is switched off or nothing can reach this computer, and nothing of the node it cannot name', async () => {
  node.setFeatures(PUBLISH_MODE)
  const opened = await openSite(app, chrome, 'says-why', [{ code: CODE, groups: GROUPS }])
  servers.push(opened.site)
  const { site, view } = opened
  const cid = await keeps(site, view, { 'index.html': '<!doctype html><title>says why</title>' })

  await setSetting('web3.ipfsKeepAnnounced', false)
  try {
    expect(await toldAfterYes(site, view, cid)).toEqual({ code: 'unavailable', message: saidByNode(PAUSED_WORDS) })
    expect(await toldBy(site, view, 'keyCreate', ['says-why'])).toEqual({ code: 'unavailable', message: saidByNode(PAUSED_WORDS) })
  } finally {
    await setSetting('web3.ipfsKeepAnnounced', true)
  }

  await routerGrant(false)
  await setSetting('web3.ipfsPublishRelay', '')
  try {
    // The person's yes for this folder was kept at the first leg, so the gate does not ask again and the page is the one that says there is no way.
    expect(await toldBy(site, view, 'provide', [cid])).toEqual({ code: 'unavailable', message: saidByNode(NO_WAY_WORDS) })
    expect(await questionGone(app)).toBe(true)
  } finally {
    await routerGrant(true)
  }

  // A node that cannot fetch what a page asked it to keep fails a write, and a write that fails is told `timeout`, since what was sent may have left and no other provider is handed it; the words are the integration's own, put under its name and cut at 80 characters (docs/architecture/integration-hosting.md).
  const absent = (await buildDag({ 'index.html': '<!doctype html><title>nobody has this</title>' })).root.toString()
  expect(await toldBy(site, view, 'pin', [absent])).toEqual({ code: 'timeout', message: saidByNode(NOT_ON_NETWORK_WORDS) })
  expect(await questionGone(app)).toBe(true)
  expect(await peerHas(cid)).toBe(false)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
