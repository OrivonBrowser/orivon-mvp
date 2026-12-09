// Publishing a site a page kept on this computer, from a real page in the real shell, against a fixture that stands in for the IPFS node Orivon
// runs and a second fixture node that stands for a peer reached through the relay: a page granted `publish` and `address` imports a folder, asks
// to announce it and the browser checks it, asks the person, and only then lets the node announce. Nothing reaches the peer before the person
// says yes, on a Not now, for a folder with a secret in it, for a folder another site keeps, for a call that ended or with no relay set. A name
// made for the page points at the folder and the peer resolves it. The counts reach the report and carry no content id, key or name. A browser
// quit and started again on the same profile folder starts the node by itself when it held something published, and not while the person has
// switched announcing off; the stand-in outlives the browser, so what is proved of a restart is the browser's part.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-publish-announce.test.ts
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { unmarshalIPNSRecord } from 'ipns'
import { FAKE_SECRETS } from '../../../main/publish-scan/tests/fixtures.test-helpers.js'
import { RESUME_DELAY_MS } from '../../../main/announce/publishing-hold.js'
import type { KeepingReading } from '../../../main/announce/publishing-hold.js'
import type { AnnouncingReading } from '../../../main/announce/stats.js'
import { carOfDag } from '../../../protocols/ipfs/tests/car.test-helpers.js'
import { buildDag } from '../../../protocols/ipfs/tests/dag.test-helpers.js'
import { createFixtureNetwork, PLAIN_START_FEATURES, startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { runCommand } from '../../../../test/support/auth-support.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, pressQuestionLink, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { activeTabInfo, delay, findViewShowing, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { bytesOf, grantCode, openSite, runCode, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, CodeRun, StepOutcome } from '../../../../test/integrations/code-support.js'
import { seam } from '../../../../test/integrations/channel-support.js'
import { capabilityGrantId } from '../../../main/integrations/capability-grant-id.js'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { IPFS_ADDRESS, IPFS_NODE_DECLARATION_ID } from '../node/declaration.js'
import type { NodeSetting } from '../../../main/announce/node-settings-hook.js'
import { setNodeSetting } from '../../../../test/web3/ipfs-node-page-support.js'
import { registerBareSite } from '../../../../test/integrations/use-support.js'

const CODE = 'IPFS_0_2'
/** The principal of the IPFS package's node page, which holds the grant to ask the router for a port. */
const NODE = integrationPrincipal(originOf({ address: IPFS_ADDRESS }), IPFS_NODE_DECLARATION_ID) ?? ''
const GROUPS = ['read', 'store', 'preview', 'inspect', 'publish', 'address']
const CHUNK = 60_000
const RELAY = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
const GOOD = { 'index.html': '<!doctype html><title>garden</title><body>tomatoes in May</body>', 'style.css': 'body { color: #123 }' }
const SECRET = { 'index.html': '<!doctype html><title>garden</title>', 'app/config.js': `export const token = "${FAKE_SECRETS['github'] ?? ''}"\n` }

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
  ORIVON_TEST_IPFS_SETTLE_MS: '0'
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

async function reading (): Promise<AnnouncingReading> {
  return await app.evaluate(() => (globalThis as unknown as { __orivonDevAnnouncer: { stats: { reading: () => unknown } } }).__orivonDevAnnouncer.stats.reading()) as AnnouncingReading
}

/** What each counter of `group` gained between two readings, for the keys named. */
function gained (before: AnnouncingReading, after: AnnouncingReading, group: 'announces' | 'withdrawals' | 'keys' | 'names' | 'verdicts' | 'sheet'): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [key, count] of Object.entries(after[group])) if (count !== (before[group][key] ?? 0)) out[key] = count - (before[group][key] ?? 0)
  return out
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

/** One call of the page's handle, with nothing in front of the person. */
async function callOnce (site: AppServer, view: Page, fn: string, args: unknown[] = []): Promise<StepOutcome> {
  return stepOf(await runCode(site, view, CODE, [{ fn, args }]))
}

/** Calls `fn` and answers the sheet it raises with the button labelled `label`; returns what the sheet said and what the page was told. */
async function callAnswering (site: AppServer, view: Page, fn: string, args: unknown[], label: string): Promise<{ said: Awaited<ReturnType<typeof readQuestion>>, outcome: StepOutcome }> {
  const pending = callOnce(site, view, fn, args)
  const panel = await waitQuestion(app)
  const said = await readQuestion(panel)
  await answerQuestion(app, label)
  return { said, outcome: await pending }
}

/** Waits for the question panel to show the sheet titled `title`, which may take the place of another one that is closing. */
async function questionTitled (title: string): Promise<Awaited<ReturnType<typeof readQuestion>>> {
  let said: Awaited<ReturnType<typeof readQuestion>> | undefined
  expect(await waitFor(async () => {
    try {
      said = await readQuestion(await waitQuestion(app, 2_000))
      return said.title === title
    } catch {
      return false
    }
  })).toBe(true)
  return said as Awaited<ReturnType<typeof readQuestion>>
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

it('[app:ipfs-code-publish-after-the-persons-yes] announces a folder the page keeps only after the check and the person\'s yes, and nothing before, on Not now, or for a folder another site keeps', async () => {
  const start = await reading()
  const { site, view } = await newSite('announce')
  const cid = await keeps(site, view, GOOD)
  expect(await peerHas(cid)).toBe(false)

  // The page learns that a relay is set and that the folder is held here and announced nowhere.
  expect(stepOf(await runCode(site, view, CODE, [{ fn: 'published' }]))).toMatchObject({
    ok: true, value: { relay: 'set', reachable: true, sites: [{ cid, held: 'this-computer', announced: 'no', names: [] }] }
  })

  // The sheet names the page, the folder in its short form, where it will be reachable and that it cannot be taken back; nothing has reached the peer while it is up.
  const siteTab = (await activeTabInfo(chrome)).activeId as string
  const asking = callOnce(site, view, 'provide', [cid])
  const panel = await waitQuestion(app)
  const said = await readQuestion(panel)
  expect(said.title).toBe('Publish this site?')
  expect(said.warning).toBe(true)
  expect(said.buttons).toEqual(['Not now', 'Publish'])
  expect(said.facts.join('\n')).toContain(`${cid.slice(0, 8)}...${cid.slice(-6)}`)
  expect(said.facts.join('\n')).not.toContain(cid)
  expect(said.facts.join('\n')).toMatch(/Reachable: from this computer, directly, through a port your router opens or, when it opens none, a hole punched in it, or through the relay you set/)
  expect(said.detail).toContain("Visitors and the network will see this computer's public internet address.")
  expect(`${said.message} ${said.facts.join(' ')}`).toMatch(/cannot be taken back/)
  expect(said.link).toMatch(/preview/i)
  expect(await peerHas(cid)).toBe(false)

  // The link opens the sealed preview of exactly that folder and leaves the question open.
  await panel.waitForSelector('.q:not(.arming)')
  await pressQuestionLink(panel)
  expect(await waitFor(() => findViewShowing(app, chrome, `https://${cid}.ipfs.orivon/`) !== undefined, 30_000)).toBe(true)
  expect(await peerHas(cid)).toBe(false)
  // The preview opened in a tab of its own; the question waits in the site's tab, and is answered when the person comes back to it.
  await chrome.locator(`.tab[data-id="${siteTab}"]`).click()
  await answerQuestion(app, 'Publish')
  const first = await asking
  expect(first).toMatchObject({ ok: true, value: { verdict: 'ok', blocks: expect.any(Number), bytes: expect.any(Number) } })
  expect(await peerHas(cid)).toBe(true)

  // The answer is kept for this page and this folder: announcing it again raises no sheet. The list says it is announced.
  expect(await callOnce(site, view, 'provide', [cid])).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  expect(await questionGone(app)).toBe(true)
  expect(await callOnce(site, view, 'published')).toMatchObject({ ok: true, value: { sites: [{ cid, announced: 'yes' }] } })

  // Stopping the announce takes the folder off the peer, and announcing it again is a new question, which a Not now leaves unannounced.
  expect(await callOnce(site, view, 'unprovide', [cid])).toEqual({ ok: true, value: true })
  expect(await peerHas(cid)).toBe(false)
  expect(await callOnce(site, view, 'unprovide', [cid])).toEqual({ ok: true, value: false })
  const declined = await callAnswering(site, view, 'provide', [cid], 'Not now')
  expect(declined.outcome).toEqual({ ok: true, value: { verdict: 'declined' } })
  expect(await peerHas(cid)).toBe(false)

  // Another site cannot announce the first site's folder: it is as unknown as one never imported, and no sheet is raised for it.
  const other = await newSite('announce-other')
  expect(await callOnce(other.site, other.view, 'provide', [cid])).toEqual({ ok: false, code: 'invalid' })
  expect(await callOnce(other.site, other.view, 'unprovide', [cid])).toEqual({ ok: true, value: false })
  expect(await questionGone(app)).toBe(true)
  expect(await peerHas(cid)).toBe(false)

  // Text that is no content id is refused as it is for a folder never kept.
  expect(await callOnce(site, await backTo(site), 'provide', ['not a content id'])).toEqual({ ok: false, code: 'invalid' })

  // Counts and fixed words only: what the report would say, with no content id, key or name in it.
  const counts = await reading()
  expect(counts.relaySet).toBe(true)
  expect(gained(start, counts, 'announces')).toEqual({ ok: 2, declined: 1, invalid: 2 })
  expect(gained(start, counts, 'withdrawals')).toEqual({ withdrawn: 1, 'not-announced': 2 })
  expect(gained(start, counts, 'verdicts')).toEqual({ ok: 3 })
  expect(gained(start, counts, 'sheet')).toEqual({ asked: 2, publish: 1, 'not-now': 1, remembered: 1, previewed: 1 })
  expect(JSON.stringify(counts)).not.toMatch(/bafy|bafk|k51|93\.184/)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-publish-after-the-persons-yes] tells the page what the check found and announces nothing for a folder with a secret in it, and does not take Publish anyway on the check\'s sheet for the yes: the announce sheet follows it', async () => {
  const start = await reading()
  const { site, view } = await newSite('announce-secret')
  const dirty = await keeps(site, view, SECRET)

  // Exclude names the files to leave out; no second sheet follows and nothing reaches the peer.
  const excluded = await callAnswering(site, view, 'provide', [dirty], 'Exclude these files')
  expect(excluded.said.title).toBe('Check before publishing')
  expect(excluded.outcome).toEqual({ ok: true, value: { verdict: 'exclude', paths: ['app/config.js'] } })
  expect(await questionGone(app)).toBe(true)
  expect(await peerHas(dirty)).toBe(false)

  // The check's answer is kept, so asking again gives the same verdict and raises nothing.
  expect(await callOnce(site, view, 'provide', [dirty])).toEqual({ ok: true, value: { verdict: 'exclude', paths: ['app/config.js'] } })
  expect(await questionGone(app)).toBe(true)

  // Ask the agent tells the page the kinds of what was found, never the match.
  const second = await keeps(site, view, { ...SECRET, 'notes.txt': `${FAKE_SECRETS['npm'] ?? ''}\n` })
  const agent = await callAnswering(site, view, 'provide', [second], 'Ask the agent')
  expect(agent.outcome).toEqual({ ok: true, value: { verdict: 'ask-agent', kinds: ['secret'] } })
  expect(JSON.stringify(agent.outcome)).not.toContain(FAKE_SECRETS['npm'] ?? '?')
  expect(await peerHas(second)).toBe(false)

  // Publish anyway settles the check only: the announce sheet follows it, and nothing reaches the peer until the person publishes on that one.
  const third = await keeps(site, view, { ...SECRET, 'extra.txt': 'one more file' })
  const anyway = callOnce(site, view, 'provide', [third])
  expect((await readQuestion(await waitQuestion(app))).title).toBe('Check before publishing')
  await answerQuestion(app, 'Publish anyway')
  const announce = await questionTitled('Publish this site?')
  expect(announce.buttons).toEqual(['Not now', 'Publish'])
  expect(`${announce.message} ${announce.facts.join(' ')}`).toMatch(/cannot be taken back/)
  expect(await peerHas(third)).toBe(false)
  await answerQuestion(app, 'Publish')
  expect(await anyway).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  expect(await questionGone(app)).toBe(true)
  expect(await peerHas(third)).toBe(true)

  // Not now on that sheet announces nothing, though the check's sheet was answered with Publish anyway.
  const fourth = await keeps(site, view, { ...SECRET, 'more.txt': 'and another' })
  const refused = callOnce(site, view, 'provide', [fourth])
  expect((await readQuestion(await waitQuestion(app))).title).toBe('Check before publishing')
  await answerQuestion(app, 'Publish anyway')
  await questionTitled('Publish this site?')
  await answerQuestion(app, 'Not now')
  expect(await refused).toEqual({ ok: true, value: { verdict: 'declined' } })
  expect(await questionGone(app)).toBe(true)
  expect(await peerHas(fourth)).toBe(false)

  const counts = await reading()
  expect(gained(start, counts, 'verdicts')).toEqual({ exclude: 2, 'ask-agent': 1, ok: 2 })
  expect(gained(start, counts, 'announces')).toEqual({ exclude: 2, 'ask-agent': 1, ok: 1, declined: 1 })
  expect(gained(start, counts, 'sheet')).toEqual({ asked: 2, publish: 1, 'not-now': 1 })
  expect(JSON.stringify(counts)).not.toMatch(/config\.js|bafy|bafk/)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-address-names-own-folder] makes a key for the page, names a folder with it after the same check and yes, and lets a peer resolve the name to that folder, for that page alone', async () => {
  const start = await reading()
  const { site, view } = await newSite('address')
  const cid = await keeps(site, view, GOOD)

  const made = await callOnce(site, view, 'keyCreate', ['my-site'])
  expect(made).toMatchObject({ ok: true, value: { label: 'my-site', name: expect.stringMatching(/^k[0-9a-z]{40,80}$/) } })
  const name = ((made as { value: { name: string } }).value).name
  expect(await callOnce(site, view, 'keyCreate', ['my-site'])).toMatchObject({ ok: true, value: { label: 'my-site', name } })
  expect(await callOnce(site, view, 'keyCreate', ['a label with spaces'])).toEqual({ ok: false, code: 'invalid' })

  // Naming a folder that is not announced yet is the first word of it on the network: the same sheet comes first, and Not now names nothing.
  const refused = await callAnswering(site, view, 'namePublish', ['my-site', cid], 'Not now')
  expect(refused.outcome).toEqual({ ok: true, value: { verdict: 'declined' } })
  expect((await fetch(`${peer.url}/ipns/${name}?format=ipns-record`)).status).toBe(404)

  const named = await callAnswering(site, view, 'namePublish', ['my-site', cid], 'Publish')
  expect(named.said.title).toBe('Publish this site?')
  expect(named.outcome).toMatchObject({ ok: true, value: { verdict: 'ok', name, sequence: 1, peers: expect.any(Number) } })

  // The peer resolves the name to the folder, from a record signed by the key the browser holds.
  const resolved = await fetch(`${peer.url}/ipns/${name}?format=ipns-record`)
  expect(resolved.status).toBe(200)
  expect(unmarshalIPNSRecord(new Uint8Array(await resolved.arrayBuffer())).value).toBe(`/ipfs/${cid}`)
  expect(await callOnce(site, view, 'published')).toMatchObject({ ok: true, value: { sites: [{ cid, names: [name] }] } })

  // The key and the folder are the page's own: another site cannot name with this key, nor name a folder it does not keep.
  const other = await newSite('address-other')
  expect(await callOnce(other.site, other.view, 'namePublish', ['my-site', cid])).toEqual({ ok: false, code: 'invalid' })
  const otherCid = await keeps(other.site, other.view, { 'index.html': '<!doctype html><title>other</title>' })
  await callOnce(other.site, other.view, 'keyCreate', ['my-site'])
  expect(await callOnce(other.site, other.view, 'namePublish', ['my-site', cid])).toEqual({ ok: false, code: 'invalid' })
  expect(await callOnce(site, await backTo(site), 'namePublish', ['my-site', otherCid])).toEqual({ ok: false, code: 'invalid' })
  expect(await questionGone(app)).toBe(true)

  const counts = await reading()
  expect(gained(start, counts, 'keys')).toEqual({ made: 3, invalid: 1 })
  expect(gained(start, counts, 'names')).toEqual({ ok: 1, declined: 1, invalid: 3 })
  expect(JSON.stringify(counts)).not.toMatch(/bafy|bafk|k51|my-site/)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-publish-after-the-persons-yes] answers unavailable and announces nothing while neither a relay nor the router\'s port is a way to be reached, and the page can learn why: a key needs no way, naming a folder that is not announced does', async () => {
  const start = await reading()
  const { site, view } = await newSite('announce-no-way')
  const cid = await keeps(site, view, { 'index.html': '<!doctype html><title>no way</title>' })
  await setSetting('web3.ipfsPublishRelay', '')
  await routerGrant(false)
  try {
    expect(await callOnce(site, view, 'provide', [cid])).toEqual({ ok: false, code: 'unavailable' })
    expect(await callOnce(site, view, 'keyCreate', ['no-way'])).toMatchObject({ ok: true, value: { label: 'no-way', name: expect.stringMatching(/^k[0-9a-z]{40,80}$/) } })
    expect(await callOnce(site, view, 'namePublish', ['no-way', cid])).toEqual({ ok: false, code: 'unavailable' })
    expect(await questionGone(app)).toBe(true)
    expect(await peerHas(cid)).toBe(false)
    expect(await callOnce(site, view, 'published')).toMatchObject({ ok: true, value: { relay: 'none', reachable: false, reach: 'unreachable', reason: 'no-port-mapping', sites: [{ cid, held: 'this-computer', announced: 'no' }] } })
    const counts = await reading()
    expect(counts.relaySet).toBe(false)
    expect(counts.reach).toMatchObject({ portOpening: false, reach: 'unreachable', reason: 'no-port-mapping' })
    expect(gained(start, counts, 'announces')).toEqual({ 'no-way': 1 })
    expect(gained(start, counts, 'keys')).toEqual({ made: 1 })
    expect(gained(start, counts, 'names')).toEqual({ 'no-way': 1 })
    expect(JSON.stringify(counts)).not.toMatch(/93\.184|12D3Koo/)
  } finally {
    await setSetting('web3.ipfsPublishRelay', RELAY)
    await routerGrant(true)
  }
  expect((await reading()).relaySet).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-address-names-own-folder] makes a key before the person\'s first yes, with no way to be reached and a node that was not started to announce, and names a folder after the check and the yes once there is a way', async () => {
  const start = await reading()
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
    // A folder that is not announced needs a way to be named, and none is set: nothing is asked and nothing is put.
    expect(await callOnce(site, view, 'namePublish', ['early', cid])).toEqual({ ok: false, code: 'unavailable' })
    expect(await questionGone(app)).toBe(true)
    expect((await fetch(`${peer.url}/ipns/${name}?format=ipns-record`)).status).toBe(404)

    // With the router's port as a way, the same call asks the check and the yes of an announce, and names the folder.
    await routerGrant(true)
    const named = await callAnswering(site, view, 'namePublish', ['early', cid], 'Publish')
    expect(named.said.title).toBe('Publish this site?')
    expect(named.outcome).toMatchObject({ ok: true, value: { verdict: 'ok', name, sequence: 1 } })
    // IPFS_0_2's result is what it was: it has no put. The node was asked to answer early all the same.
    expect(named.outcome).not.toHaveProperty('value.put')
    expect(node.publishes.at(-1)).toEqual({ name, background: true })
    const resolved = await fetch(`${peer.url}/ipns/${name}?format=ipns-record`)
    expect(resolved.status).toBe(200)
    expect(unmarshalIPNSRecord(new Uint8Array(await resolved.arrayBuffer())).value).toBe(`/ipfs/${cid}`)
    // IPFS_0_3 tells how far the put got: the node answered once its record was signed and kept and a first peer took it.
    await grantCode(app, site.origin, 'IPFS_0_3', GROUPS)
    expect(stepOf(await runCode(site, view, 'IPFS_0_3', [{ fn: 'namePublish', args: ['early', cid] }]))).toMatchObject({ ok: true, value: { verdict: 'ok', name, sequence: 2, put: 'done' } })
    expect(node.publishes.at(-1)).toEqual({ name, background: true })

    const counts = await reading()
    expect(gained(start, counts, 'keys')).toEqual({ made: 2 })
    expect(gained(start, counts, 'names')).toEqual({ 'no-way': 1, ok: 2 })
    expect(JSON.stringify(counts)).not.toMatch(/bafy|bafk|k51|early/)
  } finally {
    node.setFeatures(FEATURES)
    await setSetting('web3.ipfsPublishRelay', RELAY)
    await routerGrant(true)
  }
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-publish-reach] publishes with no relay at all, once the router\'s port is the way: the sheet says whose address visitors see, the announce goes through after the yes, and the page is told direct', async () => {
  const start = await reading()
  const { site, view } = await newSite('announce-port-only')
  const cid = await keeps(site, view, { 'index.html': '<!doctype html><title>port only</title>' })
  await setSetting('web3.ipfsPublishRelay', '')
  try {
    const asked = await callAnswering(site, view, 'provide', [cid], 'Publish')
    expect(asked.said.title).toBe('Publish this site?')
    expect(asked.said.detail).toBe("Visitors and the network will see this computer's public internet address. A relay you name in Settings hides it from visitors, and sees it itself.")
    expect(asked.said.facts.join('\n')).toContain('Reachable: from this computer, directly, through a port your router opens or, when it opens none, a hole punched in it, while Orivon is running')
    expect(asked.said.facts.join('\n')).not.toMatch(/relay you set/)
    expect(asked.outcome).toMatchObject({ ok: true, value: { verdict: 'ok' } })
    expect(await peerHas(cid)).toBe(true)
    expect(await callOnce(site, view, 'published')).toMatchObject({ ok: true, value: { relay: 'none', reachable: true, reach: 'direct', sites: [{ cid, held: 'this-computer' }] } })
    expect(gained(start, await reading(), 'announces')).toEqual({ ok: 1 })
    expect((await reading()).reach).toMatchObject({ portOpening: true, reach: 'direct', reason: 'none' })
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

it('[app:ipfs-code-publish-reach] tells the person once, on a sheet, that visitors cannot open the site and what they can do, in order, when the router opened no port and the node has run long enough', async () => {
  const { site, view } = await newSite('announce-unreachable')
  const cid = await keeps(site, view, { 'index.html': '<!doctype html><title>unreachable</title>' })
  const first = await keeps(site, view, { 'index.html': '<!doctype html><title>reached first</title>' })
  await setSetting('web3.ipfsPublishRelay', '')
  try {
    // The node's page says the port it listens on only once it holds something and has been told the yes, which takes it a moment: the notice names the port when the page has said it, so a folder is announced
    // while the node can be reached, and the next one is announced after the page has said the router's answer.
    expect(await callAnswering(site, view, 'provide', [first], 'Publish')).toMatchObject({ outcome: { ok: true, value: { verdict: 'ok' } } })
    expect(await waitFor(async () => (await reading()).reach.mapping === 'none', 20_000), 'the node\'s page says the router opened no port').toBe(true)
    node.setReachable(false)
    const asked = await callAnswering(site, view, 'provide', [cid], 'Publish')
    // The call itself is answered ok: the node holds the announce until it can be reached.
    expect(asked.outcome).toMatchObject({ ok: true, value: { verdict: 'ok' } })
    const told = await questionTitled('Visitors cannot open this site now')
    expect(told.message).toBe('Your router does not offer automatic port opening, so nobody outside your network can dial this computer.')
    expect(told.warning).toBe(true)
    expect(told.buttons).toEqual(['OK'])
    const steps = told.detail.split('\n').filter((line) => /^\d\. /.test(line))
    expect(steps).toHaveLength(5)
    expect(steps[0]).toMatch(/UPnP or NAT-PMP/)
    expect(steps[1]).toMatch(/^2\. Forward TCP port \d{4,5} to this computer, by hand, in your router$/)
    expect(steps[2]).toMatch(/IPv6/)
    expect(steps[3]).toMatch(/relay/)
    expect(steps[4]).toMatch(/pinning service/)
    await answerQuestion(app, 'OK')
    expect(await questionGone(app)).toBe(true)
    expect((await reading()).reach).toMatchObject({ portOpening: true, mapping: 'none', reach: 'unreachable', reason: 'no-port-mapping' })
    await callOnce(site, view, 'unprovide', [cid])
    await callOnce(site, view, 'unprovide', [first])
  } finally {
    await setSetting('web3.ipfsPublishRelay', RELAY)
    node.setReachable(true)
  }
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:publish-punches-when-no-port-is-mapped] says punch once the node has opened a hole, on a sheet that said a hole is punched when the router opens no port, and states the punch state and counts in the report', async () => {
  const { site, view } = await newSite('announce-punched')
  const cid = await keeps(site, view, { 'index.html': '<!doctype html><title>punched</title>' })
  await setSetting('web3.ipfsPublishRelay', '')
  node.setPunch('ready', { relaysKnown: 9, relaysHeld: 2, punched: 1, failed: 3 })
  try {
    const asked = await callAnswering(site, view, 'provide', [cid], 'Publish')
    expect(asked.said.title).toBe('Publish this site?')
    expect(asked.said.facts.join('\n')).toContain('Reachable: from this computer, directly, through a port your router opens or, when it opens none, a hole punched in it, while Orivon is running')
    expect(asked.said.detail).toBe("Visitors and the network will see this computer's public internet address. A relay you name in Settings hides it from visitors, and sees it itself.")
    expect(asked.outcome).toMatchObject({ ok: true, value: { verdict: 'ok' } })
    const published = await callOnce(site, view, 'published')
    expect(published).toMatchObject({ ok: true, value: { relay: 'none', reachable: true, reach: 'punch', sites: [{ cid, held: 'this-computer' }] } })
    expect(JSON.stringify(published)).not.toContain('"reason"')
    expect(await waitFor(async () => (await reading()).reach.mapping === 'none', 20_000), 'the node\'s page says the router opened no port').toBe(true)
    expect((await reading()).reach).toMatchObject({ portOpening: true, mapping: 'none', reach: 'punch', reason: 'none' })
    const report = await keepingWhere((keeping) => keeping.punch.state === 'ready')
    expect(report.keeping.punch).toEqual({ state: 'ready', relaysKnown: 9, relaysHeld: 2, punched: 1, failed: 3 })
    expect(JSON.stringify(report.keeping)).not.toMatch(/12D3Koo|\d+\.\d+\.\d+\.\d+/)
    await callOnce(site, view, 'unprovide', [cid])
  } finally {
    node.setPunch('off')
    await setSetting('web3.ipfsPublishRelay', RELAY)
  }
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:publish-punches-when-no-port-is-mapped] tells the person once per reason, in fixed words, why no hole could be punched, and reads punch again when the node opens one with nothing restarted', async () => {
  const { site, view } = await newSite('announce-not-punched')
  const cid = await keeps(site, view, { 'index.html': '<!doctype html><title>not punched</title>' })
  await setSetting('web3.ipfsPublishRelay', '')
  node.setReachable(false)
  try {
    for (const [punch, message] of [
      ['no-public-relay', 'No public relay answered, so no hole could be punched in your router for visitors to come through.'],
      ['symmetric-nat', 'Your router gives each computer it talks to a different port, so the hole punched in it for one visitor does not work for the next.']
    ] as const) {
      node.setPunch(punch, { relaysKnown: 0, failed: 5 })
      const asked = await callAnswering(site, view, 'provide', [cid], 'Publish')
      expect(asked.outcome).toMatchObject({ ok: true, value: { verdict: 'ok' } })
      const told = await questionTitled('Visitors cannot open this site now')
      expect(told.message, punch).toBe(message)
      expect(told.warning).toBe(true)
      expect(told.buttons).toEqual(['OK'])
      const steps = told.detail.split('\n').filter((line) => /^\d\. /.test(line))
      expect(steps, punch).toHaveLength(3)
      expect(steps[0]).toMatch(/UPnP or NAT-PMP/)
      expect(steps[1]).toMatch(/^2\. Name a relay in Settings under Web3/)
      expect(steps[2]).toMatch(/pinning service/)
      expect(told.detail).not.toMatch(/Forward|IPv6/)
      await answerQuestion(app, 'OK')
      expect(await questionGone(app)).toBe(true)
      expect(await callOnce(site, view, 'published')).toMatchObject({ ok: true, value: { reachable: false, reach: 'unreachable', reason: punch } })
      expect((await reading()).reach).toMatchObject({ reach: 'unreachable', reason: punch })
      await callOnce(site, view, 'unprovide', [cid])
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

it('[app:ipfs-code-publish-pauses-with-the-switch] answers unavailable and announces nothing while the person has switched announcing off, keeps what was published, and resumes when it is switched on', async () => {
  const start = await reading()
  const { site, view } = await newSite('announce-switch-off')
  const cid = await keeps(site, view, { 'index.html': '<!doctype html><title>switch</title>' })
  await setSetting('web3.ipfsKeepAnnounced', false)
  try {
    expect(await callOnce(site, view, 'provide', [cid])).toEqual({ ok: false, code: 'unavailable' })
    expect(await callOnce(site, view, 'keyCreate', ['night-garden'])).toEqual({ ok: false, code: 'unavailable' })
    expect(await callOnce(site, view, 'namePublish', ['night-garden', cid])).toEqual({ ok: false, code: 'unavailable' })
    expect(await questionGone(app)).toBe(true)
    expect(await peerHas(cid)).toBe(false)
    expect(await callOnce(site, view, 'published')).toMatchObject({ ok: true, value: { relay: 'none', reachable: false, sites: [{ cid, held: 'this-computer', announced: 'no' }] } })
    const counts = await reading()
    expect(counts.relaySet).toBe(true)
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

/** How long a browser started again is given to start the node it held and ask it: the quiet time, and the time the host takes to answer. */
const RESUME_BOUND_MS = RESUME_DELAY_MS + 45_000
/** Long enough after a start for a node nobody should start to have been started, if the browser were going to. */
const QUIET_MS = RESUME_DELAY_MS + 10_000

type FixtureNode = Awaited<ReturnType<typeof startFixtureGateway>>

/** The whole text of the report as the page shows it before anything is sent, and what it says of keeping published sites; the tab it opened in is closed again. */
async function readReport (): Promise<{ text: string, keeping: KeepingReading }> {
  const open = (): Page[] => app.windows().filter((window) => window.url().startsWith('orivon://report') && !window.isClosed())
  await runCommand(chrome, 'report.open')
  expect(await waitFor(() => open().length > 0)).toBe(true)
  const page = open()[0] as Page
  const tab = (await activeTabInfo(chrome)).activeId as string
  await page.waitForSelector('#report-preview', { state: 'attached' })
  let text = ''
  expect(await waitFor(async () => { text = await page.locator('#report-preview').textContent() ?? ''; return text.includes('"keeping"') }), text.slice(0, 300)).toBe(true)
  await chrome.evaluate((id) => { (window as unknown as { orivonShell: { closeTab: (id: string) => void } }).orivonShell.closeTab(id) }, tab)
  expect(await waitFor(() => open().length === 0)).toBe(true)
  const keeping = (JSON.parse(text) as { diagnostics: { publishing: { keeping: KeepingReading } } }).diagnostics.publishing.keeping
  return { text, keeping }
}

/** The report once what it says of keeping satisfies `ok`, for a state the browser reaches a moment after the call that caused it. */
async function keepingWhere (ok: (keeping: KeepingReading) => boolean): Promise<{ text: string, keeping: KeepingReading }> {
  let last = await readReport()
  expect(await waitFor(async () => { last = await readReport(); return ok(last.keeping) }, 20_000), JSON.stringify(last.keeping)).toBe(true)
  return last
}

/** What the file the browser keeps about holding the node says, or null while there is none. */
async function recordOf (profile: string): Promise<unknown> {
  return JSON.parse(await readFile(join(profile, 'ipfs-publishing.json'), 'utf8').catch(() => 'null')) as unknown
}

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

  it('[app:ipfs-code-publish-pauses-with-the-switch] starts the node by itself for what it published, keeps nothing of it in the profile folder but that it held something, and lists it again', async () => {
    const opened = await newSite('restart')
    site = opened.site
    cid = await keeps(site, opened.view, { 'index.html': '<!doctype html><title>restart</title><body>a folder that outlives the browser</body>' })

    // A key and nothing announced: the node says it holds nothing, so a page's call alone makes no record.
    const made = await callOnce(site, opened.view, 'keyCreate', ['night-garden'])
    expect(made).toMatchObject({ ok: true, value: { label: 'night-garden', name: expect.any(String) } })
    name = ((made as { value: { name: string } }).value).name
    expect(await waitFor(() => kept.countOf('/orivon/publishing') > 0, 20_000)).toBe(true)
    expect((await keepingWhere((keeping) => keeping.roots === 0)).keeping).toMatchObject({ held: false, roots: 0, names: 0 })
    expect(await recordOf(profile)).toBeNull()

    // Announced and named: the node says it holds a root and a name, and the browser records that it held something, and nothing else.
    const view = opened.view
    expect((await callAnswering(site, view, 'provide', [cid], 'Publish')).outcome).toMatchObject({ ok: true, value: { verdict: 'ok' } })
    expect(await callOnce(site, view, 'namePublish', ['night-garden', cid])).toMatchObject({ ok: true, value: { verdict: 'ok', name } })
    expect((await keepingWhere((keeping) => keeping.names === 1)).keeping).toMatchObject({ announcing: 'on', held: true, roots: 1, names: 1, record: 'ok' })
    expect(await recordOf(profile)).toEqual({ version: 1, held: true })

    // Quit, and start again: no page is opened, nothing asks, and the node is asked what it holds, as the first start of the node's own republishing.
    const before = { calls: kept.calls.length, publishing: kept.countOf('/orivon/publishing'), health: kept.countOf('/health') }
    expect(await restart(kept.url)).toBe(profile)
    expect(await waitFor(() => kept.countOf('/orivon/publishing') > before.publishing, RESUME_BOUND_MS)).toBe(true)
    expect(kept.countOf('/health')).toBeGreaterThan(before.health)
    const since = kept.calls.slice(before.calls)
    expect(new Set(since.map((call) => call.path))).toEqual(new Set(['/health', '/orivon/publishing']))
    expect(since.filter((call) => call.path === '/orivon/publishing')).toEqual(expect.arrayContaining([{ method: 'GET', path: '/orivon/publishing', partition: undefined, keys: undefined }]))

    // The report says it is held, with counts and fixed words: no content id, key label or name, and not the relay.
    const report = await keepingWhere((keeping) => keeping.roots === 1)
    expect(report.keeping).toEqual({ announcing: 'on', keyStorage: expect.any(String), nodeKeys: 'memory', plainLeft: false, held: true, roots: 1, names: 1, republishes: { ok: 0, 'no-peer': 0, failed: 0, skipped: 0 }, record: 'ok', punch: { state: 'off', relaysKnown: 0, relaysHeld: 0, punched: 0, failed: 0 } })
    for (const secret of [cid, name, 'night-garden', '93.184.216.34', '12D3Koo']) expect(report.text, secret).not.toContain(secret)
    expect(await recordOf(profile)).toEqual({ version: 1, held: true })

    // What the site published is still what the node holds, and the site is told so.
    const again = await reopen(site, 'restart')
    expect(await callOnce(site, again, 'published')).toMatchObject({ ok: true, value: { relay: 'set', sites: [{ cid, held: 'this-computer', announced: 'yes', names: [name] }] } })
    expect(await peerHas(cid)).toBe(true)
    expect((await fetch(`${peer.url}/ipns/${name}?format=ipns-record`)).status).toBe(200)

    // The browser keeps no copy of the content id, the name or the label: they live in the node, whose keys are proved sealed by the real node's own test.
    expect(await filesHolding(profile, [cid, name, 'night-garden'])).toEqual([])
    expect(await noNativeDialogs(app)).toEqual([])
  }, 6 * QA_TEST_TIMEOUT_MS)

  it('[app:ipfs-code-publish-pauses-with-the-switch] starts nothing for what it published while announcing is switched off, keeps the record for when it is switched on, and holds the node again then with nothing forgotten', async () => {
    // Switched off with the node holding a root and a name: nothing is held, and the record keeps what the node said.
    await setSetting('web3.ipfsKeepAnnounced', false)
    expect((await keepingWhere((keeping) => keeping.announcing === 'off')).keeping).toMatchObject({ announcing: 'off', held: false })
    expect(await recordOf(profile)).toEqual({ version: 1, held: true })

    // Quit and start again: the node is asked nothing, not even after the time it takes to be asked when announcing is on.
    const before = kept.calls.length
    expect(await restart(kept.url)).toBe(profile)
    await delay(QUIET_MS)
    expect(kept.calls.slice(before)).toEqual([])
    const quiet = await readReport()
    expect(quiet.keeping).toMatchObject({ announcing: 'off', held: false, roots: 0, names: 0, nodeKeys: 'unknown' })
    expect(await recordOf(profile)).toEqual({ version: 1, held: true })

    // Switched on again: the node is held as the record says, and what the site published is listed as before. The stand-in is always ready, so the real node's
    // restart, which asks it again once it is ready, does not happen here.
    await setSetting('web3.ipfsKeepAnnounced', true)
    expect((await keepingWhere((keeping) => keeping.held)).keeping).toMatchObject({ announcing: 'on', held: true })
    const again = await reopen(site, 'restart')
    expect(await callOnce(site, again, 'published')).toMatchObject({ ok: true, value: { relay: 'set', sites: [{ cid, held: 'this-computer', announced: 'yes', names: [name] }] } })
    expect(await peerHas(cid)).toBe(true)
    expect(await noNativeDialogs(app)).toEqual([])
  }, 6 * QA_TEST_TIMEOUT_MS)
})
