// A page that signs IPNS records itself puts them through `IPFS_0_3` and has the browser keep them findable, from a real page in the real shell against a fixture that stands in for the
// IPFS node Orivon runs (and a network it puts to): `namePut` puts a record its key signed, asking the person nothing past the `address` grant and before any yes to publishing a
// folder; `every` makes the browser put it again while Orivon runs and again after it starts, `nameKept` lists what a site keeps, `nameUnkeep` lets go of the site's own keep only,
// a name the browser kept for a read and one a site keeps are one record, a site keeps 32 names, `keys` lists the keys a site made and `peerAddresses` says where the node can be
// dialled once the site announces a folder. Every function answers `unavailable` while announcing is off, and against a node that lacks the words it needs.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-name-put.test.ts
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createIPNSRecord, marshalIPNSRecord, unmarshalIPNSRecord } from 'ipns'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { base36 } from 'multiformats/bases/base36'
import { CID } from 'multiformats/cid'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { carOfDag } from '../../../protocols/ipfs/tests/car.test-helpers.js'
import { buildDag } from '../../../protocols/ipfs/tests/dag.test-helpers.js'
import { createFixtureNetwork, startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { FIXTURE_PEER } from '../../../../test/apps/ipfs-gateway/name-routes.mjs'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { bytesOf, grantCode, openSite, runCode, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, StepOutcome } from '../../../../test/integrations/code-support.js'
import { registerBareSite } from '../../../../test/integrations/use-support.js'

const CODE = 'IPFS_0_3'
const GROUPS = ['read', 'store', 'publish', 'address']
const CHUNK = 60_000
const HOUR_S = 3600
const RELAY = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
const WORDS = ['add', 'pin', 'car', 'provide', 'ipns', 'sealed-keys', 'ipns-lifetime', 'ipns-put', 'ipns-put-once', 'ipns-put-background', 'addresses']
const FEATURES = WORDS.join(',')
const SITE_MAX = 32
const SITES = { first: { 'index.html': '<!doctype html><title>first</title><body>first</body>' } }
const GOOD = { 'index.html': '<!doctype html><title>garden</title><body>tomatoes in May</body>' }

let app: ElectronApplication
let chrome: Page
let node: Awaited<ReturnType<typeof startFixtureGateway>>
let publicGateway: Awaited<ReturnType<typeof startFixtureGateway>>
let network: ReturnType<typeof createFixtureNetwork>
const servers: AppServer[] = []

const seedRelay = async (dir: string): Promise<void> => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.ipfsPublishRelay': RELAY } })) }

/** What a launch of the shell is given so that the IPFS node it reaches is `nodeUrl`'s fixture. */
const envFor = (nodeUrl: string): Record<string, string> => ({
  ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
  ORIVON_TEST_IPFS_GATEWAYS: publicGateway.url,
  ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
  ORIVON_TEST_IPFS_NODE: nodeUrl,
  ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500',
  ORIVON_TEST_IPFS_MAPPING: 'none',
  ORIVON_TEST_IPFS_SETTLE_MS: '0'
})

beforeAll(async () => {
  network = createFixtureNetwork()
  node = await startFixtureGateway(SITES, { features: FEATURES, network })
  publicGateway = await startFixtureGateway({})
  const launched = await launchShell({ seedProfile: seedRelay, env: envFor(node.url) })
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

/** A key a page could hold, the name it makes, and the records it signs for that name: the browser never sees the key. */
async function signer (): Promise<{ readonly name: string, readonly record: (sequence: number, lifetimeMs?: number) => Promise<Uint8Array> }> {
  const key = await generateKeyPair('Ed25519')
  const name = CID.createV1(0x72, key.publicKey.toMultihash()).toString(base36)
  return { name, record: async (sequence, lifetimeMs = 7 * 24 * 60 * 60 * 1000) => marshalIPNSRecord(await createIPNSRecord(key, `/ipfs/${node.roots['first']}`, BigInt(sequence), lifetimeMs)) }
}

/** The sequence of the record a peer is served for `name`, or undefined when no peer holds one. */
function networkSequence (name: string): number | undefined {
  const record = network.records.get(name)
  return record === undefined ? undefined : Number(unmarshalIPNSRecord(record).sequence)
}

async function newSite (id: string, groups: readonly string[] = GROUPS): Promise<{ site: AppServer, view: Page }> {
  const opened = await openSite(app, chrome, id, [{ code: CODE, groups }])
  servers.push(opened.site)
  return opened
}

/** The tab shows one site at a time: a site opened after this one has taken the tab, so the site is shown again before it is asked anything. */
async function pageOf (site: AppServer, view: Page): Promise<Page> {
  return view.url().startsWith(site.origin) ? view : await visit(app, chrome, `${site.origin}/`)
}

/** One call of the page's handle. */
async function call (site: AppServer, view: Page, fn: string, args: unknown[] = []): Promise<StepOutcome> {
  return (await runCode(site, await pageOf(site, view), CODE, [{ fn, args }], { groups: GROUPS })).steps[0] as StepOutcome
}

/** A folder the site keeps in its own space, imported through the page's own calls, and its content id. */
async function keeps (site: AppServer, view: Page, files: Record<string, string>): Promise<string> {
  const dag = await buildDag(files)
  const car = carOfDag(dag)
  const chunks: Uint8Array[] = []
  for (let at = 0; at < car.length; at += CHUNK) chunks.push(car.subarray(at, at + CHUNK))
  const run = await runCode(site, await pageOf(site, view), CODE, [
    { fn: 'importBegin', args: ['folder', car.length] },
    ...chunks.map((chunk) => ({ fn: 'importChunk', args: ['folder', bytesOf(chunk)] })),
    { fn: 'importEnd', args: ['folder'] }
  ], { groups: GROUPS })
  expect(run.steps.at(-1)).toMatchObject({ ok: true, value: { cid: dag.root.toString() } })
  return dag.root.toString()
}

const OFF_FUNCTIONS = ['namePut', 'nameKept', 'nameUnkeep', 'keys', 'peerAddresses'] as const

it('[app:ipfs-code-name-put] puts a record its key signed to the network from this computer, once or kept, asking the person nothing and before any yes to publishing, and the browser holds no key', async () => {
  const { site, view } = await newSite('put')
  const mine = await signer()

  // Nothing is announced yet, so the site is told neither the node's peer id nor an address.
  expect(await call(site, view, 'peerAddresses')).toEqual({ ok: true, value: { peer: '', addresses: [] } })
  expect(await call(site, view, 'nameKept')).toEqual({ ok: true, value: [] })

  // A put with no `every` puts the record once and keeps nothing of it: the network has it, the node does not keep it, and no sheet was raised.
  const once = await call(site, view, 'namePut', [mine.name, bytesOf(await mine.record(1))])
  expect(once).toMatchObject({ ok: true, value: { verdict: 'ok', sequence: 1, checked: 'network', put: 'done', peers: 1, validUntil: expect.any(Number) } })
  expect(networkSequence(mine.name)).toBe(1)
  expect(node.kept.has(mine.name)).toBe(false)
  expect(node.puts.at(-1)).toMatchObject({ name: mine.name, sequence: 1, republishSeconds: 0, background: true })
  expect(await call(site, view, 'nameKept')).toEqual({ ok: true, value: [] })

  // The next record, asked to be put every hour: the node keeps it and the site lists it with what the node says of it.
  const kept = await call(site, view, 'namePut', [mine.name, bytesOf(await mine.record(2)), { every: HOUR_S }])
  expect(kept).toMatchObject({ ok: true, value: { verdict: 'ok', sequence: 2, put: 'done' } })
  expect(networkSequence(mine.name)).toBe(2)
  expect(node.kept.get(mine.name)).toMatchObject({ sequence: 2, republishSeconds: HOUR_S })
  expect(await call(site, view, 'nameKept')).toEqual({
    ok: true,
    value: [{ name: mine.name, value: `/ipfs/${node.roots['first']}`, sequence: 2, validUntil: expect.any(Number), every: HOUR_S, published: expect.any(Number), peers: 1 }]
  })

  // A put the node answers before it has reached anyone says so, and the peer is told once it has.
  node.setPending(true)
  const pending = await call(site, view, 'namePut', [mine.name, bytesOf(await mine.record(3)), { every: HOUR_S }])
  node.setPending(false)
  expect(pending).toMatchObject({ ok: true, value: { verdict: 'ok', sequence: 3, put: 'pending' } })
  expect((pending as { value: Record<string, unknown> }).value['peers']).toBeUndefined()
  expect(networkSequence(mine.name)).toBe(2)
  node.finishPuts()
  expect(networkSequence(mine.name)).toBe(3)

  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
  expect(publicGateway.requests).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-name-put] refuses a record that is not the name\'s, has ended or is cut, a name that is no key and a period outside an hour to a day as invalid, and a lower sequence than one the node or the network holds as stale, and puts nothing', async () => {
  const { site, view } = await newSite('put-refused')
  const mine = await signer()
  const other = await signer()
  const before = node.puts.length
  const tampered = await mine.record(1)
  tampered[tampered.length - 3] = (tampered[tampered.length - 3] ?? 0) ^ 0xff
  const run = await runCode(site, view, CODE, [
    { fn: 'namePut', args: ['example.com', bytesOf(await mine.record(1))] },
    { fn: 'namePut', args: [mine.name.toUpperCase(), bytesOf(await mine.record(1))] },
    { fn: 'namePut', args: [`/ipns/${mine.name}`, bytesOf(await mine.record(1))] },
    { fn: 'namePut', args: [mine.name, bytesOf(new Uint8Array(0))] },
    { fn: 'namePut', args: [mine.name, bytesOf(new Uint8Array(10 * 1024 + 1))] },
    { fn: 'namePut', args: [mine.name, bytesOf(await other.record(1))] },
    { fn: 'namePut', args: [mine.name, bytesOf(tampered)] },
    { fn: 'namePut', args: [mine.name, bytesOf(await mine.record(1, -60_000))] },
    { fn: 'namePut', args: [mine.name, bytesOf(await mine.record(1)), { every: 60 }] },
    { fn: 'namePut', args: [mine.name, bytesOf(await mine.record(1)), { every: 90_000 }] },
    { fn: 'namePut', args: [mine.name, bytesOf(await mine.record(1)), { every: 1.5 }] },
    { fn: 'namePut', args: [mine.name, 'not bytes'] },
    { fn: 'nameUnkeep', args: ['example.com'] }
  ], { groups: GROUPS })
  expect(run.steps).toEqual(Array.from({ length: 13 }, () => ({ ok: false, code: 'invalid' })))
  expect(node.puts).toHaveLength(before)
  expect(networkSequence(mine.name)).toBeUndefined()

  // A lower sequence than the one the site put: stale, with the higher one, and nothing is put.
  expect(await call(site, view, 'namePut', [mine.name, bytesOf(await mine.record(5)), { every: HOUR_S }])).toMatchObject({ ok: true, value: { verdict: 'ok', sequence: 5 } })
  const puts = node.puts.length
  expect(await call(site, view, 'namePut', [mine.name, bytesOf(await mine.record(4)), { every: HOUR_S }])).toEqual({ ok: true, value: { verdict: 'stale', highest: 5 } })
  expect(await call(site, view, 'namePut', [mine.name, bytesOf(await mine.record(4))])).toEqual({ ok: true, value: { verdict: 'stale', highest: 5 } })
  expect(node.puts).toHaveLength(puts)
  expect(networkSequence(mine.name)).toBe(5)

  // A name the network holds a newer record of, which the browser never saw: the node says so, and nothing the page did is lost.
  const elsewhere = await signer()
  network.records.set(elsewhere.name, await elsewhere.record(9))
  expect(await call(site, view, 'namePut', [elsewhere.name, bytesOf(await elsewhere.record(4)), { every: HOUR_S }])).toEqual({ ok: true, value: { verdict: 'stale', highest: 9 } })
  expect(networkSequence(elsewhere.name)).toBe(9)
  expect(node.kept.has(elsewhere.name)).toBe(false)
  expect(await call(site, view, 'nameKept')).toMatchObject({ ok: true, value: [{ name: mine.name, sequence: 5 }] })
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-name-keep] keeps a name a page read and one it signed as one record: the read letting go leaves the site\'s keep, the site letting go leaves the read\'s, and no other site can let go of it', async () => {
  const { site, view } = await newSite('keep-read')
  const other = await newSite('keep-read-other')
  const mine = await signer()
  network.records.set(mine.name, await mine.record(1))

  // The read keeps the name findable at the twelve hours it keeps every read.
  expect(await call(site, view, 'resolve', [mine.name])).toEqual({ ok: true, value: { cid: node.roots['first'], sequence: 1 } })
  expect(await waitFor(() => node.kept.get(mine.name)?.sequence === 1)).toBe(true)
  expect(node.kept.get(mine.name)?.republishSeconds).toBe(12 * HOUR_S)
  expect(await call(site, view, 'nameKept')).toEqual({ ok: true, value: [] })

  // The same record, kept by the site on its own: the node puts it at the shortest period anyone asks for. Another site cannot let go of it.
  expect(await call(site, view, 'namePut', [mine.name, bytesOf(await mine.record(1)), { every: 2 * HOUR_S }])).toMatchObject({ ok: true, value: { verdict: 'ok', sequence: 1 } })
  expect(node.kept.get(mine.name)?.republishSeconds).toBe(2 * HOUR_S)
  expect(await call(other.site, other.view, 'nameKept')).toEqual({ ok: true, value: [] })
  expect(await call(other.site, other.view, 'nameUnkeep', [mine.name])).toEqual({ ok: true, value: false })
  expect(node.kept.has(mine.name)).toBe(true)

  // The person switching the read keep off lets go of what reads kept and leaves what the site keeps.
  await setSetting('web3.ipfsKeepReadNames', false)
  await new Promise((done) => setTimeout(done, 1_000))
  expect(node.kept.has(mine.name)).toBe(true)
  await setSetting('web3.ipfsKeepReadNames', true)
  await call(site, view, 'resolve', [mine.name])

  // The site lets go: it kept the name, so it is told so, and the read still keeps it findable. The next time there is nothing of its own to let go of.
  expect(await call(site, view, 'nameUnkeep', [mine.name])).toEqual({ ok: true, value: true })
  expect(await call(site, view, 'nameUnkeep', [mine.name])).toEqual({ ok: true, value: false })
  expect(await call(site, view, 'nameKept')).toEqual({ ok: true, value: [] })
  await new Promise((done) => setTimeout(done, 1_000))
  expect(node.kept.has(mine.name)).toBe(true)

  // With the site's keep gone, the read is the one that keeps it, and it lets go when the person says so.
  await setSetting('web3.ipfsKeepReadNames', false)
  expect(await waitFor(() => !node.kept.has(mine.name))).toBe(true)
  await setSetting('web3.ipfsKeepReadNames', true)
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-name-keep] lets two sites keep one name, which the node holds until the last lets go, each seeing its own list only', async () => {
  const first = await newSite('keep-two-a')
  const second = await newSite('keep-two-b')
  const mine = await signer()
  const record = bytesOf(await mine.record(1))
  expect(await call(first.site, first.view, 'namePut', [mine.name, record, { every: 2 * HOUR_S }])).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  expect(await call(second.site, second.view, 'namePut', [mine.name, record, { every: HOUR_S }])).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  expect(node.kept.get(mine.name)?.republishSeconds).toBe(HOUR_S)
  for (const { site, view } of [first, second]) expect(await call(site, view, 'nameKept')).toMatchObject({ ok: true, value: [{ name: mine.name }] })

  expect(await call(first.site, first.view, 'nameUnkeep', [mine.name])).toEqual({ ok: true, value: true })
  expect(await call(first.site, first.view, 'nameKept')).toEqual({ ok: true, value: [] })
  expect(await call(second.site, second.view, 'nameKept')).toMatchObject({ ok: true, value: [{ name: mine.name }] })
  await new Promise((done) => setTimeout(done, 1_000))
  expect(node.kept.has(mine.name)).toBe(true)

  expect(await call(second.site, second.view, 'nameUnkeep', [mine.name])).toEqual({ ok: true, value: true })
  expect(await waitFor(() => !node.kept.has(mine.name))).toBe(true)
  expect(networkSequence(mine.name)).toBe(1)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-name-keep] lets a site keep 32 names and answers the 33rd as limit, while a record put once is never refused for it, and a name let go makes room', async () => {
  const { site, view } = await newSite('keep-limit')
  const signers = await Promise.all(Array.from({ length: SITE_MAX + 1 }, async () => await signer()))
  const records = await Promise.all(signers.map(async (made) => bytesOf(await made.record(1))))
  const run = await runCode(site, view, CODE, signers.map((made, at) => ({ fn: 'namePut', args: [made.name, records[at], { every: HOUR_S }] })), { groups: GROUPS })
  expect(run.steps.slice(0, SITE_MAX).every((step) => step.ok && (step as { value: { verdict: string } }).value.verdict === 'ok')).toBe(true)
  expect(run.steps[SITE_MAX]).toEqual({ ok: false, code: 'limit' })
  const last = signers[SITE_MAX]!
  expect(node.kept.has(last.name)).toBe(false)
  expect(networkSequence(last.name)).toBeUndefined()

  // A record put once keeps nothing, so it is not counted; and a name let go makes room for the one that was refused.
  expect(await call(site, view, 'namePut', [last.name, records[SITE_MAX]])).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  expect(await call(site, view, 'nameUnkeep', [signers[0]!.name])).toEqual({ ok: true, value: true })
  expect(await call(site, view, 'namePut', [last.name, records[SITE_MAX], { every: HOUR_S }])).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  const listed = await call(site, view, 'nameKept')
  expect(listed.ok && (listed as { value: unknown[] }).value).toHaveLength(SITE_MAX)

  // Nothing stays behind for the next case: every name this site kept is let go.
  const gone = await runCode(site, view, CODE, signers.slice(1).map((made) => ({ fn: 'nameUnkeep', args: [made.name] })), { groups: GROUPS })
  expect(gone.steps.every((step) => step.ok)).toBe(true)
  expect(await call(site, view, 'nameKept')).toEqual({ ok: true, value: [] })
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:ipfs-code-name-put] answers unavailable, and asks the node nothing, while announcing is switched off, and works again once it is on, with what the site kept still listed', async () => {
  const { site, view } = await newSite('switch')
  const mine = await signer()
  expect(await call(site, view, 'namePut', [mine.name, bytesOf(await mine.record(1)), { every: HOUR_S }])).toMatchObject({ ok: true, value: { verdict: 'ok' } })
  const requests = node.requests.length

  await setSetting('web3.ipfsKeepAnnounced', false)
  const off = await runCode(site, view, CODE, [
    { fn: 'namePut', args: [mine.name, bytesOf(await mine.record(2))] },
    { fn: 'nameKept' },
    { fn: 'nameUnkeep', args: [mine.name] },
    { fn: 'keys' },
    { fn: 'peerAddresses' }
  ], { groups: GROUPS })
  expect(off.steps).toEqual(OFF_FUNCTIONS.map(() => ({ ok: false, code: 'unavailable' })))
  expect(node.requests.slice(requests).filter((path: string) => path.startsWith('/orivon/ipns/put') || path.startsWith('/orivon/addresses'))).toEqual([])
  expect(networkSequence(mine.name)).toBe(1)

  await setSetting('web3.ipfsKeepAnnounced', true)
  expect(await call(site, view, 'nameKept')).toMatchObject({ ok: true, value: [{ name: mine.name, sequence: 1 }] })
  expect(await call(site, view, 'keys')).toEqual({ ok: true, value: [] })
  expect(await call(site, view, 'namePut', [mine.name, bytesOf(await mine.record(2)), { every: HOUR_S }])).toMatchObject({ ok: true, value: { verdict: 'ok', sequence: 2 } })
  expect(await call(site, view, 'nameUnkeep', [mine.name])).toEqual({ ok: true, value: true })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:ipfs-code-name-put] is unavailable against a node that lacks a word a put needs, in words that say what the node cannot do, and puts nothing', async () => {
  const { site, view } = await newSite('older-node')
  const mine = await signer()
  const record = bytesOf(await mine.record(1))
  for (const word of ['ipns-put', 'ipns-put-once', 'ipns-put-background']) {
    node.setFeatures(WORDS.filter((feature) => feature !== word).join(','))
    try {
      const before = node.puts.length
      expect(await call(site, view, 'namePut', [mine.name, record, { every: HOUR_S }]), word).toEqual({ ok: false, code: 'unavailable' })
      expect(node.puts, word).toHaveLength(before)
    } finally {
      node.setFeatures(FEATURES)
    }
  }
  expect(networkSequence(mine.name)).toBeUndefined()
  expect(await call(site, view, 'namePut', [mine.name, record])).toMatchObject({ ok: true, value: { verdict: 'ok' } })
}, QA_TEST_TIMEOUT_MS)

it('[app:ipfs-code-peer-addresses] says where the node can be dialled, public and relay addresses only, once the site announces a folder and the person said yes, and nothing before, to another site or without the word', async () => {
  const { site, view } = await newSite('addresses')
  const other = await newSite('addresses-other')
  const cid = await keeps(site, view, GOOD)
  expect(await call(site, view, 'peerAddresses')).toEqual({ ok: true, value: { peer: '', addresses: [] } })

  const pending = call(site, view, 'provide', [cid])
  await waitQuestion(app)
  await answerQuestion(app, 'Publish')
  expect(await pending).toMatchObject({ ok: true, value: { verdict: 'ok' } })

  // Loopback, private and name addresses the node has are left out; the two a peer can dial are given, each ending in the node's peer id.
  const said = await call(site, view, 'peerAddresses')
  expect(said).toEqual({
    ok: true,
    value: {
      peer: FIXTURE_PEER,
      addresses: [`/ip4/93.184.216.34/tcp/4821/p2p/${FIXTURE_PEER}`, `/ip4/93.184.216.40/tcp/443/p2p/12D3KooWRelayRelayRelayRelayRelayRelayRelayRelay1/p2p-circuit/p2p/${FIXTURE_PEER}`]
    }
  })
  // A site that announces nothing is told nothing, even while the node says where it can be dialled.
  expect(await call(other.site, other.view, 'peerAddresses')).toEqual({ ok: true, value: { peer: '', addresses: [] } })

  node.setFeatures(WORDS.filter((feature) => feature !== 'addresses').join(','))
  try {
    expect(await call(site, view, 'peerAddresses')).toEqual({ ok: false, code: 'unavailable' })
  } finally {
    node.setFeatures(FEATURES)
  }
  expect(await call(site, view, 'unprovide', [cid])).toEqual({ ok: true, value: true })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:ipfs-code-keys-list] lists the keys the site made with what each points at once a record was published, and never another site\'s key', async () => {
  const { site, view } = await newSite('keys')
  const other = await newSite('keys-other')
  const cid = await keeps(site, view, GOOD)
  expect(await call(site, view, 'keys')).toEqual({ ok: true, value: [] })
  const made = await call(site, view, 'keyCreate', ['garden'])
  const name = (made as { value: { name: string } }).value.name
  expect(await call(site, view, 'keys')).toEqual({ ok: true, value: [{ label: 'garden', name }] })

  const pending = call(site, view, 'provide', [cid])
  await waitQuestion(app)
  await answerQuestion(app, 'Publish')
  await pending
  expect(await call(site, view, 'namePublish', ['garden', cid])).toMatchObject({ ok: true, value: { verdict: 'ok', name } })
  expect(await call(site, view, 'keys')).toEqual({ ok: true, value: [{ label: 'garden', name, cid, sequence: 1, published: expect.any(Number) }] })
  expect(await call(other.site, other.view, 'keys')).toEqual({ ok: true, value: [] })
  expect(await call(site, view, 'unprovide', [cid])).toEqual({ ok: true, value: true })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:ipfs-code-node-operations-are-granted] holds namePut, nameKept, nameUnkeep and keys only for a site allowed `address`, peerAddresses only for one allowed `publish`, and none for `read` alone or an older handle', async () => {
  const handleOf = async (id: string, groups: readonly string[], code = CODE): Promise<string[]> => {
    const opened = await openSite(app, chrome, id, [{ code, groups }])
    servers.push(opened.site)
    return ((await runCode(opened.site, opened.view, code, [], { groups })).functions ?? []).slice().sort()
  }
  const read = await handleOf('granted-read', ['read'])
  const address = await handleOf('granted-address', ['address'])
  const publish = await handleOf('granted-publish', ['publish'])
  for (const fn of OFF_FUNCTIONS) expect(read, fn).not.toContain(fn)
  for (const fn of ['namePut', 'nameKept', 'nameUnkeep', 'keys']) {
    expect(address, fn).toContain(fn)
    expect(publish, fn).not.toContain(fn)
  }
  expect(address).not.toContain('peerAddresses')
  expect(publish).toContain('peerAddresses')
  const older = await handleOf('granted-older', ['read', 'store', 'publish', 'address'], 'IPFS_0_2')
  for (const fn of OFF_FUNCTIONS) expect(older, fn).not.toContain(fn)
}, QA_TEST_TIMEOUT_MS)

describe('a browser quit and started again on the same profile folder', () => {
  let first: { app: ElectronApplication, chrome: Page }
  let kept: Awaited<ReturnType<typeof startFixtureGateway>>

  // Its own browser and its own node, so that what the node holds is only what this case keeps.
  beforeAll(async () => {
    first = { app, chrome }
    kept = await startFixtureGateway(SITES, { features: FEATURES, network })
    const launched = await launchShell({ seedProfile: seedRelay, env: envFor(kept.url) })
    app = launched.app
    chrome = launched.chrome
    await stubNativeDialogs(app)
    expect(await verifierListening(app)).toBe(true)
  }, 120_000)

  afterAll(async () => {
    await closeElectron(app)
    app = first.app
    chrome = first.chrome
    await kept.close()
  })

  it('[app:ipfs-code-name-keep] puts a name a site keeps to the node again after Orivon starts, with no tab open, and lists it again for the site', async () => {
    const opened = await newSite('restart')
    const mine = await signer()
    expect(await call(opened.site, opened.view, 'namePut', [mine.name, bytesOf(await mine.record(1)), { every: HOUR_S }])).toMatchObject({ ok: true, value: { verdict: 'ok' } })
    expect(kept.kept.has(mine.name)).toBe(true)

    // The node forgot what it kept, as one that restarted does; the browser quits and starts again on the same folder, and nothing is opened in it.
    kept.forgetNames()
    expect(kept.kept.has(mine.name)).toBe(false)
    const profile = profileDirOf(app)
    if (profile === undefined) throw new Error('the launcher did not report a profile directory')
    await closeElectron(app, { keepProfile: true })
    const launched = await launchShell({ reuseProfile: profile, env: envFor(kept.url) })
    app = launched.app
    chrome = launched.chrome
    await stubNativeDialogs(app)
    expect(await waitFor(() => kept.kept.get(mine.name)?.sequence === 1, 90_000)).toBe(true)
    expect(kept.kept.get(mine.name)?.republishSeconds).toBe(HOUR_S)

    // A grant lives for one launch: the site is registered and granted as it was before, and its list is what it kept.
    await registerBareSite(app, opened.site.origin, 'restart')
    await grantCode(app, opened.site.origin, CODE, GROUPS)
    const view = await visit(app, chrome, `${opened.site.origin}/`)
    expect(await call(opened.site, view, 'nameKept')).toMatchObject({ ok: true, value: [{ name: mine.name, sequence: 1, every: HOUR_S }] })
    expect(await call(opened.site, view, 'nameUnkeep', [mine.name])).toEqual({ ok: true, value: true })
    expect(await waitFor(() => !kept.kept.has(mine.name))).toBe(true)
    expect(await noNativeDialogs(app)).toEqual([])
  }, 6 * QA_TEST_TIMEOUT_MS)
})
