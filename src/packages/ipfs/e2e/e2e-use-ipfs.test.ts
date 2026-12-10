// What a page gets from IPFS_0_1 through orivon.use, from a real page in the real shell, against a fixture that stands in for the
// IPFS node Orivon runs: it reads files whose every block is checked against its content id and refuses what is not, keeps files
// the page adds and pins in that site's own space only, and holds the handle to the groups the person allowed. The fixture
// advertises add and pin, serves blocks by content id, and a public gateway fixture beside it must never be asked.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-use-ipfs.test.ts
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import * as raw from 'multiformats/codecs/raw'
import { sha256 } from 'multiformats/hashes/sha2'
import type { ElectronApplication, Page } from 'playwright'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { codePartition } from '../../../main/verifier/verifier-requests.js'
import { partitionStoreKey } from '../../../protocols/verifier-host/partition-key.js'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, switchRow, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { activeTabId, closeSiteTab, deleteButton } from '../../../../test/support/web3site-data-support.js'
import { devGrant, grantRequest, manifestOf, openSettings } from '../../../../test/support/web3sites-kept-support.js'
import { openWeb3site } from '../../../../test/support/web3sites-support.js'
import { runCommand } from '../../../../test/support/auth-support.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { askUseTracked, bytesOf, openSite, readRows, runCode, textOf, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, StepOutcome } from '../../../../test/integrations/code-support.js'

const CODE = 'IPFS_0_1'
const READ_AND_STORE = [{ code: CODE, groups: ['read', 'store'] }]
const NOTE = 'a note read from IPFS'
const INNER = 'a file in a folder'
const SINGLE = 'a file that is the whole content'
const OVER_THE_LIMIT = 4 * 1024 * 1024 + 1
const INDEX = '<!doctype html><title>docs</title><body>docs</body>'
const BAD = 'bytes the fixture will change'
const BARE = 'a file of a folder with no index'
const SITES = {
  docs: {
    'index.html': INDEX,
    'note.txt': NOTE,
    'deep/inner.txt': INNER,
    'bad.txt': BAD,
    'big.bin': new Uint8Array(OVER_THE_LIMIT).fill(7)
  },
  bare: { 'a.txt': BARE, 'sub/b.txt': 'b' },
  single: SINGLE
}

const cidOf = async (bytes: Uint8Array): Promise<string> => CID.createV1(raw.code, await sha256.digest(bytes)).toString()

let app: ElectronApplication
let chrome: Page
let node: Awaited<ReturnType<typeof startFixtureGateway>>
let publicGateway: Awaited<ReturnType<typeof startFixtureGateway>>
const servers: AppServer[] = []

beforeAll(async () => {
  node = await startNamedGateway(SITES, { features: 'add,pin' })
  publicGateway = await startNamedGateway(SITES)
  node.tamper('docs', 'bad.txt')
  const launched = await launchShell({
    env: {
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
      ...ipfsGatewayEnv(publicGateway),
      ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
      ORIVON_TEST_IPFS_NODE: node.url,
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
  await node.close()
  await publicGateway.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function newSite (id: string, grants = READ_AND_STORE): Promise<{ site: AppServer, view: Page }> {
  const opened = await openSite(app, chrome, id, grants)
  servers.push(opened.site)
  return opened
}

/** The tab shows one site at a time: a site opened after another has the tab, so a site is shown again before it is asked anything. */
const shown = async (opened: { readonly site: AppServer }): Promise<Page> => await visit(app, chrome, `${opened.site.origin}/`)

// Before the read of the altered file, the last test of this file: once a block has failed its hash the node is not asked for 30 s, whatever the site, so a read in a test that came after it would wait for the node to be asked again (a keep's read-back has a reader of its own and is not held).
it('[app:ipfs-code-stat-kind] says a folder is a folder with or without an index.html, a file by its size, and a path below the root by what it is, a file over 4 MiB included, and a folder is still no file to get', async () => {
  const { site, view } = await newSite('ipfs-stat')
  const docs = node.roots['docs']!
  const bare = node.roots['bare']!
  const run = await runCode(site, view, CODE, [
    { fn: 'stat', args: [docs] },
    { fn: 'stat', args: [bare] },
    { fn: 'stat', args: [docs, 'note.txt'] },
    { fn: 'stat', args: [docs, 'deep'] },
    { fn: 'stat', args: [docs, '/deep/inner.txt'] },
    { fn: 'stat', args: [docs, 'big.bin'] },
    { fn: 'stat', args: [node.roots['single']!] },
    { fn: 'stat', args: [docs, 'nowhere.txt'] },
    { fn: 'get', args: [bare] }
  ])

  const [withIndex, withoutIndex, note, deep, inner, big, single, missing, folderRead] = run.steps
  // A folder's size is its cumulative size: the bytes of every file under it and the nodes that link them, so a little over the bytes of its files.
  const stated = (step: StepOutcome | undefined): { kind?: string, size?: number } => step?.ok === true ? step.value as { kind?: string, size?: number } : {}
  const FILES = { docs: INDEX.length + NOTE.length + INNER.length + BAD.length + OVER_THE_LIMIT, bare: BARE.length + 1 }
  expect(stated(withIndex).kind).toBe('directory')
  expect(stated(withIndex).size).toBeGreaterThanOrEqual(FILES.docs)
  expect(stated(withIndex).size).toBeLessThan(FILES.docs + 4096)
  expect(stated(withoutIndex).kind).toBe('directory')
  expect(stated(withoutIndex).size).toBeGreaterThanOrEqual(FILES.bare)
  expect(stated(withoutIndex).size).toBeLessThan(FILES.bare + 1024)
  expect(note).toEqual({ ok: true, value: { size: NOTE.length, kind: 'file' } })
  expect(stated(deep).kind).toBe('directory')
  expect(inner).toEqual({ ok: true, value: { size: INNER.length, kind: 'file' } })
  expect(big).toEqual({ ok: true, value: { size: OVER_THE_LIMIT, kind: 'file' } })
  expect(single).toEqual({ ok: true, value: { size: SINGLE.length, kind: 'file' } })
  expect(missing).toEqual({ ok: false, code: 'unavailable' })
  expect(folderRead).toEqual({ ok: false, code: 'invalid' })
  expect(publicGateway.requests).toEqual([])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:ipfs-code-add-pin-local] adds bytes to the IPFS node and gets their content id, pins and unpins it, and sees only what its own site added and pinned', async () => {
  const { site, view } = await newSite('ipfs-keep')
  const payload = Buffer.from('bytes a page keeps on this computer through IPFS')
  const cid = await cidOf(payload)
  const unserved = await cidOf(Buffer.from('content nobody serves'))

  const added = await runCode(site, view, CODE, [
    { fn: 'add', args: [bytesOf(payload)] },
    { fn: 'get', args: [cid] },
    { fn: 'pins' },
    { fn: 'pin', args: [cid] },
    { fn: 'pin', args: [unserved] },
    { fn: 'pins' }
  ])
  const [add, readBack, pinsBefore, pin, pinUnserved, pinsAfter] = added.steps
  // The content id is the one the bytes have, and the bytes are readable at once; adding keeps nothing pinned.
  expect(add).toEqual({ ok: true, value: { cid } })
  expect(readBack?.ok && textOf(readBack.value)).toBe(payload.toString())
  expect(pinsBefore).toEqual({ ok: true, value: [] })
  expect(pin).toEqual({ ok: true, value: { cid, bytes: payload.length } })
  // A function of the store group writes: whatever the node says of it, a failure that is not the page's to fix or a bound is told `timeout`, since what was sent may have left and no other provider is handed it (docs/architecture/integration-hosting.md).
  expect(pinUnserved).toEqual({ ok: false, code: 'timeout' })
  expect(pinsAfter).toEqual({ ok: true, value: [cid] })

  // Another site has its own space: it sees nothing this one pinned.
  const other = await newSite('ipfs-keep-other')
  expect((await runCode(other.site, other.view, CODE, [{ fn: 'pins' }])).steps).toEqual([{ ok: true, value: [] }])

  const again = await shown({ site })
  const released = await runCode(site, again, CODE, [{ fn: 'pins' }, { fn: 'unpin', args: [cid] }, { fn: 'pins' }])
  expect(released.steps).toEqual([{ ok: true, value: [cid] }, { ok: true, value: true }, { ok: true, value: [] }])

  // The node is trusted to store, not to name: a content id that is not the bytes' own is never handed to the page.
  node.lieOnNextAdd(await cidOf(Buffer.from('other bytes than were added')))
  const lied = await runCode(site, again, CODE, [{ fn: 'add', args: [bytesOf('bytes the node names wrongly')] }])
  expect(lied.steps).toEqual([{ ok: false, code: 'timeout' }])
  expect(publicGateway.requests).toEqual([])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:use-only-granted-groups] a handle holds only the functions of the groups the person allowed, and a page that narrows its ask gets no more than it named', async () => {
  const { site, view } = await newSite('ipfs-groups', [])
  const asked = askUseTracked(site, view, [CODE])
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')
  const rows = await readRows(panel)
  expect(rows.map((row) => row.id)).toEqual(['r0', 'r1'])

  // Only the read row is left on: the broader row, the one that keeps files, comes first.
  expect(rows.map((row) => row.words)).toEqual(['Keep files on this computer through IPFS', 'Read files from IPFS'])
  await switchRow(panel, 'r0', false)
  await answerQuestion(app, 'Allow on this site')
  const outcome = await asked.outcome
  expect(outcome).toMatchObject({ handles: [{ code: CODE }] })
  expect('handles' in outcome && outcome.handles[0]?.functions.slice().sort()).toEqual(['get', 'stat'])

  // The page cannot add or pin: the handle holds no such function, and what the read group offers still works.
  const docs = node.roots['docs']!
  const readOnly = await runCode(site, view, CODE, [{ fn: 'add', args: [bytesOf('x')] }, { fn: 'pin', args: [docs] }, { fn: 'pins' }, { fn: 'get', args: [docs, 'note.txt'] }], { groups: ['read'] })
  expect(readOnly.functions?.slice().sort()).toEqual(['get', 'stat'])
  expect(readOnly.steps.slice(0, 3)).toEqual([{ ok: false, code: 'absent' }, { ok: false, code: 'absent' }, { ok: false, code: 'absent' }])
  expect(readOnly.steps[3]?.ok && textOf(readOnly.steps[3].value)).toBe(NOTE)
  expect(await questionGone(app)).toBe(true)

  // A site that holds both groups and asks only for read is handed the read functions alone.
  const both = await newSite('ipfs-groups-narrowed')
  const narrowed = await runCode(both.site, both.view, CODE, [{ fn: 'add', args: [bytesOf('x')] }], { groups: ['read'] })
  expect(narrowed.functions?.slice().sort()).toEqual(['get', 'stat'])
  expect(narrowed.steps).toEqual([{ ok: false, code: 'absent' }])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:integration-hears-the-spaces-the-browser-retired] lets go of what a site kept in the IPFS node once the person deletes the site, and a site read again afterwards starts afresh', async () => {
  const { site, view } = await newSite('ipfs-forgotten')
  const payload = Buffer.from('bytes a page keeps until the person deletes it')
  const cid = await cidOf(payload)
  const kept = await runCode(site, view, CODE, [{ fn: 'add', args: [bytesOf(payload)] }, { fn: 'pin', args: [cid] }, { fn: 'pins' }])
  expect(kept.steps[2]).toEqual({ ok: true, value: [cid] })
  // The node holds the pin under the stamp of the site's space, the one the browser handed the page: the stamp the Delete retires.
  const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
  const { salt } = JSON.parse(readFileSync(join(userData, 'verifier', 'ipfs-node-partition-salt.json'), 'utf8')) as { salt: string }
  const stamp = partitionStoreKey(salt, codePartition(site.origin, 0))
  expect(node.pinsOf(stamp)).toEqual([cid])
  const tab = await activeTabId(chrome)
  await runCommand(chrome, 'tab.new')
  await closeSiteTab(app, chrome, tab, site.origin)
  await devGrant(app, grantRequest(site.origin, manifestOf('app.orivon.forgotten.ipfs', 'Forgotten site')))

  // The browser retires the space it kept for the site and tells the IPFS package, which lets go of every pin the node held in it.
  const settings = await openSettings(app, chrome, '/apps')
  const row = await openWeb3site(settings, 'Forgotten site')
  const remove = deleteButton(row)
  await remove.click()
  await remove.click()
  expect(await waitFor(async () => await settings.locator('li.w3s-site', { hasText: 'Forgotten site' }).count() === 0, 60_000)).toBe(true)

  // The page lets go in the background, after the Delete answered: the node holds no pin under the stamp the site had.
  expect(await waitFor(async () => node.pinsOf(stamp).length === 0, 90_000), 'the page let go of the pin the site kept under its old stamp').toBe(true)

  // The same origin opened again is a site with a space of its own again: nothing it pinned before is listed.
  const again = await newSite('ipfs-forgotten')
  const afterwards = await runCode(again.site, again.view, CODE, [{ fn: 'pins' }])
  expect(afterwards.steps).toEqual([{ ok: true, value: [] }])
  expect(publicGateway.requests).toEqual([])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:ipfs-code-get-verified] [app:integration-limit-ends-the-walk-as-limit] reads a file of IPFS content by content id and path, checks every block against it, and refuses a file that differs, a file over 4 MiB and a path that leaves the content', async () => {
  const { site, view } = await newSite('ipfs-get')
  const docs = node.roots['docs']!
  const single = node.roots['single']!
  // The node is the only source of blocks, and one that sent a block failing its hash is not asked again for that site, so the read of the altered file comes last.
  const run = await runCode(site, view, CODE, [
    { fn: 'get', args: [docs, 'note.txt'] },
    { fn: 'get', args: [docs, '/deep/inner.txt'] },
    { fn: 'get', args: [single] },
    { fn: 'stat', args: [docs, 'note.txt'] },
    { fn: 'get', args: [docs, 'big.bin'] },
    { fn: 'get', args: [docs, '../note.txt'] },
    { fn: 'get', args: ['not a content id'] },
    { fn: 'get', args: [docs, 'bad.txt'] }
  ])

  expect(run.functions?.slice().sort()).toEqual(['add', 'get', 'pin', 'pins', 'stat', 'unpin'])
  const [note, inner, whole, stat, big, leaving, malformed, tampered] = run.steps
  expect(note?.ok && textOf(note.value)).toBe(NOTE)
  expect(inner?.ok && textOf(inner.value)).toBe(INNER)
  expect(whole?.ok && textOf(whole.value)).toBe(SINGLE)
  expect(stat).toEqual({ ok: true, value: { size: NOTE.length, kind: 'file' } })
  // A block whose bytes are not the ones its content id names is never handed to the page: the read is unavailable, as for a node that cannot serve.
  expect(tampered).toEqual({ ok: false, code: 'unavailable' })
  expect(big).toEqual({ ok: false, code: 'limit' })
  expect(leaving).toEqual({ ok: false, code: 'invalid' })
  expect(malformed).toEqual({ ok: false, code: 'invalid' })

  // The blocks came from the node, and a read for code never goes to a public gateway.
  expect(node.requests.some((request) => request.startsWith(`/ipfs/${node.blockOf('docs', 'note.txt')}`))).toBe(true)
  expect(publicGateway.requests).toEqual([])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
