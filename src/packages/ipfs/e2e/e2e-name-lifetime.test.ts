// How long a name a page published lasts, and whether a name a page read stays findable, from a real page in the real shell against a fixture that stands in
// for the IPFS node Orivon runs: IPFS_0_3's `namePublish` takes a lifetime in seconds (two days unless the page asks, a year at most, `invalid` above that), a
// node that makes a record valid that long makes one a peer resolves a year later, and a name a page reads through `IPFS_0_3` is put to the node to keep
// findable (the record exactly as its key signed it, once per twelve hours, never one that has ended, and let go when the person switches it off). The
// clock cannot be moved in the shell, so a record read past its two days is proved with a faked clock in the host's own unit tests (`ipns-read-keeps`).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-name-lifetime.test.ts
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createIPNSRecord, marshalIPNSRecord, unmarshalIPNSRecord } from 'ipns'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { base36 } from 'multiformats/bases/base36'
import { CID } from 'multiformats/cid'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { carOfDag } from '../../../protocols/ipfs/tests/car.test-helpers.js'
import { buildDag } from '../../../protocols/ipfs/tests/dag.test-helpers.js'
import { createFixtureNetwork, startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { openPackagePage } from '../../../../test/support/package-gui-support.js'
import { bytesOf, openSite, runCode, textOf, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, StepOutcome } from '../../../../test/integrations/code-support.js'

const CODE = 'IPFS_0_3'
const GROUPS = ['read', 'store', 'publish', 'address']
const CHUNK = 60_000
const DAY_S = 24 * 60 * 60
const YEAR_S = 365 * DAY_S
const RELAY = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
const FEATURES = 'add,pin,car,provide,ipns,sealed-keys,ipns-lifetime,ipns-put'
const GOOD = { 'index.html': '<!doctype html><title>garden</title><body>tomatoes in May</body>', 'note.txt': 'a note kept for a season' }
const SITES = {
  first: { 'index.html': '<!doctype html><title>first</title><body>first</body>', 'note.txt': 'the first note' },
  second: { 'index.html': '<!doctype html><title>second</title><body>second</body>', 'note.txt': 'the second note' }
}

let app: ElectronApplication
let chrome: Page
let node: Awaited<ReturnType<typeof startFixtureGateway>>
let publicGateway: Awaited<ReturnType<typeof startFixtureGateway>>
let network: ReturnType<typeof createFixtureNetwork>
const servers: AppServer[] = []

const seedRelay = async (dir: string): Promise<void> => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.ipfsPublishRelay': RELAY } })) }

beforeAll(async () => {
  network = createFixtureNetwork()
  node = await startFixtureGateway(SITES, { features: FEATURES, network, ipnsKeys: ['first', 'second'] })
  publicGateway = await startFixtureGateway({})
  const launched = await launchShell({
    seedProfile: seedRelay,
    env: {
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
      ORIVON_TEST_IPFS_GATEWAYS: publicGateway.url,
      ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
      ORIVON_TEST_IPFS_NODE: node.url,
      ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500',
      ORIVON_TEST_IPFS_MAPPING: 'none',
      ORIVON_TEST_IPFS_SETTLE_MS: '0'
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
  await Promise.all([node.close(), publicGateway.close()])
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const setSetting = async (key: string, value: unknown): Promise<void> => {
  await app.evaluate((_electron, [k, v]) => { (globalThis as unknown as { __orivonDevSidePanel: { setSetting: (k: string, v: unknown) => void } }).__orivonDevSidePanel.setSetting(k as string, v) }, [key, value])
}

/** The puts the node took of the record of `name`: every test of the file shares the one node, and a read in an earlier test was put as well. */
const putsOf = (name: string): Array<{ name: string, sequence: number, republishSeconds: number }> => node.puts.filter((put: { name: string }) => put.name === name)

/** How long, from now, the record a peer is served for `name` stays valid, in seconds. */
function validForSeconds (name: string): number {
  const record = network.records.get(name)
  if (record === undefined) throw new Error('no peer holds a record of that name')
  return (Date.parse(unmarshalIPNSRecord(record).validity) - Date.now()) / 1000
}

/** A site granted the groups of IPFS_0_3 that keeps `files` as a folder, and the content id it was answered. */
async function siteKeeping (id: string, files: Record<string, string>): Promise<{ site: AppServer, view: Page, cid: string }> {
  const { site, view } = await openSite(app, chrome, id, [{ code: CODE, groups: GROUPS }])
  servers.push(site)
  const dag = await buildDag(files)
  const car = carOfDag(dag)
  const chunks: Uint8Array[] = []
  for (let at = 0; at < car.length; at += CHUNK) chunks.push(car.subarray(at, at + CHUNK))
  const run = await runCode(site, view, CODE, [
    { fn: 'importBegin', args: [`folder-${id}`, car.length] },
    ...chunks.map((chunk) => ({ fn: 'importChunk', args: [`folder-${id}`, bytesOf(chunk)] })),
    { fn: 'importEnd', args: [`folder-${id}`] }
  ], { groups: GROUPS })
  expect(run.steps.at(-1)).toMatchObject({ ok: true, value: { cid: dag.root.toString() } })
  return { site, view, cid: dag.root.toString() }
}

/** Calls `fn` and answers the sheet it raises with the button labelled `label`. */
async function callAnswering (site: AppServer, view: Page, fn: string, args: unknown[], label: string): Promise<StepOutcome> {
  const pending = runCode(site, view, CODE, [{ fn, args }], { groups: GROUPS }).then((run) => run.steps[0] as StepOutcome)
  await waitQuestion(app)
  await answerQuestion(app, label)
  return await pending
}

it('[app:ipfs-code-name-lifetime] names a folder for as long as the page asks, up to a year, and two days when it asks for nothing, and the page reads the name back after', async () => {
  const { site, view, cid } = await siteKeeping('lifetime', GOOD)
  const made = (await runCode(site, view, CODE, [{ fn: 'keyCreate', args: ['long'] }, { fn: 'keyCreate', args: ['plain'] }], { groups: GROUPS })).steps
  const longName = (made[0] as { value: { name: string } }).value.name
  const plainName = (made[1] as { value: { name: string } }).value.name

  // The sheet that follows is the same as for a name that lasts two days, and the person is told what the call is before it is answered.
  const long = await callAnswering(site, view, 'namePublish', ['long', cid, { lifetime: 90 * DAY_S }], 'Publish')
  expect(long).toMatchObject({ ok: true, value: { verdict: 'ok', name: longName, sequence: 1 } })
  expect(validForSeconds(longName)).toBeGreaterThan(90 * DAY_S - 600)
  expect(validForSeconds(longName)).toBeLessThanOrEqual(90 * DAY_S)

  // A call that names no lifetime makes the node's own record, far shorter than the one a page asked a long life for.
  const plain = await runCode(site, view, CODE, [{ fn: 'namePublish', args: ['plain', cid] }], { groups: GROUPS })
  expect(plain.steps[0]).toMatchObject({ ok: true, value: { verdict: 'ok', name: plainName } })
  expect(validForSeconds(plainName)).toBeLessThan(7 * DAY_S)

  const read = await runCode(site, view, CODE, [{ fn: 'nameGet', args: [longName, 'note.txt'] }, { fn: 'resolve', args: [longName] }], { groups: GROUPS })
  expect(read.steps[0]?.ok && textOf((read.steps[0] as { value: unknown }).value)).toBe('a note kept for a season')
  expect(read.steps[1]).toEqual({ ok: true, value: { cid, sequence: 1 } })
  expect(publicGateway.requests).toEqual([])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:ipfs-code-name-lifetime] refuses a lifetime over a year, below a second or that is not a whole number as invalid, before it asks the person or the node anything, and IPFS_0_2 takes no lifetime', async () => {
  const { site, view, cid } = await siteKeeping('lifetime-refused', GOOD)
  await runCode(site, view, CODE, [{ fn: 'keyCreate', args: ['site'] }], { groups: GROUPS })
  const before = node.requests.length
  const refused = await runCode(site, view, CODE, [
    { fn: 'namePublish', args: ['site', cid, { lifetime: YEAR_S + 1 }] },
    { fn: 'namePublish', args: ['site', cid, { lifetime: 0 }] },
    { fn: 'namePublish', args: ['site', cid, { lifetime: 1.5 }] },
    { fn: 'namePublish', args: ['site', cid, { lifetime: '3600' }] }
  ], { groups: GROUPS })
  expect(refused.steps).toEqual(Array.from({ length: 4 }, () => ({ ok: false, code: 'invalid' })))
  expect(await questionGone(app)).toBe(true)
  expect(node.requests.slice(before).filter((path: string) => path.startsWith('/orivon/ipns/publish'))).toEqual([])
  const older = await openSite(app, chrome, 'lifetime-older', [{ code: 'IPFS_0_2', groups: ['address'] }])
  servers.push(older.site)
  const second = await runCode(older.site, older.view, 'IPFS_0_2', [{ fn: 'namePublish', args: ['site', cid, { lifetime: 60 }] }], { groups: ['address'] })
  expect(second.steps).toEqual([{ ok: false, code: 'invalid' }])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-name-keep-alive] keeps findable a name a page read: the record exactly as its key signed it goes to the node once, not again within the hours between puts, and nothing of a record that has ended', async () => {
  const name = node.keys['first']!
  const { site, view } = await siteKeeping('keep-alive', GOOD)
  const first = await runCode(site, view, CODE, [{ fn: 'resolve', args: [name] }], { groups: GROUPS })
  expect(first.steps[0]).toEqual({ ok: true, value: { cid: node.roots['first'], sequence: 1 } })
  expect(await waitFor(() => putsOf(name).length >= 1)).toBe(true)
  expect(putsOf(name)).toHaveLength(1)
  expect(putsOf(name)[0]).toMatchObject({ name, sequence: 1, republishSeconds: 12 * 60 * 60 })
  // What the node was given is the record the key signed, byte for byte as the node first served it: the browser verified it and never made one.
  const signed = new Uint8Array(await (await fetch(`${node.url}/ipns/${name}?format=ipns-record`)).arrayBuffer())
  expect(node.kept.get(name)?.record).toEqual(signed)

  await runCode(site, view, CODE, [{ fn: 'resolve', args: [name] }, { fn: 'nameGet', args: [name, 'note.txt'] }], { groups: GROUPS })
  await new Promise((done) => setTimeout(done, 1_000))
  expect(putsOf(name)).toHaveLength(1)

  // A name whose record ended is refused when it is read, so nothing of it is kept.
  const dead = await generateKeyPair('Ed25519')
  const deadName = CID.createV1(0x72, dead.publicKey.toMultihash()).toString(base36)
  network.records.set(deadName, marshalIPNSRecord(await createIPNSRecord(dead, `/ipfs/${node.roots['first']}`, 1n, -60_000)))
  expect((await runCode(site, view, CODE, [{ fn: 'resolve', args: [deadName] }], { groups: GROUPS })).steps[0]?.ok).toBe(false)
  await new Promise((done) => setTimeout(done, 1_000))
  expect(putsOf(name)).toHaveLength(1)
  expect(putsOf(deadName)).toEqual([])
  expect(node.kept.has(deadName)).toBe(false)
  expect(publicGateway.requests).toEqual([])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-name-keep-alive] lets go of every name it keeps the moment the person switches it off, keeps none while it is off, and keeps again once it is on', async () => {
  const name = node.keys['second']!
  const { site, view } = await siteKeeping('keep-alive-switch', GOOD)
  await runCode(site, view, CODE, [{ fn: 'resolve', args: [name] }], { groups: GROUPS })
  expect(await waitFor(() => node.kept.has(name))).toBe(true)

  await setSetting('web3.ipfsKeepReadNames', false)
  expect(await waitFor(() => node.kept.size === 0)).toBe(true)
  const puts = node.puts.length
  expect((await runCode(site, view, CODE, [{ fn: 'resolve', args: [name] }], { groups: GROUPS })).steps[0]).toMatchObject({ ok: true })
  await new Promise((done) => setTimeout(done, 1_000))
  expect(node.puts).toHaveLength(puts)

  await setSetting('web3.ipfsKeepReadNames', true)
  await runCode(site, view, CODE, [{ fn: 'resolve', args: [name] }], { groups: GROUPS })
  expect(await waitFor(() => node.kept.has(name))).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-name-keep-alive] shows on the IPFS package page the switch on and how many names are kept, and the person\'s press lets them go and keeps again', async () => {
  const name = node.keys['first']!
  const { site, view } = await siteKeeping('keep-alive-page', GOOD)
  await runCode(site, view, CODE, [{ fn: 'resolve', args: [name] }], { groups: GROUPS })
  expect(await waitFor(() => node.kept.has(name))).toBe(true)

  const page = await openPackagePage(app, chrome, 'orivon.ipfs')
  const keep = page.locator('#row-ipfs-keep-read-names input[type=checkbox]')
  await keep.waitFor({ state: 'attached' })
  expect(await waitFor(async () => await keep.isChecked())).toBe(true)
  const count = page.locator('#row-ipfs-kept-names')
  expect(await waitFor(async () => /(One name|\d+ names)\./.test(await count.textContent() ?? ''))).toBe(true)

  await page.locator('#row-ipfs-keep-read-names .switch').click()
  expect(await waitFor(() => node.kept.size === 0)).toBe(true)
  expect(await waitFor(async () => !(await keep.isChecked()))).toBe(true)
  expect(await waitFor(async () => /None\./.test(await count.textContent() ?? ''))).toBe(true)

  await page.locator('#row-ipfs-keep-read-names .switch').click()
  expect(await waitFor(async () => await keep.isChecked())).toBe(true)
  await runCode(site, view, CODE, [{ fn: 'resolve', args: [name] }], { groups: GROUPS })
  expect(await waitFor(() => node.kept.has(name))).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
