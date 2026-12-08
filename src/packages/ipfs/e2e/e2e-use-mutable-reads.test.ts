// What a page reads of a name that changes through orivon.use, from a real page in the real shell, against fixture nodes (the Swarm one at the port the package's declaration lists): IPFS_0_3
// reads the content an IPNS key points at now (`nameGet`, and `resolve` for its content id and sequence), and SWARM_0_3 reads the file
// of the newest update of a Swarm feed (`feedGet`). Each read is the address bar's own check (a signed record at a sequence that never
// goes back, or a feed update signed by the feed's owner), and a public gateway beside the node must never be asked.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-use-mutable-reads.test.ts
import { generateKeyPair } from '@libp2p/crypto/keys'
import { base36 } from 'multiformats/bases/base36'
import { CID } from 'multiformats/cid'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { listSwarmNode, startSwarmNode } from '../../../../test/support/swarm-fixture.js'
import { openSite, runCode, textOf, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer } from '../../../../test/integrations/code-support.js'

/** The page asks for the read group alone: a handle asked for with no options holds every group of the code, and a site holding fewer is asked a question. */
const READ = { groups: ['read'] } as const
const FEED_KEY = `0x${'42'.repeat(32)}` as const
const FEED_TOPIC = 'ab'.repeat(32)
const SITES = {
  first: { 'index.html': '<!doctype html><title>first</title><body>first</body>', 'note.txt': 'the first note', 'deep/inner.txt': 'inside the first folder' },
  second: { 'index.html': '<!doctype html><title>second</title><body>second</body>', 'note.txt': 'the second note' }
}
/** A key nobody published a record under: a well-formed name the node has nothing for. */
const unpublishedKey = async (): Promise<string> => CID.createV1(0x72, (await generateKeyPair('Ed25519')).publicKey.toMultihash()).toString(base36)

let app: ElectronApplication
let chrome: Page
let ipfs: Awaited<ReturnType<typeof startFixtureGateway>>
let publicGateway: Awaited<ReturnType<typeof startFixtureGateway>>
let swarm: Awaited<ReturnType<typeof startSwarmNode>>
let listing: Awaited<ReturnType<typeof listSwarmNode>>
const servers: AppServer[] = []

beforeAll(async () => {
  ipfs = await startFixtureGateway(SITES, { features: 'add,pin', ipnsKeys: ['first'] })
  publicGateway = await startFixtureGateway(SITES, { ipnsKeys: ['first'] })
  swarm = await startSwarmNode()
  listing = await listSwarmNode()
  const launched = await launchShell({
    env: {
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
      ORIVON_TEST_IPFS_GATEWAYS: publicGateway.url,
      ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
      ORIVON_TEST_IPFS_NODE: ipfs.url,
      ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500',
      ...listing.env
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
  await swarm.close()
  listing.dispose()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:ipfs-code-name-read] reads the file an IPNS key points at now and the content id and sequence of its record, follows the name when it is republished, and refuses what is no key, a path that leaves the content and a name with no record', async () => {
  const name = ipfs.keys['first']!
  const nobodys = await unpublishedKey()
  const opened = await openSite(app, chrome, 'ipfs-name-read', [{ code: 'IPFS_0_3', groups: ['read'] }])
  servers.push(opened.site)
  const before = await runCode(opened.site, opened.view, 'IPFS_0_3', [
    { fn: 'nameGet', args: [name, 'note.txt'] },
    { fn: 'nameGet', args: [name, '/deep/inner.txt'] },
    { fn: 'resolve', args: [name] },
    { fn: 'get', args: [ipfs.roots['first'], 'note.txt'] },
    { fn: 'nameGet', args: ['docs.example', 'note.txt'] },
    { fn: 'nameGet', args: [name, '../note.txt'] },
    { fn: 'nameGet', args: [nobodys, 'note.txt'] },
    { fn: 'add', args: [{ $hex: '00' }] }
  ], READ)
  expect(before.functions?.slice().sort()).toEqual(['block', 'get', 'nameGet', 'nameRecord', 'providers', 'resolve', 'stat'])
  const [note, inner, resolved, byId, dns, leaving, nobody, add] = before.steps
  expect(note?.ok && textOf(note.value)).toBe('the first note')
  expect(inner?.ok && textOf(inner.value)).toBe('inside the first folder')
  expect(resolved).toEqual({ ok: true, value: { cid: ipfs.roots['first'], sequence: 1 } })
  // The content id `resolve` answered reads the same file through `get`, so several files are read from one state of the name.
  expect(byId?.ok && textOf(byId.value)).toBe('the first note')
  // A DNS name is no key: the read refuses it before it asks anyone, and so does a path that leaves the content.
  expect(dns).toEqual({ ok: false, code: 'invalid' })
  expect(leaving).toEqual({ ok: false, code: 'invalid' })
  expect(nobody).toEqual({ ok: false, code: 'unavailable' })
  expect(add).toEqual({ ok: false, code: 'absent' })

  // The key is republished at the next sequence: the next read follows it, as a page that was updated is read as it is now.
  await ipfs.republish('first', 'second')
  const after = await runCode(opened.site, opened.view, 'IPFS_0_3', [
    { fn: 'nameGet', args: [name, 'note.txt'] },
    { fn: 'resolve', args: [name] }
  ], READ)
  expect(after.steps[0]?.ok && textOf(after.steps[0].value)).toBe('the second note')
  expect(after.steps[1]).toEqual({ ok: true, value: { cid: ipfs.roots['second'], sequence: 2 } })
  // The record came from the node the browser runs and a public gateway was never asked for it.
  expect(ipfs.requests.some((request) => request.includes(`/ipns/${name}`))).toBe(true)
  expect(publicGateway.requests).toEqual([])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:ipfs-code-name-read-is-granted] the handle of IPFS_0_3 holds the name reads only for the read group, so a site that was allowed the store group alone has neither', async () => {
  const opened = await openSite(app, chrome, 'ipfs-name-store-only', [{ code: 'IPFS_0_3', groups: ['store'] }])
  servers.push(opened.site)
  const run = await runCode(opened.site, opened.view, 'IPFS_0_3', [
    { fn: 'nameGet', args: [ipfs.keys['first']!, 'note.txt'] },
    { fn: 'resolve', args: [ipfs.keys['first']!] }
  ], { groups: ['store'] })
  expect(run.functions?.slice().sort()).toEqual(['add', 'importBegin', 'importChunk', 'importEnd', 'pin', 'pins', 'unpin'])
  expect(run.steps).toEqual([{ ok: false, code: 'absent' }, { ok: false, code: 'absent' }])
}, QA_TEST_TIMEOUT_MS)

it('[app:swarm-code-feed-get] reads the file of the newest update of a Swarm feed with the owner\'s signature checked, reads the update that landed after the first read, and refuses what is no feed manifest, no reference and a path that leaves the content', async () => {
  const one = swarm.addSite({ 'index.html': '<!doctype html><title>one</title>', 'data.txt': 'data one' })
  const two = swarm.addSite({ 'index.html': '<!doctype html><title>two</title>', 'data.txt': 'data two' })
  const feed = swarm.addFeed({ privateKey: FEED_KEY, topic: FEED_TOPIC })
  await feed.publish(one)
  const opened = await openSite(app, chrome, 'swarm-feed-read', [{ code: 'SWARM_0_3', groups: ['read'] }])
  servers.push(opened.site)
  const first = await runCode(opened.site, opened.view, 'SWARM_0_3', [
    { fn: 'feedGet', args: [feed.manifest, 'data.txt'] },
    { fn: 'feedGet', args: [one, 'data.txt'] },
    { fn: 'get', args: [one, 'data.txt'] },
    { fn: 'feedGet', args: ['not a reference', 'data.txt'] },
    { fn: 'feedGet', args: [feed.manifest, '../data.txt'] },
    { fn: 'upload', args: [one] }
  ], READ)
  expect(first.functions?.slice().sort()).toEqual(['feedGet', 'get'])
  const [newest, notAFeed, plain, malformed, leaving, upload] = first.steps
  expect(newest?.ok && textOf(newest.value)).toBe('data one')
  // The reference of a site is no feed: the read does not take a plain site for one, as it would be answered with no update to check.
  expect(notAFeed).toEqual({ ok: false, code: 'invalid' })
  expect(plain?.ok && textOf(plain.value)).toBe('data one')
  expect(malformed).toEqual({ ok: false, code: 'invalid' })
  expect(leaving).toEqual({ ok: false, code: 'invalid' })
  expect(upload).toEqual({ ok: false, code: 'absent' })

  // The owner moves the feed on: the next read is the newer update's file, never the one it read before.
  await feed.publish(two)
  const later = await runCode(opened.site, opened.view, 'SWARM_0_3', [{ fn: 'feedGet', args: [feed.manifest, 'data.txt'] }], READ)
  expect(later.steps[0]?.ok && textOf(later.steps[0].value)).toBe('data two')
  expect(swarm.requests.some((request) => request.startsWith('/chunks/'))).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
