// Publishing a site a page kept on this computer, from a real page in the real shell, against a fixture that stands in for the IPFS node Orivon
// runs and a second fixture node that stands for a peer reached through the relay: a page granted `publish` and `address` imports a folder, asks
// to announce it, the browser asks the person on the sheet every marked call raises ("Allow this?", built from the standard's own words), and only after
// the person's Allow does the node's page announce it. Nothing reaches the peer before that, on a Not now, or for a call the page then refuses (a folder
// another site keeps, text that is no content id, no way to be reached, announcing switched off). A name made for the page points at the folder and the
// peer resolves it. The node's page counts what it answered, and the package's section of the report carries the counts and no content id, key or name.
// Why visitors cannot open a site is the node's standing condition, read on its card in Health. A browser quit and started again on the same profile
// folder asks the node what it holds when the page held something published, and not while the person has switched announcing off; the stand-in
// outlives the browser, so what is proved of a restart is the browser's part.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-publish-announce.test.ts
import { readFileSync } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { unmarshalIPNSRecord } from 'ipns'
import { carOfDag } from '../../../protocols/ipfs/tests/car.test-helpers.js'
import { buildDag } from '../../../protocols/ipfs/tests/dag.test-helpers.js'
import { createFixtureNetwork, PLAIN_START_FEATURES, startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { delay, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { bytesOf, grantCode, openSite, runCode, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, CodeRun, StepOutcome } from '../../../../test/integrations/code-support.js'
import { seam } from '../../../../test/integrations/channel-support.js'
import { capabilityGrantId } from '../../../main/integrations/capability-grant-id.js'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import { TITLE, shortAddress } from '../../../main/standards/confirm-each-call/confirm-sheet.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { IPFS_ADDRESS, IPFS_NODE_DECLARATION_ID } from '../node/declaration.js'
import { reachWords } from '../node/reach-watch.js'
import { NO_WAY_WORDS, PAUSED_WORDS } from '../../../protocols/verifier-host/keep-words.js'
import type { PublishGroup, PublishOutcome } from '../publish-report.js'
import { gained, publishSectionWhere, readPublishSection, readReportText, reachConditionWhere } from './ipfs-publish-report-support.js'
import type { PublishSectionReading } from './ipfs-publish-report-support.js'
import type { NodeSetting } from '../node-values.js'
import { setNodeSetting } from '../../../../test/web3/ipfs-node-page-support.js'
import { registerBareSite } from '../../../../test/integrations/use-support.js'

const CODE = 'IPFS_0_2'
/** The principal of the IPFS package's node page, which holds the grant to ask the router for a port. */
const NODE = integrationPrincipal(originOf({ address: IPFS_ADDRESS }), IPFS_NODE_DECLARATION_ID) ?? ''
const GROUPS = ['read', 'store', 'preview', 'inspect', 'publish', 'address']
const CHUNK = 60_000
const RELAY = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
const GOOD = { 'index.html': '<!doctype html><title>garden</title><body>tomatoes in May</body>', 'style.css': 'body { color: #123 }' }
/** What the gate asks, from the standard's own words: the sheet is made of them and the browser's, never the caller's. */
const MODULE = JSON.parse(readFileSync(new URL('../../../standards/official/ipfs-0-2.json', import.meta.url), 'utf8')) as { title: string, groups: Record<'publish' | 'address', { words: string, learns: string, privacy: string }> }

let app: ElectronApplication
let chrome: Page
let node: Awaited<ReturnType<typeof startFixtureGateway>>
let peer: Awaited<ReturnType<typeof startFixtureGateway>>
let publicGateway: Awaited<ReturnType<typeof startFixtureGateway>>
let network: ReturnType<typeof createFixtureNetwork>
const servers: AppServer[] = []
const FEATURES = 'add,pin,car,provide,ipns,sealed-keys'

/** A profile that starts with the relay set. */
const seedRelay = async (dir: string): Promise<void> => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.ipfsPublishRelay': RELAY } })) }

/** What a launch of the shell is given so that the IPFS node it reaches is `nodeUrl`'s fixture. */
const envFor = (nodeUrl: string): Record<string, string> => ({
  ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
  ...ipfsGatewayEnv(publicGateway),
  ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
  ORIVON_TEST_IPFS_NODE: nodeUrl,
  ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500',
  // A router that opens no port, and a node whose answer about being reached counts at once.
  ORIVON_TEST_ROUTER_MAPPING: 'none',
  ORIVON_TEST_IPFS_SETTLE_MS: '0',
  // The node's page starts the stand-in as it starts the real node, so its look at being reached runs.
  ORIVON_TEST_IPFS_STARTS: '1'
})

beforeAll(async () => {
  network = createFixtureNetwork()
  node = await startNamedGateway({}, { features: FEATURES, network })
  peer = await startNamedGateway({}, { network })
  publicGateway = await startNamedGateway({})
  const launched = await launchShell({ seedProfile: seedRelay, env: envFor(node.url) })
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

/** The settings of the node's package: the relay and whether published sites stay announced. */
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

/** The counts as they stand once they have stopped moving: the page tells the browser every couple of seconds, so a count of an earlier case may still be on its way. */
async function settled (): Promise<PublishSectionReading> {
  let before = await reading()
  for (let attempt = 0; attempt < 6; attempt++) {
    await delay(2_500)
    const now = await reading()
    if (JSON.stringify(now) === JSON.stringify(before)) return now
    before = now
  }
  return before
}

type Expected = Partial<Record<PublishGroup, Partial<Record<PublishOutcome, number>>>>
const sorted = (counts: Record<string, number>): string => JSON.stringify(Object.entries(counts).sort(([a], [b]) => a < b ? -1 : 1))

/** The section once each group named has gained exactly `expected` since `start`; the last reading when it never does, which the caller's assertion then shows. */
async function counted (start: PublishSectionReading, expected: Expected): Promise<PublishSectionReading> {
  return await publishSectionWhere(app, chrome, (section) => (Object.keys(expected) as PublishGroup[]).every((group) => sorted(gained(start, section, group)) === sorted(expected[group] ?? {})))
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

const stepOf = (run: CodeRun, index = 0): StepOutcome => run.steps[index] as StepOutcome

/** One call of the page's handle, with nothing in front of the person; the words a failure carries are read when `words` is asked for. */
async function callOnce (site: AppServer, view: Page, fn: string, args: unknown[] = [], code = CODE, words = false): Promise<StepOutcome> {
  return stepOf(await runCode(site, view, code, [{ fn, args }], words ? { words } : undefined))
}

/** What a page is told when the node's page refuses a call of the publish or address group in words of its own before anything is sent (announcing is off, or visitors have no way in): the page ends the write `unsent`, so it is `unavailable`, with the words under the node's name and cut at 80 characters. */
const saidByNode = (words: string): { ok: false, code: 'unavailable', message: string } => ({ ok: false, code: 'unavailable', message: `Orivon's IPFS node: ${words.length > 80 ? `${words.slice(0, 79)}…` : words}` })

type Said = Awaited<ReturnType<typeof readQuestion>>

/** Calls `fn` and answers the sheet it raises with the button labelled `label`; returns what the sheet said and what the page was told. */
async function callAnswering (site: AppServer, view: Page, fn: string, args: unknown[], label: string, code = CODE, words = false): Promise<{ said: Said, outcome: StepOutcome }> {
  const pending = callOnce(site, view, fn, args, code, words)
  const panel = await waitQuestion(app)
  const said = await readQuestion(panel)
  await answerQuestion(app, label)
  return { said, outcome: await pending }
}

/** What the sheet of a marked call of `group` says of `cid`: the standard's words and the browser's, and nothing the caller wrote. */
function expectGateSheet (said: Said, group: 'publish' | 'address', cid: string): void {
  const words = MODULE.groups[group]
  expect(said.title).toBe(TITLE)
  expect(said.warning).toBe(true)
  expect(said.buttons).toEqual(['Not now', 'Allow'])
  expect(said.message).toContain(`asks to: ${words.words}.`)
  expect(said.message).toContain('may not be possible to take back')
  expect(said.detail).toContain(words.privacy)
  // Before the person allows a publish, the sheet says who may see this computer's network address, and that a relay set does not hide it.
  if (group === 'publish') expect(said.detail).toMatch(/may see this computer's network address, even with a relay you set, which sees every visit/)
  expect(said.facts).toContain(`Standard: ${MODULE.title}`)
  expect(said.facts).toContain(`Address: ${shortAddress(cid)}`)
  expect(said.facts.join('\n')).not.toContain(cid)
  expect(said.facts).toContain(`What the integration learns: ${words.learns}`)
}

/** The site's own page again, once another site has taken the tab. */
async function backTo (site: AppServer): Promise<Page> {
  return await visit(app, chrome, `${site.origin}/`)
}

async function newSite (id: string): Promise<{ site: AppServer, view: Page }> {
  const opened = await openSite(app, chrome, id, [{ code: CODE, groups: GROUPS }])
  servers.push(opened.site)
  return opened
}

it('[app:ipfs-code-publish-after-the-persons-yes] announces a folder the page keeps only after the person\'s Allow on the gate\'s sheet, and nothing before, on Not now, or for a folder another site keeps', async () => {
  const start = await settled()
  const { site, view } = await newSite('announce')
  const cid = await keeps(site, view, GOOD)
  expect(await peerHas(cid)).toBe(false)

  // The page learns that a relay is set and that the folder is held here and announced nowhere.
  expect(stepOf(await runCode(site, view, CODE, [{ fn: 'published' }]))).toMatchObject({
    ok: true, value: { relay: 'set', reachable: true, sites: [{ cid, held: 'this-computer', announced: 'no', names: [] }] }
  })

  // The sheet names the site, the standard, the folder in its short form and what the integration learns, and says it may not be taken back; nothing has reached the peer while it is up.
  const asking = callOnce(site, view, 'provide', [cid])
  const said = await readQuestion(await waitQuestion(app))
  expectGateSheet(said, 'publish', cid)
  expect(await peerHas(cid)).toBe(false)
  await answerQuestion(app, 'Allow')
  expect(await asking).toMatchObject({ ok: true, value: { verdict: 'ok', blocks: expect.any(Number), bytes: expect.any(Number) } })
  expect(await peerHas(cid)).toBe(true)

  // The answer is kept for this site and this folder: announcing it again raises no sheet. The list says it is announced.
  expect(await callOnce(site, view, 'provide', [cid])).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  expect(await questionGone(app)).toBe(true)
  expect(await callOnce(site, view, 'published')).toMatchObject({ ok: true, value: { sites: [{ cid, announced: 'yes' }] } })

  // Stopping the announce takes the folder off the peer; it asks nothing of the person, and stopping what is not announced says so.
  expect(await callOnce(site, view, 'unprovide', [cid])).toEqual({ ok: true, value: true })
  expect(await peerHas(cid)).toBe(false)
  expect(await callOnce(site, view, 'unprovide', [cid])).toEqual({ ok: true, value: false })
  expect(await questionGone(app)).toBe(true)
  // The yes was for this site and this folder, so announcing it again goes through with no sheet.
  expect(await callOnce(site, view, 'provide', [cid])).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  expect(await questionGone(app)).toBe(true)
  expect(await peerHas(cid)).toBe(true)
  expect(await callOnce(site, view, 'unprovide', [cid])).toEqual({ ok: true, value: true })

  // A Not now announces nothing and is answered as the standard says; it is not kept, so the next ask is a question again.
  const second = await keeps(site, view, { 'index.html': '<!doctype html><title>second</title>' })
  const declined = await callAnswering(site, view, 'provide', [second], 'Not now')
  expect(declined.outcome).toEqual({ ok: true, value: { verdict: 'declined' } })
  expect(await peerHas(second)).toBe(false)
  expect((await callAnswering(site, view, 'provide', [second], 'Not now')).outcome).toEqual({ ok: true, value: { verdict: 'declined' } })
  expect(await peerHas(second)).toBe(false)

  // Another site is asked too, as every site is for every folder, and its Allow lets the call reach a page that finds the folder is not its own: as unknown as one never imported.
  const other = await newSite('announce-other')
  expect((await callAnswering(other.site, other.view, 'provide', [cid], 'Allow')).outcome).toEqual({ ok: false, code: 'invalid' })
  expect(await callOnce(other.site, other.view, 'unprovide', [cid])).toEqual({ ok: true, value: false })
  expect(await questionGone(app)).toBe(true)
  expect(await peerHas(cid)).toBe(false)

  // Text that is no content id is refused as it is for a folder never kept.
  expect((await callAnswering(site, await backTo(site), 'provide', ['not a content id'], 'Allow')).outcome).toEqual({ ok: false, code: 'invalid' })

  // Counts and fixed words only: what the report would say, with no content id, key or name in it. A Not now never reaches the page, so it is counted nowhere.
  const counts = await counted(start, { announces: { ok: 3, invalid: 2 }, withdrawals: { ok: 2, 'not-announced': 2 } })
  expect(gained(start, counts, 'announces')).toEqual({ ok: 3, invalid: 2 })
  expect(gained(start, counts, 'withdrawals')).toEqual({ ok: 2, 'not-announced': 2 })
  expect(JSON.stringify(counts)).not.toMatch(/bafy|bafk|k51|93\.184/)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-address-names-own-folder] makes a key for the page, names a folder with it after the gate\'s yes, and lets a peer resolve the name to that folder, for that page alone', async () => {
  const start = await settled()
  const { site, view } = await newSite('address')
  const cid = await keeps(site, view, GOOD)

  const made = await callOnce(site, view, 'keyCreate', ['my-site'])
  expect(made).toMatchObject({ ok: true, value: { label: 'my-site', name: expect.stringMatching(/^k[0-9a-z]{40,80}$/) } })
  const name = ((made as { value: { name: string } }).value).name
  expect(await callOnce(site, view, 'keyCreate', ['my-site'])).toMatchObject({ ok: true, value: { label: 'my-site', name } })
  expect(await callOnce(site, view, 'keyCreate', ['a label with spaces'])).toEqual({ ok: false, code: 'invalid' })
  expect(await questionGone(app)).toBe(true)

  // Naming a folder is a call of its own group: the sheet says what the address group does, and Not now names nothing.
  const refused = await callAnswering(site, view, 'namePublish', ['my-site', cid], 'Not now')
  expectGateSheet(refused.said, 'address', cid)
  expect(refused.outcome).toEqual({ ok: true, value: { verdict: 'declined' } })
  expect((await fetch(`${peer.url}/ipns/${name}?format=ipns-record`)).status).toBe(404)

  const named = await callAnswering(site, view, 'namePublish', ['my-site', cid], 'Allow')
  expectGateSheet(named.said, 'address', cid)
  expect(named.outcome).toMatchObject({ ok: true, value: { verdict: 'ok', name, sequence: 1, peers: expect.any(Number) } })

  // The peer resolves the name to the folder, from a record signed by the key the browser holds.
  const resolved = await fetch(`${peer.url}/ipns/${name}?format=ipns-record`)
  expect(resolved.status).toBe(200)
  expect(unmarshalIPNSRecord(new Uint8Array(await resolved.arrayBuffer())).value).toBe(`/ipfs/${cid}`)
  expect(await callOnce(site, view, 'published')).toMatchObject({ ok: true, value: { sites: [{ cid, names: [name] }] } })

  // The key and the folder are the page's own: another site cannot name with this key, nor name a folder it does not keep. Each is asked, and the page then refuses it.
  const other = await newSite('address-other')
  expect((await callAnswering(other.site, other.view, 'namePublish', ['my-site', cid], 'Allow')).outcome).toEqual({ ok: false, code: 'invalid' })
  const otherCid = await keeps(other.site, other.view, { 'index.html': '<!doctype html><title>other</title>' })
  await callOnce(other.site, other.view, 'keyCreate', ['my-site'])
  // The person's yes for this folder was kept when the page was first asked, so the gate does not ask again and the page refuses it as it did.
  expect(await callOnce(other.site, other.view, 'namePublish', ['my-site', cid])).toEqual({ ok: false, code: 'invalid' })
  expect((await callAnswering(site, await backTo(site), 'namePublish', ['my-site', otherCid], 'Allow')).outcome).toEqual({ ok: false, code: 'invalid' })
  expect(await questionGone(app)).toBe(true)

  const counts = await counted(start, { keys: { ok: 3, invalid: 1 }, names: { ok: 1, invalid: 3 } })
  expect(gained(start, counts, 'keys')).toEqual({ ok: 3, invalid: 1 })
  expect(gained(start, counts, 'names')).toEqual({ ok: 1, invalid: 3 })
  expect(JSON.stringify(counts)).not.toMatch(/bafy|bafk|k51|my-site/)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-publish-after-the-persons-yes] is told in the node\'s own words that nothing can reach this computer, and announces nothing, while neither a relay nor the router\'s port is a way to be reached, and the page can learn why: a key needs no way, naming a folder that is not announced does', async () => {
  const start = await settled()
  const { site, view } = await newSite('announce-no-way')
  const cid = await keeps(site, view, { 'index.html': '<!doctype html><title>no way</title>' })
  await setSetting('web3.ipfsPublishRelay', '')
  await routerGrant(false)
  try {
    // The person is asked first, as for every marked call; the page then says there is no way for visitors to reach this computer.
    expect((await callAnswering(site, view, 'provide', [cid], 'Allow', CODE, true)).outcome).toEqual(saidByNode(NO_WAY_WORDS))
    expect(await callOnce(site, view, 'keyCreate', ['no-way'])).toMatchObject({ ok: true, value: { label: 'no-way', name: expect.stringMatching(/^k[0-9a-z]{40,80}$/) } })
    expect((await callAnswering(site, view, 'namePublish', ['no-way', cid], 'Allow', CODE, true)).outcome).toEqual(saidByNode(NO_WAY_WORDS))
    expect(await questionGone(app)).toBe(true)
    expect(await peerHas(cid)).toBe(false)
    expect(await callOnce(site, view, 'published')).toMatchObject({ ok: true, value: { relay: 'none', reachable: false, reach: 'unreachable', reason: 'no-port-mapping', sites: [{ cid, held: 'this-computer', announced: 'no' }] } })
    const counts = await counted(start, { announces: { 'no-way': 1 }, keys: { ok: 1 }, names: { 'no-way': 1 } })
    expect(gained(start, counts, 'announces')).toEqual({ 'no-way': 1 })
    expect(gained(start, counts, 'keys')).toEqual({ ok: 1 })
    expect(gained(start, counts, 'names')).toEqual({ 'no-way': 1 })
    expect(JSON.stringify(counts)).not.toMatch(/93\.184|12D3Koo/)
    const reached = await publishSectionWhere(app, chrome, (section) => section.reach === 'unreachable')
    expect(reached).toMatchObject({ reach: 'unreachable', reason: 'no-port-mapping' })
  } finally {
    await setSetting('web3.ipfsPublishRelay', RELAY)
    await routerGrant(true)
    // Whatever the case announced is taken off the node, so the cases after it start from a node that announces nothing.
    await callOnce(site, view, 'unprovide', [cid])
  }
  expect(await callOnce(site, view, 'published')).toMatchObject({ ok: true, value: { relay: 'set' } })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-address-names-own-folder] makes a key before the person\'s first yes, with no way to be reached and a node that was not started to announce, and names a folder after the yes once there is a way', async () => {
  const start = await settled()
  const { site, view } = await newSite('keys-before-the-yes')
  const cid = await keeps(site, view, { 'index.html': '<!doctype html><title>before the yes</title>' })
  // The node as it runs until the person says yes: its keys and its puts answer, and nothing announces.
  node.setFeatures(PLAIN_START_FEATURES)
  await setSetting('web3.ipfsPublishRelay', '')
  await routerGrant(false)
  try {
    const made = await callOnce(site, view, 'keyCreate', ['early'])
    expect(made).toMatchObject({ ok: true, value: { label: 'early', name: expect.stringMatching(/^k[0-9a-z]{40,80}$/) } })
    const name = ((made as { value: { name: string } }).value).name
    expect(await callOnce(site, view, 'keyCreate', ['early'])).toMatchObject({ ok: true, value: { label: 'early', name } })
    // A folder that is not announced needs a way to be named, and none is set: the person is asked, says Allow, and nothing is put.
    expect((await callAnswering(site, view, 'namePublish', ['early', cid], 'Allow', CODE, true)).outcome).toEqual(saidByNode(NO_WAY_WORDS))
    expect(await questionGone(app)).toBe(true)
    expect((await fetch(`${peer.url}/ipns/${name}?format=ipns-record`)).status).toBe(404)

    // With the router's port as a way, the same call goes through on the yes the person gave for this folder, and names it.
    await routerGrant(true)
    const named = await callOnce(site, view, 'namePublish', ['early', cid])
    expect(named).toMatchObject({ ok: true, value: { verdict: 'ok', name, sequence: 1 } })
    expect(await questionGone(app)).toBe(true)
    // IPFS_0_2's result is what it was: it has no put. The node was asked to answer early all the same.
    expect(named).not.toHaveProperty('value.put')
    expect(node.publishes.at(-1)).toEqual({ name, background: true })
    const resolved = await fetch(`${peer.url}/ipns/${name}?format=ipns-record`)
    expect(resolved.status).toBe(200)
    expect(unmarshalIPNSRecord(new Uint8Array(await resolved.arrayBuffer())).value).toBe(`/ipfs/${cid}`)
    // IPFS_0_3 tells how far the put got: the node answered once its record was signed and kept and a first peer took it. Its calls are asked for on their own.
    await grantCode(app, site.origin, 'IPFS_0_3', GROUPS)
    expect((await callAnswering(site, view, 'namePublish', ['early', cid], 'Allow', 'IPFS_0_3')).outcome).toMatchObject({ ok: true, value: { verdict: 'ok', name, sequence: 2, put: 'done' } })
    expect(node.publishes.at(-1)).toEqual({ name, background: true })

    const counts = await counted(start, { keys: { ok: 2 }, names: { 'no-way': 1, ok: 2 } })
    expect(gained(start, counts, 'keys')).toEqual({ ok: 2 })
    expect(gained(start, counts, 'names')).toEqual({ 'no-way': 1, ok: 2 })
    expect(JSON.stringify(counts)).not.toMatch(/bafy|bafk|k51|early/)
  } finally {
    node.setFeatures(FEATURES)
    await setSetting('web3.ipfsPublishRelay', RELAY)
    await routerGrant(true)
  }
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-publish-reach] publishes with no relay at all, once the router\'s port is the way: the announce goes through after the yes on the standard\'s own words, and the page is told direct', async () => {
  const start = await settled()
  const { site, view } = await newSite('announce-port-only')
  const cid = await keeps(site, view, { 'index.html': '<!doctype html><title>port only</title>' })
  await setSetting('web3.ipfsPublishRelay', '')
  try {
    const asked = await callAnswering(site, view, 'provide', [cid], 'Allow')
    expectGateSheet(asked.said, 'publish', cid)
    expect(asked.outcome).toMatchObject({ ok: true, value: { verdict: 'ok' } })
    expect(await peerHas(cid)).toBe(true)
    expect(await callOnce(site, view, 'published')).toMatchObject({ ok: true, value: { relay: 'none', reachable: true, reach: 'direct', sites: [{ cid, held: 'this-computer' }] } })
    const counts = await publishSectionWhere(app, chrome, (section) => section.reach === 'direct' && (section.announces['ok'] ?? 0) - (start.announces['ok'] ?? 0) >= 1)
    expect(gained(start, counts, 'announces')).toEqual({ ok: 1 })
    expect(counts).toMatchObject({ reach: 'direct', reason: 'none' })
    await callOnce(site, view, 'unprovide', [cid])
  } finally {
    await setSetting('web3.ipfsPublishRelay', RELAY)
  }
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-publish-reach] says relay when only the relay the person named reaches the computer, and tells the page the node can not be reached when nothing does', async () => {
  const { site, view } = await newSite('announce-reach-words')
  const cid = await keeps(site, view, { 'index.html': '<!doctype html><title>reach words</title>' })
  expect(await callOnce(site, view, 'published')).toMatchObject({ ok: true, value: { relay: 'set', reachable: true, reach: 'relay' } })
  node.setReachable(false)
  try {
    const down = await callOnce(site, view, 'published')
    expect(down).toMatchObject({ ok: true, value: { relay: 'set', reachable: false, reach: 'unreachable', reason: 'no-port-mapping' } })
    await setSetting('web3.ipfsKeepAnnounced', false)
    const off = await callOnce(site, view, 'published')
    expect(off).toMatchObject({ ok: true, value: { relay: 'none', reachable: false, reach: 'off' } })
    expect(JSON.stringify(off)).not.toContain('"reason"')
  } finally {
    await setSetting('web3.ipfsKeepAnnounced', true)
    node.setReachable(true)
  }
  expect(cid.length).toBeGreaterThan(10)
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-publish-reach] states once, on the node\'s card in Health and in one line, that visitors cannot open the site and why, when the router opened no port and the node has run long enough, and takes it back when nothing is announced', async () => {
  const { site, view } = await newSite('announce-unreachable')
  // A node that holds a name is one visitors must reach, so the names the cases before this one made are gone from it: it holds only what this case announces.
  node.forgetKeys()
  const cid = await keeps(site, view, { 'index.html': '<!doctype html><title>unreachable</title>' })
  await setSetting('web3.ipfsPublishRelay', '')
  node.setReachable(false)
  try {
    // The call itself is answered ok: the node holds the announce until it can be reached.
    expect((await callAnswering(site, view, 'provide', [cid], 'Allow')).outcome).toMatchObject({ ok: true, value: { verdict: 'ok' } })
    const said = await reachConditionWhere(app, chrome, (words) => words?.includes(reachWords('no-port-mapping')) === true)
    expect(said, 'the node\'s card says why nobody can open the site').toContain(reachWords('no-port-mapping'))
    expect((said ?? '').split(reachWords('no-port-mapping'))).toHaveLength(2)
    expect(await publishSectionWhere(app, chrome, (section) => section.reach === 'unreachable')).toMatchObject({ reach: 'unreachable', reason: 'no-port-mapping' })
    expect(await questionGone(app)).toBe(true)
    // Nothing is announced any more: the statement is taken back.
    await callOnce(site, view, 'unprovide', [cid])
    expect((await reachConditionWhere(app, chrome, (words) => words?.includes('Visitors cannot open') !== true)) ?? '').not.toContain('Visitors cannot open')
  } finally {
    await setSetting('web3.ipfsPublishRelay', RELAY)
    node.setReachable(true)
  }
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:publish-punches-when-no-port-is-mapped] says punch once the node has opened a hole, and the page reads punch with no reason', async () => {
  const start = await settled()
  const { site, view } = await newSite('announce-punched')
  const cid = await keeps(site, view, { 'index.html': '<!doctype html><title>punched</title>' })
  await setSetting('web3.ipfsPublishRelay', '')
  node.setPunch('ready', { relaysKnown: 9, relaysHeld: 2, punched: 1, failed: 3 })
  try {
    const asked = await callAnswering(site, view, 'provide', [cid], 'Allow')
    expectGateSheet(asked.said, 'publish', cid)
    expect(asked.outcome).toMatchObject({ ok: true, value: { verdict: 'ok' } })
    const published = await callOnce(site, view, 'published')
    expect(published).toMatchObject({ ok: true, value: { relay: 'none', reachable: true, reach: 'punch', sites: [{ cid, held: 'this-computer' }] } })
    expect(JSON.stringify(published)).not.toContain('"reason"')
    const section = await publishSectionWhere(app, chrome, (now) => now.reach === 'punch')
    expect(section).toMatchObject({ reach: 'punch', reason: 'none' })
    expect(gained(start, section, 'announces')).toEqual({ ok: 1 })
    expect(JSON.stringify(section)).not.toMatch(/12D3Koo|\d+\.\d+\.\d+\.\d+/)
    await callOnce(site, view, 'unprovide', [cid])
  } finally {
    node.setPunch('off')
    await setSetting('web3.ipfsPublishRelay', RELAY)
  }
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:publish-punches-when-no-port-is-mapped] states, in fixed words that name the reason, why no hole could be punched, and reads punch again when the node opens one with nothing restarted', async () => {
  const { site, view } = await newSite('announce-not-punched')
  // The names the cases before this one made are gone from the node: it holds only what this case announces.
  node.forgetKeys()
  const cid = await keeps(site, view, { 'index.html': '<!doctype html><title>not punched</title>' })
  await setSetting('web3.ipfsPublishRelay', '')
  node.setReachable(false)
  try {
    let asked = false
    for (const punch of ['no-public-relay', 'symmetric-nat'] as const) {
      node.setPunch(punch, { relaysKnown: 0, failed: 5 })
      // The first announce is asked about; the yes is kept for the folder, so the next goes through unasked.
      const announced = asked ? await callOnce(site, view, 'provide', [cid]) : (await callAnswering(site, view, 'provide', [cid], 'Allow')).outcome
      asked = true
      expect(announced).toMatchObject({ ok: true, value: { verdict: 'ok' } })
      const said = await reachConditionWhere(app, chrome, (words) => words?.includes(reachWords(punch)) === true)
      expect(said, punch).toContain(reachWords(punch))
      expect(await callOnce(site, view, 'published')).toMatchObject({ ok: true, value: { reachable: false, reach: 'unreachable', reason: punch } })
      expect(await publishSectionWhere(app, chrome, (section) => section.reason === punch)).toMatchObject({ reach: 'unreachable', reason: punch })
      await callOnce(site, view, 'unprovide', [cid])
      expect((await reachConditionWhere(app, chrome, (words) => words?.includes('Visitors cannot open') !== true)) ?? '', punch).not.toContain('Visitors cannot open')
    }
    // A relay answers after all: the same call reads punch, and nothing was started again.
    node.setReachable(true)
    node.setPunch('ready', { relaysKnown: 4, relaysHeld: 1, punched: 1 })
    expect(await callOnce(site, view, 'published')).toMatchObject({ ok: true, value: { reachable: true, reach: 'punch' } })
    node.setPunch('checking')
    const checking = await callOnce(site, view, 'published')
    expect(checking).toMatchObject({ ok: true, value: { reach: 'checking' } })
    expect(JSON.stringify(checking)).not.toContain('"reason"')
  } finally {
    node.setPunch('off')
    node.setReachable(true)
    await setSetting('web3.ipfsPublishRelay', RELAY)
  }
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-publish-pauses-with-the-switch] is told in the node\'s own words that announcing is off, and announces nothing, while the person has switched it off, keeps what was published, and resumes when it is switched on', async () => {
  const start = await settled()
  const { site, view } = await newSite('announce-switch-off')
  const cid = await keeps(site, view, { 'index.html': '<!doctype html><title>switch</title>' })
  await setSetting('web3.ipfsKeepAnnounced', false)
  try {
    // A marked call is asked about before the page can say it is paused: the person answers, and the page then refuses; nothing is announced or named.
    expect((await callAnswering(site, view, 'provide', [cid], 'Allow', CODE, true)).outcome).toEqual(saidByNode(PAUSED_WORDS))
    expect(await callOnce(site, view, 'keyCreate', ['night-garden'], CODE, true)).toEqual(saidByNode(PAUSED_WORDS))
    expect((await callAnswering(site, view, 'namePublish', ['night-garden', cid], 'Allow', CODE, true)).outcome).toEqual(saidByNode(PAUSED_WORDS))
    expect(await questionGone(app)).toBe(true)
    expect(await peerHas(cid)).toBe(false)
    expect(await callOnce(site, view, 'published')).toMatchObject({ ok: true, value: { relay: 'none', reachable: false, reach: 'off', sites: [{ cid, held: 'this-computer', announced: 'no' }] } })
    const counts = await counted(start, { announces: { paused: 1 }, keys: { paused: 1 }, names: { paused: 1 } })
    expect(gained(start, counts, 'announces')).toEqual({ paused: 1 })
    expect(gained(start, counts, 'keys')).toEqual({ paused: 1 })
    expect(gained(start, counts, 'names')).toEqual({ paused: 1 })
    expect(JSON.stringify(counts)).not.toMatch(/bafy|bafk|k51|night-garden/)
  } finally {
    await setSetting('web3.ipfsKeepAnnounced', true)
  }
  expect(await callOnce(site, view, 'published')).toMatchObject({ ok: true, value: { relay: 'set', sites: [{ cid, held: 'this-computer' }] } })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

/** How long a browser started again is given to ask the node what it holds. */
const RESUME_BOUND_MS = 60_000
/** Long enough after a start for a node nobody should ask about what it published to have been asked, if the browser were going to. */
const QUIET_MS = 20_000
/** The routes of the node that say what it announces and names: a browser that holds nothing published asks none of them. */
const PUBLISHING_ROUTES = /^\/orivon\/(publishing|provided|provide|ipns)/

type FixtureNode = Awaited<ReturnType<typeof startFixtureGateway>>

async function filesUnder (dir: string): Promise<string[]> {
  const found: string[] = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) found.push(...await filesUnder(join(dir, entry.name)))
    else if (entry.isFile()) found.push(join(dir, entry.name))
  }
  return found
}

/**
 * The files of the profile folder, as paths inside it, whose bytes hold any of `needles` as UTF-8 or UTF-16 text. A file that is a script this suite
 * served to the page (the calls it made carry the content id and the label as arguments, and the browser's own cache keeps the script) is the suite's, not the browser's.
 */
async function filesHolding (dir: string, needles: readonly string[]): Promise<string[]> {
  const found: string[] = []
  for (const path of await filesUnder(dir)) {
    const bytes = await readFile(path).catch(() => undefined)
    if (bytes === undefined || bytes.includes('__orivonAsPage')) continue
    if (needles.some((needle) => bytes.includes(needle) || bytes.includes(Buffer.from(needle, 'utf16le')))) found.push(relative(dir, path))
  }
  return found
}

/** The browser quit and started again on the same profile folder, with `nodeUrl` still the node it reaches; nothing is opened in it. Returns the folder. */
async function restart (nodeUrl: string): Promise<string> {
  const profile = profileDirOf(app)
  if (profile === undefined) throw new Error('the launcher did not report a profile directory')
  await closeElectron(app, { keepProfile: true })
  const launched = await launchShell({ reuseProfile: profile, env: envFor(nodeUrl) })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  return profile
}

/** A site's own page in the browser started again: a grant lives for one launch, so it is registered and granted as it was before the page is opened. */
async function reopen (site: AppServer, id: string): Promise<Page> {
  await registerBareSite(app, site.origin, id)
  await grantCode(app, site.origin, CODE, GROUPS)
  return await visit(app, chrome, `${site.origin}/`)
}

describe('a browser quit and started again on the same profile folder', () => {
  let first: { app: ElectronApplication, chrome: Page }
  let kept: FixtureNode
  let site: AppServer
  let cid = ''
  let name = ''
  let profile = ''

  // Its own browser and its own node, so that what the node holds is only what these cases publish.
  beforeAll(async () => {
    first = { app, chrome }
    kept = await startNamedGateway({}, { features: FEATURES, network })
    const launched = await launchShell({ seedProfile: seedRelay, env: envFor(kept.url) })
    app = launched.app
    chrome = launched.chrome
    await stubNativeDialogs(app)
    expect(await verifierListening(app)).toBe(true)
    profile = profileDirOf(app) ?? ''
  }, 120_000)

  afterAll(async () => {
    await closeElectron(app)
    app = first.app
    chrome = first.chrome
    await kept.close()
  })

  it('[app:ipfs-code-publish-pauses-with-the-switch] asks the node what it holds for what it published, announces and names nothing by itself, keeps nothing of it in the profile folder, and lists it again', async () => {
    const opened = await newSite('restart')
    site = opened.site
    cid = await keeps(site, opened.view, { 'index.html': '<!doctype html><title>restart</title><body>a folder that outlives the browser</body>' })

    // Announced and named: the node holds a root and a name.
    const made = await callOnce(site, opened.view, 'keyCreate', ['night-garden'])
    expect(made).toMatchObject({ ok: true, value: { label: 'night-garden', name: expect.any(String) } })
    name = ((made as { value: { name: string } }).value).name
    const view = opened.view
    expect((await callAnswering(site, view, 'provide', [cid], 'Allow')).outcome).toMatchObject({ ok: true, value: { verdict: 'ok' } })
    expect((await callAnswering(site, view, 'namePublish', ['night-garden', cid], 'Allow')).outcome).toMatchObject({ ok: true, value: { verdict: 'ok', name } })

    // Quit, and start again: no page is opened, nothing asks, and the node is asked what it holds, as the first start of the node's own republishing.
    const before = { calls: kept.calls.length, publishing: kept.countOf('/orivon/publishing'), health: kept.countOf('/health') }
    expect(await restart(kept.url)).toBe(profile)
    expect(await waitFor(() => kept.countOf('/orivon/publishing') > before.publishing, RESUME_BOUND_MS)).toBe(true)
    expect(kept.countOf('/health')).toBeGreaterThan(before.health)
    const since = kept.calls.slice(before.calls)
    expect(since.filter((call) => call.path === '/orivon/publishing')).toEqual(expect.arrayContaining([{ method: 'GET', path: '/orivon/publishing', partition: undefined, keys: undefined }]))
    // Asking what the node holds is all the browser does by itself: nothing is announced, named or put.
    expect(since.filter((call) => call.method !== 'GET')).toEqual([])
    expect(await questionGone(app)).toBe(true)

    // The report says nothing of the folder, a key label or a name, and not the relay.
    const text = await readReportText(app, chrome)
    for (const secret of [cid, name, 'night-garden', '93.184.216.34', '12D3Koo']) expect(text, secret).not.toContain(secret)

    // What the site published is still what the node holds, and the site is told so.
    const again = await reopen(site, 'restart')
    expect(await callOnce(site, again, 'published')).toMatchObject({ ok: true, value: { relay: 'set', sites: [{ cid, held: 'this-computer', announced: 'yes', names: [name] }] } })
    expect(await peerHas(cid)).toBe(true)

    // The browser keeps no copy of the content id, the name or the label: they live in the node, whose keys are proved sealed by the real node's own test.
    expect(await filesHolding(profile, [cid, name, 'night-garden'])).toEqual([])
    expect(await noNativeDialogs(app)).toEqual([])
  }, 6 * QA_TEST_TIMEOUT_MS)

  it('[app:ipfs-code-publish-pauses-with-the-switch] asks nothing about what it published while announcing is switched off, and holds the node again then with nothing forgotten', async () => {
    // Switched off with the node holding a root and a name.
    await setSetting('web3.ipfsKeepAnnounced', false)

    // Quit and start again: the node is asked nothing of what it announces or names, not even after the time it takes to be asked when announcing is on.
    const before = kept.calls.length
    expect(await restart(kept.url)).toBe(profile)
    await delay(QUIET_MS)
    expect(kept.calls.slice(before).filter((call) => PUBLISHING_ROUTES.test(call.path))).toEqual([])
    expect(kept.calls.slice(before).filter((call) => call.method !== 'GET')).toEqual([])

    // Switched on again: the node is asked what it holds, and what the site published is listed as before. The page started the stand-in when it started, as it starts the real node.
    const asked = kept.countOf('/orivon/publishing')
    await setSetting('web3.ipfsKeepAnnounced', true)
    expect(await waitFor(() => kept.countOf('/orivon/publishing') > asked, RESUME_BOUND_MS)).toBe(true)
    const again = await reopen(site, 'restart')
    expect(await callOnce(site, again, 'published')).toMatchObject({ ok: true, value: { relay: 'set', sites: [{ cid, held: 'this-computer', announced: 'yes', names: [name] }] } })
    expect(await peerHas(cid)).toBe(true)
    expect(await noNativeDialogs(app)).toEqual([])
  }, 6 * QA_TEST_TIMEOUT_MS)
})
