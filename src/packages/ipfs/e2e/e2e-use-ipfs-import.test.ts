// What a page gets from IPFS_0_2 through orivon.use, from a real page in the real shell, against a fixture that stands in for the IPFS
// node Orivon runs: it hands a folder it built to the node as a CAR in several chunks, is answered the root the CAR names (the content id
// a reference importer gives the same folder), reads the folder back through the handle, cannot finish an import another site began, and
// is told `unavailable` by a node that does not advertise the import. A folder past one CAR comes in parts, the later CAR leaving out the
// blocks the site already keeps, and what a site keeps in all is bounded. The fixture advertises add, pin and car; a public gateway fixture
// beside it must never be asked.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-use-ipfs-import.test.ts
import * as dagPb from '@ipld/dag-pb'
import { UnixFS } from 'ipfs-unixfs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import * as raw from 'multiformats/codecs/raw'
import { sha256 } from 'multiformats/hashes/sha2'
import type { ElectronApplication, Page } from 'playwright'
import { carOf, carOfDag } from '../../../protocols/ipfs/tests/car.test-helpers.js'
import { buildDag } from '../../../protocols/ipfs/tests/dag.test-helpers.js'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { bytesOf, openSite, runCode, textOf, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer } from '../../../../test/integrations/code-support.js'

const CODE = 'IPFS_0_2'
const READ_AND_STORE = [{ code: CODE, groups: ['read', 'store'] }]

/** Asks for the groups this spec uses, as an app that names them does, so a group the code gains later is not asked of it. */
const run: typeof runCode = async (server, view, code, steps, options = { groups: ['read', 'store'] }) => await runCode(server, view, code, steps, options)
const FOLDER = {
  'index.html': '<!doctype html><title>a folder</title><body>a folder a page built</body>',
  'notes/a.txt': 'ab'.repeat(3000),
  'notes/b.txt': 'a second file'
}
const CHUNK = 2500
/** What the fixture node lets one site keep in all: a few folders of the sizes this spec imports. */
const PIN_CAP = 30_000

let app: ElectronApplication
let chrome: Page
let node: Awaited<ReturnType<typeof startFixtureGateway>>
let publicGateway: Awaited<ReturnType<typeof startFixtureGateway>>
const servers: AppServer[] = []

beforeAll(async () => {
  node = await startNamedGateway({}, { features: 'add,pin,car', pinCapBytes: PIN_CAP })
  publicGateway = await startNamedGateway({})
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

async function newSite (id: string): Promise<{ site: AppServer, view: Page }> {
  const opened = await openSite(app, chrome, id, READ_AND_STORE)
  servers.push(opened.site)
  return opened
}

/** The tab shows one site at a time: a site opened after another has the tab, so a site is shown again before it is asked anything. */
const shown = async (opened: { readonly site: AppServer }): Promise<Page> => await visit(app, chrome, `${opened.site.origin}/`)
const cidOf = async (bytes: Uint8Array): Promise<string> => CID.createV1(raw.code, await sha256.digest(bytes)).toString()
const importsAsked = (): number => node.requests.filter((request) => request === '/orivon/import').length

it('[app:ipfs-code-import-folder] keeps a folder the page built as a CAR sent in chunks, answers the root the CAR names, reads it back, lets only the site that began an import finish it, and is told unavailable by a node that does not import', async () => {
  const dag = await buildDag(FOLDER)
  const root = dag.root.toString()
  const car = carOfDag(dag)
  const keptBytes = [...dag.blocks.values()].reduce((sum, block) => sum + block.length, 0)
  const chunks: Uint8Array[] = []
  for (let at = 0; at < car.length; at += CHUNK) chunks.push(car.subarray(at, at + CHUNK))
  expect(chunks.length).toBeGreaterThan(2)

  const { site, view } = await newSite('ipfs-import')
  const imported = await run(site, view, CODE, [
    { fn: 'importBegin', args: ['folder', car.length] },
    ...chunks.map((chunk) => ({ fn: 'importChunk', args: ['folder', bytesOf(chunk)] })),
    { fn: 'importEnd', args: ['folder'] },
    { fn: 'get', args: [root, 'notes/a.txt'] },
    { fn: 'get', args: [root, 'notes/b.txt'] },
    { fn: 'pins' }
  ])
  expect(imported.functions?.slice().sort()).toEqual(['add', 'get', 'importBegin', 'importChunk', 'importEnd', 'pin', 'pins', 'stat', 'unpin'])
  const [begin, ...rest] = imported.steps
  const [end, readA, readB, pins] = rest.slice(chunks.length)
  expect(begin).toEqual({ ok: true, value: { chunkBytes: 960 * 1024 } })
  expect(rest.slice(0, chunks.length)).toEqual(chunks.map((_chunk, index) => ({ ok: true, value: { received: Math.min((index + 1) * CHUNK, car.length) } })))
  // The root is the content id a reference importer gives the same folder, and the node kept every block it holds.
  expect(end).toEqual({ ok: true, value: { cid: root, bytes: keptBytes } })
  expect(readA?.ok && textOf(readA.value)).toBe(FOLDER['notes/a.txt'])
  expect(readB?.ok && textOf(readB.value)).toBe(FOLDER['notes/b.txt'])
  expect(pins).toEqual({ ok: true, value: [root] })
  expect(importsAsked()).toBe(1)

  // An import belongs to the site that began it: another site's id is its own, and it cannot add to or finish this one.
  const first = await newSite('ipfs-import-first')
  const second = await newSite('ipfs-import-second')
  const began = await run(first.site, await shown(first), CODE, [{ fn: 'importBegin', args: ['shared-id', car.length] }, { fn: 'importChunk', args: ['shared-id', bytesOf(chunks[0] as Uint8Array)] }])
  expect(began.steps.map((step) => step.ok)).toEqual([true, true])
  const intruder = await run(second.site, await shown(second), CODE, [{ fn: 'importChunk', args: ['shared-id', bytesOf(chunks[1] as Uint8Array)] }, { fn: 'importEnd', args: ['shared-id'] }])
  expect(intruder.steps).toEqual([{ ok: false, code: 'invalid' }, { ok: false, code: 'invalid' }])
  const finished = await run(first.site, await shown(first), CODE, [...chunks.slice(1).map((chunk) => ({ fn: 'importChunk', args: ['shared-id', bytesOf(chunk)] })), { fn: 'importEnd', args: ['shared-id'] }])
  expect(finished.steps.at(-1)).toEqual({ ok: true, value: { cid: root, bytes: keptBytes } })
  expect(importsAsked()).toBe(2)

  // A CAR that does not hold the blocks of the folder under its root, and the site does not keep them either, is refused as a bad request, and one that stops short of its bytes is too.
  const strange = await buildDag({ 'a.txt': 'a folder this site never imported', 'b.txt': 'nor this file of it' })
  const partial = carOf([strange.root], [[strange.root, strange.blocks.get(strange.root.toString()) as Uint8Array]])
  const again = await shown({ site })
  const incomplete = await run(site, again, CODE, [
    { fn: 'importBegin', args: ['partial', partial.length] },
    { fn: 'importChunk', args: ['partial', bytesOf(partial)] },
    { fn: 'importEnd', args: ['partial'] },
    { fn: 'importBegin', args: ['short', car.length] },
    { fn: 'importChunk', args: ['short', bytesOf(chunks[0] as Uint8Array)] },
    { fn: 'importEnd', args: ['short'] }
  ])
  expect(incomplete.steps.map((step) => step.ok ? 'ok' : step.code)).toEqual(['ok', 'ok', 'invalid', 'ok', 'ok', 'invalid'])

  // The node is trusted to store, not to name: a root other than the CAR's is never handed to the page.
  node.lieOnNextImport(await cidOf(Buffer.from('other content than the CAR holds')))
  const lied = await run(site, again, CODE, [{ fn: 'importBegin', args: ['lied', car.length] }, ...chunks.map((chunk) => ({ fn: 'importChunk', args: ['lied', bytesOf(chunk)] })), { fn: 'importEnd', args: ['lied'] }])
  // The import writes: a failure that is not the page's to fix or a bound is told `timeout`, since what was sent may have left and no other provider is handed it (docs/architecture/integration-hosting.md).
  expect(lied.steps.at(-1)).toEqual({ ok: false, code: 'timeout' })

  // A node of an older build does not advertise the import: the CAR is never sent to it, and the page is told it cannot.
  node.setFeatures('add,pin')
  const before = importsAsked()
  const older = await run(site, again, CODE, [{ fn: 'importBegin', args: ['older', car.length] }, ...chunks.map((chunk) => ({ fn: 'importChunk', args: ['older', bytesOf(chunk)] })), { fn: 'importEnd', args: ['older'] }])
  // Nothing was sent to it, so the page ends the import `unavailable`, and no other provider is handed it: an import is held by the node it began at.
  expect(older.steps.at(-1)).toEqual({ ok: false, code: 'unavailable' })
  expect(importsAsked()).toBe(before)
  node.setFeatures('add,pin,car')

  expect(publicGateway.requests).toEqual([])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 3)

/** A folder that links the folder `inner` (its blocks left out of the CAR) and holds one file of its own, and the CAR of just the blocks it adds. */
async function partOver (inner: CID, note: string): Promise<{ readonly root: string, readonly car: Uint8Array }> {
  const bytes = new TextEncoder().encode(note)
  const leaf = CID.createV1(raw.code, await sha256.digest(bytes))
  const folder = dagPb.encode(dagPb.createNode(new UnixFS({ type: 'directory' }).marshal(), [dagPb.createLink('inner', 0, inner), dagPb.createLink('note.txt', bytes.length, leaf)]))
  const root = CID.createV1(dagPb.code, await sha256.digest(folder))
  return { root: root.toString(), car: carOf([root], [[root, folder], [leaf, bytes]]) }
}

it('[app:ipfs-code-site-keeps-512-mib] keeps a folder past one CAR whole when it comes in parts, the later CAR leaving out the blocks the site already keeps, and answers limit once the site keeps all it may', async () => {
  const { site, view } = await newSite('ipfs-import-parts')
  const inner = await buildDag({ 'inner.txt': 'x'.repeat(12_000) })
  const innerCar = carOfDag(inner)
  const second = await partOver(inner.root, 'y'.repeat(12_000))
  const third = await partOver(inner.root, 'z'.repeat(12_000))
  const importing = (id: string, car: Uint8Array): Array<{ fn: string, args: unknown[] }> => [
    { fn: 'importBegin', args: [id, car.length] }, { fn: 'importChunk', args: [id, bytesOf(car)] }, { fn: 'importEnd', args: [id] }
  ]

  // The first part is a whole folder; the second CAR holds only what the first does not, and is kept whole under its own root.
  const first = await run(site, view, CODE, importing('part-one', innerCar))
  expect(first.steps.at(-1)).toMatchObject({ ok: true, value: { cid: inner.root.toString() } })
  const parts = await run(site, view, CODE, [...importing('part-two', second.car), { fn: 'get', args: [second.root, 'inner/inner.txt'] }, { fn: 'get', args: [second.root, 'note.txt'] }])
  expect(parts.steps[2]).toMatchObject({ ok: true, value: { cid: second.root } })
  expect(parts.steps[3]?.ok && textOf((parts.steps[3] as { value: unknown }).value)).toBe('x'.repeat(12_000))
  expect(parts.steps[4]?.ok && textOf((parts.steps[4] as { value: unknown }).value)).toBe('y'.repeat(12_000))

  // A CAR that leaves out blocks the site does not keep is refused, as a folder that is not whole; one that would take the site past what it may keep is a limit.
  const stranger = await buildDag({ 'stranger.txt': 'w'.repeat(500) })
  const lacking = await partOver(stranger.root, 'v'.repeat(500))
  expect((await run(site, view, CODE, importing('lacking', lacking.car))).steps.at(-1)).toEqual({ ok: false, code: 'invalid' })
  expect((await run(site, view, CODE, importing('part-three', third.car))).steps.at(-1)).toEqual({ ok: false, code: 'limit' })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
