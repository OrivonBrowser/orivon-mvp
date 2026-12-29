// What a page reads of the IPFS node by itself through orivon.use, from a real page in the real shell, against a fixture node: IPFS_0_3's `block` (one raw
// block, hashed against its content id, read for the page's own partition or from the network alone), `providers` (who the network says provides a content id,
// a question that carries no partition) and `nameRecord` (the signed record of an IPNS key as it signed it, whatever its value points at). A public gateway
// beside the node must never be asked.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-use-ipfs-node-reads.test.ts
import { generateKeyPair } from '@libp2p/crypto/keys'
import { createIPNSRecord, marshalIPNSRecord, unmarshalIPNSRecord } from 'ipns'
import { base36 } from 'multiformats/bases/base36'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { hexOf, openSite, runCode, textOf, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer } from '../../../../test/integrations/code-support.js'
import { READ_ENDINGS, READ_GROUPS } from '../publish-report.js'
import { readReportText } from './ipfs-publish-report-support.js'

/** The page asks for the read group alone: a handle asked for with no options holds every group of the code, and a site holding fewer is asked a question. */
const READ = { groups: ['read'] } as const
const PEER_A = '12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
const PEER_B = '12D3KooWRBhwfeP2Y4TCx1SvPqJGdfPpDGPZy1BnrrHKYCbPAYuR'
const SITES = {
  first: { 'index.html': '<!doctype html><title>first</title><body>first</body>', 'note.txt': 'the first note', 'other.txt': 'another file of the first folder' },
  second: { 'index.html': '<!doctype html><title>second</title><body>second</body>', 'note.txt': 'the second note' }
}
const ONE_HOUR = 60 * 60 * 1000

/** A content id nobody holds: well formed, and hashed from bytes no fixture has. */
const nobodys = async (): Promise<string> => CID.createV1(0x55, await sha256.digest(new TextEncoder().encode('no node holds this block'))).toString()
/** A key nobody published a record under, and a record that key signs. */
async function ownKey (): Promise<{ readonly name: string, readonly sign: (value: string, sequence: bigint) => Promise<Uint8Array> }> {
  const key = await generateKeyPair('Ed25519')
  return { name: CID.createV1(0x72, key.publicKey.toMultihash()).toString(base36), sign: async (value, sequence) => marshalIPNSRecord(await createIPNSRecord(key, value, sequence, ONE_HOUR)) }
}

let app: ElectronApplication
let chrome: Page
let ipfs: Awaited<ReturnType<typeof startFixtureGateway>>
let publicGateway: Awaited<ReturnType<typeof startFixtureGateway>>
const servers: AppServer[] = []

beforeAll(async () => {
  ipfs = await startFixtureGateway(SITES, { features: 'add,pin,providers,ipns-not-found-checked', ipnsKeys: ['first'] })
  publicGateway = await startFixtureGateway(SITES, { ipnsKeys: ['first'] })
  const launched = await launchShell({
    env: {
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
      ORIVON_TEST_IPFS_GATEWAYS: publicGateway.url,
      ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
      ORIVON_TEST_IPFS_NODE: ipfs.url,
      ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500'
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
  await ipfs.close()
  await publicGateway.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:ipfs-code-block-read] reads one raw block of a content id from the node, hashed against it, for the page\'s own partition or from the network alone with no partition sent, and refuses a block that does not hash, one nobody has and text that is no content id', async () => {
  const note = ipfs.blockOf('first', 'note.txt')
  const other = ipfs.blockOf('first', 'other.txt')
  ipfs.tamper('second', 'note.txt')
  const opened = await openSite(app, chrome, 'ipfs-block-read', [{ code: 'IPFS_0_3', groups: ['read'] }])
  servers.push(opened.site)
  const run = await runCode(opened.site, opened.view, 'IPFS_0_3', [
    { fn: 'block', args: [note] },
    { fn: 'block', args: [other, { network: true }] },
    { fn: 'block', args: [ipfs.roots['first']] },
    { fn: 'block', args: [ipfs.blockOf('second', 'note.txt')] },
    { fn: 'block', args: [await nobodys()] },
    { fn: 'block', args: ['not a content id'] },
    { fn: 'block', args: [note, { network: 'yes' }] },
    { fn: 'add', args: [{ $hex: '00' }] }
  ], READ)
  expect(run.functions?.slice().sort()).toEqual(['block', 'get', 'nameGet', 'nameRecord', 'providers', 'resolve', 'stat'])
  const [file, network, folder, tampered, nobody, malformed, badOptions, add] = run.steps
  expect(file?.ok && textOf(file.value)).toBe('the first note')
  expect(network?.ok && textOf(network.value)).toBe('another file of the first folder')
  // A folder's root block is a block like any other, and is answered as the node holds it.
  expect(folder?.ok && hexOf(folder.value).length).toBeGreaterThan(0)
  // A block one byte of which was changed on the way is never handed over, and a block no source has is not one either.
  expect(tampered).toEqual({ ok: false, code: 'unavailable' })
  expect(nobody).toEqual({ ok: false, code: 'unavailable' })
  expect(malformed).toEqual({ ok: false, code: 'invalid' })
  expect(badOptions).toEqual({ ok: false, code: 'invalid' })
  expect(add).toEqual({ ok: false, code: 'absent' })
  // The page's own read carried its partition and the read of the network alone carried none, so the node kept nothing for the page under it.
  const partitionsOf = (cid: string): Array<string | undefined> => ipfs.calls.filter((call) => call.path === `/ipfs/${cid}`).map((call) => call.partition)
  expect(partitionsOf(note)).toEqual([expect.stringMatching(/^[A-Za-z0-9_-]{43}$/)])
  expect(partitionsOf(other)).toEqual([undefined])
  expect(publicGateway.requests).toEqual([])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:ipfs-code-providers-lookup] lists who the node finds providing a content id with no partition sent, within the time and the number of peers the page names, and holds a site to one lookup at a time', async () => {
  const cid = ipfs.blockOf('first', 'note.txt')
  ipfs.setProviders(cid, [PEER_A, PEER_B], { complete: true })
  const opened = await openSite(app, chrome, 'ipfs-providers-lookup', [{ code: 'IPFS_0_3', groups: ['read'] }])
  servers.push(opened.site)
  const run = await runCode(opened.site, opened.view, 'IPFS_0_3', [
    { fn: 'providers', args: [cid] },
    { fn: 'providers', args: [cid, { timeoutMs: 2_000, max: 1 }] },
    { fn: 'providers', args: [await nobodys()] },
    { fn: 'providers', args: [cid, { max: 0 }] },
    { fn: 'providers', args: [cid, { timeoutMs: 500 }] },
    { fn: 'providers', args: ['not a content id'] }
  ], READ)
  const [all, one, nobody, noPeers, tooShort, malformed] = run.steps
  expect(all).toEqual({ ok: true, value: { count: 2, complete: true, peers: [PEER_A, PEER_B] } })
  expect(one).toEqual({ ok: true, value: { count: 2, complete: true, peers: [PEER_A] } })
  expect(nobody).toEqual({ ok: true, value: { count: 0, complete: true, peers: [] } })
  expect(noPeers).toEqual({ ok: false, code: 'invalid' })
  expect(tooShort).toEqual({ ok: false, code: 'invalid' })
  expect(malformed).toEqual({ ok: false, code: 'invalid' })
  // Whose partition asked is nobody's business of the network's: the node was sent none, and the page's time and number of peers went with the question.
  expect(ipfs.calls.filter((call) => call.path.startsWith('/orivon/providers/')).map((call) => call.partition)).toEqual([undefined, undefined, undefined])
  expect(ipfs.requests).toContain(`/orivon/providers/${cid}?timeoutMs=8000&max=20`)
  expect(ipfs.requests).toContain(`/orivon/providers/${cid}?timeoutMs=2000&max=1`)

  // A lookup of this site still runs: the next is `limit` and never reaches the node. A node that answers 429 is `limit` too.
  const release = ipfs.holdProviders()
  const running = runCode(opened.site, opened.view, 'IPFS_0_3', [{ fn: 'providers', args: [cid] }], READ)
  await expect.poll(() => ipfs.countOf(`/orivon/providers/${cid}`)).toBe(3)
  const asked = ipfs.countOf(`/orivon/providers/${cid}`)
  const second = await runCode(opened.site, opened.view, 'IPFS_0_3', [{ fn: 'providers', args: [cid] }], READ)
  expect(second.steps).toEqual([{ ok: false, code: 'limit' }])
  expect(ipfs.countOf(`/orivon/providers/${cid}`)).toBe(asked)
  release()
  expect((await running).steps[0]?.ok).toBe(true)
  ipfs.setProvidersBusy(true)
  const busy = await runCode(opened.site, opened.view, 'IPFS_0_3', [{ fn: 'providers', args: [cid] }], READ)
  ipfs.setProvidersBusy(false)
  expect(busy.steps).toEqual([{ ok: false, code: 'limit' }])
  expect(publicGateway.requests).toEqual([])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:ipfs-code-name-record-read] reads the signed record of an IPNS key exactly as the key signed it, says none for a name with no record and ended for one that ended, answers a record that points at another name, and refuses a name that is no key', async () => {
  const name = ipfs.keys['first']!
  const missing = await ownKey()
  const pointing = await ownKey()
  ipfs.serveRecord(pointing.name, await pointing.sign('/ipns/k51qzi5uqu5dgtwmsgn9hnlo4oj2zkg6dealewvsaq9h9gwd454si59i0vpl0s', 4n))
  const opened = await openSite(app, chrome, 'ipfs-name-record-read', [{ code: 'IPFS_0_3', groups: ['read'] }])
  servers.push(opened.site)
  const before = await runCode(opened.site, opened.view, 'IPFS_0_3', [
    { fn: 'nameRecord', args: [name] },
    { fn: 'nameRecord', args: [missing.name] },
    { fn: 'nameRecord', args: [pointing.name] },
    { fn: 'nameRecord', args: ['docs.example'] },
    { fn: 'nameRecord', args: [name.toUpperCase()] },
    { fn: 'nameRecord', args: [] }
  ], READ)
  const [found, none, pointed, dns, spelled, nothing] = before.steps
  expect(found?.ok && found.value).toMatchObject({ state: 'found', value: `/ipfs/${ipfs.roots['first']}`, sequence: 1 })
  const record = found?.ok ? unmarshalIPNSRecord(Buffer.from(hexOf((found.value as { record: unknown }).record), 'hex')) : undefined
  expect(record?.value).toBe(`/ipfs/${ipfs.roots['first']}`)
  expect(record?.sequence).toBe(1n)
  expect(found?.ok && (found.value as { validUntil: number }).validUntil).toBeGreaterThan(Date.now())
  expect(none).toEqual({ ok: true, value: { state: 'none' } })
  // A record whose value is another name, which a read of the content behind it would have refused, is answered as the key signed it.
  expect(pointed?.ok && pointed.value).toMatchObject({ state: 'found', value: '/ipns/k51qzi5uqu5dgtwmsgn9hnlo4oj2zkg6dealewvsaq9h9gwd454si59i0vpl0s', sequence: 4 })
  expect(dns).toEqual({ ok: false, code: 'invalid' })
  expect(spelled).toEqual({ ok: false, code: 'invalid' })
  expect(nothing).toEqual({ ok: false, code: 'invalid' })

  // The key is republished at the next sequence and then with a record that has already ended: the read follows the first, and says `ended` of the second.
  await ipfs.republish('first', 'second')
  const newer = await runCode(opened.site, opened.view, 'IPFS_0_3', [{ fn: 'nameRecord', args: [name] }], READ)
  expect(newer.steps[0]?.ok && newer.steps[0].value).toMatchObject({ state: 'found', value: `/ipfs/${ipfs.roots['second']}`, sequence: 2 })
  await ipfs.republish('first', 'second', -ONE_HOUR)
  const ended = await runCode(opened.site, opened.view, 'IPFS_0_3', [{ fn: 'nameRecord', args: [name] }], READ)
  expect(ended.steps[0]).toEqual({ ok: true, value: { state: 'ended', sequence: 3, validUntil: expect.any(Number) } })
  // The records came from the node the browser runs, with the page's partition, and a public gateway was never asked for them.
  expect(ipfs.calls.filter((call) => call.path === `/ipns/${name}`).every((call) => typeof call.partition === 'string')).toBe(true)
  expect(publicGateway.requests).toEqual([])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('the bug report counts the reads above by kind and by how each ended, as closed words and whole counts, and says nothing of the content id, the name or the peer', async () => {
  type Reads = Record<string, Record<string, number>>
  const readsOf = async (): Promise<{ readonly text: string, readonly reads: Reads | undefined }> => {
    const text = await readReportText(app, chrome)
    return { text, reads: (JSON.parse(text) as { diagnostics: { packages?: { ipfs?: { reads?: Reads } } } }).diagnostics.packages?.ipfs?.reads }
  }
  // The page tells its counts within a couple of seconds of the call that made them: the report is read until every kind of read is in it.
  let read = await readsOf()
  expect(await waitFor(async () => { read = await readsOf(); return READ_GROUPS.every((group) => (read.reads?.[group]?.['started'] ?? 0) > 0) }, 30_000), JSON.stringify(read.reads)).toBe(true)
  const reads = read.reads as Reads
  expect(Object.keys(reads)).toEqual([...READ_GROUPS])
  for (const group of READ_GROUPS) {
    const counts = reads[group] as Record<string, number>
    expect(Object.keys(counts).every((ending) => (READ_ENDINGS as readonly string[]).includes(ending)), `${group}: ${JSON.stringify(counts)}`).toBe(true)
    // Every read that was asked has ended by now, and is counted once: as answered or under the word of its failure.
    const ended = Object.entries(counts).filter(([ending]) => ending !== 'started').reduce((sum, [, count]) => sum + count, 0)
    expect(ended, `${group}: ${JSON.stringify(counts)}`).toBe(counts['started'])
    expect(counts['answered'], group).toBeGreaterThan(0)
    expect(counts['refused'], `${group} refused what is not a content id or a key`).toBeGreaterThan(0)
  }
  expect(reads['block']?.['not-found'], 'a block nobody holds').toBeGreaterThan(0)
  expect(reads['block']?.['unverifiable'], 'a block that does not hash to its content id').toBeGreaterThan(0)
  for (const secret of [PEER_A, PEER_B, ipfs.keys['first']!, ipfs.roots['first']!, ipfs.blockOf('first', 'note.txt')]) expect(read.text).not.toContain(secret)
}, QA_TEST_TIMEOUT_MS)
