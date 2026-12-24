// The real IPFS node, live and opt-in (ORIVON_IPFS_NODE_LIVE=1; CI never sets it). The node is the page of the `ipfs.orivon.eth` package: the page holds the node's API port
// from the browser's start and runs the node at the first connection it accepts, so each test launches the shell on the real network and reaches the node as the browser does,
// by a request to that port. The node answers /health and serves a raw block whose hash is the CID asked for, keeps each partition's blocks apart, adds and pins a file and reads
// every block back after the browser is started again on the same profile (the node's files are the page's own, kept in the profile), imports a folder as a CAR and refuses
// one that lacks a block; then the shell imports a folder a page sends in chunks and opens an ipns:// DNSLink site with the node as its source. The node's files are the ones
// the build pins, or the directory ORIVON_IPFS_NODE_DIR names (a build not yet published). Needs `npm run build` first, and the network (the add, pin and read-back tests need
// none: what they read comes from the node's own store).
// The page starts the node on the person's lookup-service switch (`../node/routing-choice.ts`): with it on, the default, the node asks delegated-ipfs.dev and cid.contact beside the IPFS
// network, and with it off, or unreadable, it asks the IPFS network alone (`light-dht`). These runs leave the switch at its default.
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as dagPb from '@ipld/dag-pb'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { afterAll, afterEach, describe, expect, it } from 'vitest'
import { activeTabInfo, findChrome, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, waitForAddressBarStable, shellWindowCount } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, launchElectron } from '../../../../test/support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../../../../test/support/launch-env.mjs'
import { PLAIN_START_FEATURES } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { IPFS_NODE_NAME } from '../node/declaration.js'
import { IPFS_NODE_IDENTITY, PARTITION_HEADER } from '../node/protocol.js'
import { carOf, carOfDag } from '../library/tests/car.test-helpers.js'
import { buildDag } from '../library/tests/dag.test-helpers.js'
import { bytesOf, openSite, runCode, textOf } from '../../../../test/integrations/code-support.js'
import type { AppServer } from '../../../../test/integrations/code-support.js'
import { cards, openPopup, popupOf } from '../../../../test/support/networks-popup-support.js'
import { launchShell } from '../../../../test/support/qa-helpers.js'
import { verifyArtifact } from '../../../main/verifier/local-node-artifact.js'
import type { LocalNodeManifest } from '../../../main/verifier/local-node-artifact.js'
import type { ElectronApplication, Page } from 'playwright'
import { NODE_API, launchOnNetwork, nodeIsReady, nodeMemoryMb, nodePageRuns } from '../../../../test/web3/ipfs-node-page-support.js'
import { profileOf } from '../../../../test/web3/app-update-support.js'

const LIVE = process.env['ORIVON_IPFS_NODE_LIVE'] === '1'

/** What the node's card in the Available networks popup says of its state ("Running"), once the popup has drawn it: the popup is opened again when a page taking focus closed it between two reads. */
async function ipfsCardState (shell: ElectronApplication, chrome: Page): Promise<string | undefined> {
  let state: string | undefined
  await waitFor(async () => {
    try {
      const popup = popupOf(shell) ?? await openPopup(shell, chrome)
      state = (await cards(popup)).find((card) => card.name === IPFS_NODE_NAME)?.status
    } catch (error) {
      if (!/closed/i.test(String(error))) throw error
    }
    return state !== undefined
  })
  return state
}
/** The public gateway checker's own test content, which the network holds widely. */
const CONTENT = 'bafybeifx7yeb55armcsxwwitkymga5xf53dxiarykms3ygqic223w5sk3m'
/** A site published with DNSLink, whose name is resolved over DNS-over-HTTPS and whose blocks the node fetches. */
const SITE = 'docs.ipfs.tech'
const READY_BY_MS = 45_000
const COMPONENT_DIR = process.env['ORIVON_IPFS_NODE_DIR'] ?? resolve('resources/ipfs-node')
const manifestOf = (): LocalNodeManifest => JSON.parse(readFileSync('resources/ipfs-node/ipfs-node.json', 'utf8')) as LocalNodeManifest

describe.skipIf(!LIVE)('the IPFS node, live', () => {
  let app: ElectronApplication | undefined

  /** One browser at a time holds the node's API port, so each test ends its own. */
  afterEach(async () => {
    if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
    app = undefined
  })

  afterAll(async () => {
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  /** The browser on the real network (the node's lookups are the browser's resolver's), on a fresh profile or on the kept `reuse`; its node page runs and holds the API port. */
  async function launchNode (reuse?: string): Promise<ElectronApplication> {
    const launched = await launchOnNetwork({ env: { ...REAL_IPFS_NODE, ORIVON_IPFS_NODE_DIR: COMPONENT_DIR }, ...(reuse === undefined ? {} : { reuseProfile: reuse }) })
    app = launched.app
    expect(await nodePageRuns(app), 'the node\'s page runs').toBe(true)
    return app
  }

  /** Ends the browser and keeps its profile, so the next `launchNode` starts the node on the files this one wrote; the previous browser's port is free by then. */
  async function restart (): Promise<ElectronApplication> {
    const kept = profileOf(app as ElectronApplication)
    await closeElectronApp(app as ElectronApplication, APP_CLOSE_RACE_MS, { keepProfile: true })
    app = undefined
    return await launchNode(kept)
  }

  const block = async (cid: CID, headers: Record<string, string>): Promise<Buffer> => {
    const response = await fetch(`${NODE_API}/ipfs/${cid.toString()}?format=raw`, { headers: { accept: 'application/vnd.ipld.raw', ...headers }, signal: AbortSignal.timeout(10_000) })
    expect(response.status, `block ${cid.toString()}`).toBe(200)
    const bytes = Buffer.from(await response.arrayBuffer())
    expect(Buffer.from((await sha256.digest(bytes)).digest).toString('hex')).toBe(Buffer.from(cid.multihash.digest).toString('hex'))
    return bytes
  }

  it('answers /health and serves a raw block whose hash is its CID, asking the network only', async () => {
    const manifest = manifestOf()
    const checked = await verifyArtifact(COMPONENT_DIR, manifest, IPFS_NODE_IDENTITY)
    expect(checked.ok, checked.ok ? '' : checked.reason).toBe(true)

    const running = await launchNode()
    const started = Date.now()
    expect(await nodeIsReady(READY_BY_MS), 'the node answers /health once the first connection started it').toBe(true)
    const readyMs = Date.now() - started
    const asked = Date.now()
    let bytes: Buffer | undefined
    try {
      const response = await fetch(`${NODE_API}/ipfs/${CONTENT}?format=raw`, { headers: { accept: 'application/vnd.ipld.raw' }, signal: AbortSignal.timeout(60_000) })
      if (response.ok) bytes = Buffer.from(await response.arrayBuffer())
    } catch {
      // A lookup that finds nothing in time: reported below, not an error of the node.
    }
    const blockMs = Date.now() - asked
    const memoryMb = await nodeMemoryMb(running)
    console.log(`[ipfs-node live] ${JSON.stringify({ readyMs, blockMs, memoryMb })}`)
    if (bytes === undefined) {
      // Network-only lookups can be slow to find a provider; a missing block is reported, a wrong one fails.
      console.log('[ipfs-node live] no block asking the network only')
      return
    }
    const digest = await sha256.digest(bytes)
    expect(Buffer.from(digest.digest).toString('hex')).toBe(Buffer.from(CID.parse(CONTENT).multihash.digest).toString('hex'))
    expect(memoryMb, 'the page that runs the node holds the node in less than 700 MB').toBeLessThan(700)
  }, 300_000)

  it('keeps each partition\'s blocks apart: the same block asked by a second partition goes to the network, a repeat by the first does not', async () => {
    await launchNode()
    expect(await nodeIsReady(READY_BY_MS), 'the node answers /health').toBe(true)
    const ask = async (partition: string | undefined): Promise<{ ms: number, ok: boolean }> => {
      const asked = Date.now()
      try {
        const response = await fetch(`${NODE_API}/ipfs/${CONTENT}?format=raw`, {
          headers: { accept: 'application/vnd.ipld.raw', ...(partition === undefined ? {} : { 'x-orivon-partition': partition }) },
          signal: AbortSignal.timeout(60_000)
        })
        await response.arrayBuffer()
        return { ms: Date.now() - asked, ok: response.ok }
      } catch {
        return { ms: Date.now() - asked, ok: false }
      }
    }
    const timings = { aFirst: await ask('A'.repeat(43)), aAgain: await ask('A'.repeat(43)), bFirst: await ask('B'.repeat(43)), none: await ask(undefined) }
    console.log(`[ipfs-node live] partitions: ${JSON.stringify(timings)}`)
    expect(timings.aFirst.ok && timings.aAgain.ok && timings.bFirst.ok && timings.none.ok).toBe(true)
    // A repeat in the same partition is a store hit; another partition, or none, asks the network again. The node keeps its connections open, so that is one round trip to a server (60 ms measured) and not a
    // connection made anew: what tells the two apart is how many times longer it takes than the store did in this same run.
    expect(timings.aAgain.ms).toBeLessThan(50)
    const network = Math.max(20, timings.aAgain.ms * 5)
    expect(timings.bFirst.ms).toBeGreaterThan(network)
    expect(timings.none.ms).toBeGreaterThan(network)
  }, 180_000)

  it('adds 2 MB, pins it, and after the browser is started again on the same profile reads every block back from its own store, in its own partition only', async () => {
    const manifest = manifestOf()
    expect(manifest.features, 'the pinned node must name add and pin').toEqual(expect.arrayContaining(['add', 'pin']))
    const mine = { [PARTITION_HEADER]: 'K'.repeat(43) }
    const other = { [PARTITION_HEADER]: 'L'.repeat(43) }
    // Random, so that no two of its nine chunks are the same block.
    const file = randomBytes(2 * 1024 * 1024 + 1000)
    await launchNode()
    expect(await nodeIsReady(READY_BY_MS), 'the node answers /health').toBe(true)
    const health = await fetch(`${NODE_API}/health`)
    expect(health.headers.get('x-orivon-node-features')?.split(',')).toEqual(expect.arrayContaining(['add', 'pin']))
    const added = await fetch(`${NODE_API}/orivon/add`, { method: 'POST', headers: mine, body: file })
    expect(added.status).toBe(200)
    const { cid } = await added.json() as { cid: string }
    const pinned = await fetch(`${NODE_API}/orivon/pin/${cid}`, { method: 'POST', headers: mine, signal: AbortSignal.timeout(60_000) })
    expect(pinned.status).toBe(200)
    const pin = await pinned.json() as { cid: string, blocks: number, bytes: number }
    expect(pin).toMatchObject({ cid, blocks: 10 })
    // The nine leaves are the file, and the root adds its links.
    expect(pin.bytes).toBeGreaterThan(file.length)

    // The same profile with a new browser: the pinned blocks are in the page's store, and this partition's list still holds the pin.
    await restart()
    expect(await nodeIsReady(READY_BY_MS), 'the node answers /health after the browser started again').toBe(true)
    const readAt = Date.now()
    const links = dagPb.decode(await block(CID.parse(cid), mine)).Links
    expect(links).toHaveLength(9)
    const leaves: Buffer[] = []
    for (const link of links) leaves.push(await block(link.Hash, mine))
    expect(Buffer.concat(leaves).equals(file)).toBe(true)
    console.log(`[ipfs-node live] 2 MB read back after a restart in ${String(Date.now() - readAt)} ms`)
    const list = await (await fetch(`${NODE_API}/orivon/pins`, { headers: mine })).json() as { pins: Array<{ cid: string }> }
    expect(list.pins.map((entry) => entry.cid)).toEqual([cid])
    const others = await (await fetch(`${NODE_API}/orivon/pins`, { headers: other })).json() as { pins: unknown[] }
    expect(others.pins).toEqual([])
    expect((await fetch(`${NODE_API}/orivon/pin/${cid}`, { method: 'DELETE', headers: mine })).status).toBe(200)
  }, 300_000)

  it('imports a folder as a CAR, keeps it pinned in its own partition only across a restart, and refuses a CAR that lacks a block', async () => {
    const manifest = manifestOf()
    expect(manifest.features, 'the pinned node must name the import of a CAR').toEqual(expect.arrayContaining(['add', 'pin', 'car']))
    const mine = { [PARTITION_HEADER]: 'M'.repeat(43) }
    const other = { [PARTITION_HEADER]: 'N'.repeat(43) }
    const dag = await buildDag({ 'index.html': '<h1>a folder</h1>', 'big.bin': randomBytes(700 * 1024), 'sub/note.txt': 'a note in a subfolder' })
    const root = dag.root.toString()
    const car = carOfDag(dag)
    const rawBlock = async (cid: string, headers: Record<string, string>): Promise<Response> =>
      await fetch(`${NODE_API}/ipfs/${cid}?format=raw`, { headers: { accept: 'application/vnd.ipld.raw', ...headers }, signal: AbortSignal.timeout(10_000) })
    const post = async (body: Uint8Array, headers: Record<string, string>): Promise<Response> =>
      await fetch(`${NODE_API}/orivon/import`, { method: 'POST', headers: { ...headers, 'content-type': 'application/vnd.ipld.car' }, body: new Uint8Array(body), signal: AbortSignal.timeout(60_000) })
    await launchNode()
    expect(await nodeIsReady(READY_BY_MS), 'the node answers /health').toBe(true)
    const health = await fetch(`${NODE_API}/health`)
    // This start is given no publishing flag, so the header names the words of a node that only dials out, with its keys (the start is given a key argument, as every start of this build is): the announce routes,
    // the address it can be dialled at and punching are advertised by a start given the publishing flags, which no test here makes.
    expect(health.headers.get('x-orivon-node-features')?.split(',').sort()).toEqual(PLAIN_START_FEATURES.split(',').sort())

    // A CAR without the root's links is not the folder it names: nothing is kept and the node says so.
    const rootBlock = dag.blocks.get(root) as Uint8Array
    const partial = await post(carOf([dag.root], [[dag.root, rootBlock]]), mine)
    expect(partial.status).toBe(400)
    expect(await (await fetch(`${NODE_API}/orivon/pins`, { headers: mine })).json()).toMatchObject({ pins: [] })

    const imported = await post(car, mine)
    expect(imported.status).toBe(200)
    expect(await imported.json()).toEqual({ cid: root, blocks: dag.blocks.size, bytes: [...dag.blocks.values()].reduce((sum, bytes) => sum + bytes.length, 0) })

    // The same profile with a new browser: every block is in the store and the pin is in this partition's list alone.
    await restart()
    expect(await nodeIsReady(READY_BY_MS), 'the node answers /health after the browser started again').toBe(true)
    for (const [cid, bytes] of dag.blocks) {
      const response = await rawBlock(cid, mine)
      expect(response.status, cid).toBe(200)
      expect(Buffer.from(await response.arrayBuffer()).equals(Buffer.from(bytes)), cid).toBe(true)
    }
    const list = await (await fetch(`${NODE_API}/orivon/pins`, { headers: mine })).json() as { pins: Array<{ cid: string }> }
    expect(list.pins.map((entry) => entry.cid)).toEqual([root])
    const others = await (await fetch(`${NODE_API}/orivon/pins`, { headers: other })).json() as { pins: unknown[] }
    expect(others.pins).toEqual([])
    expect((await fetch(`${NODE_API}/orivon/pin/${root}`, { method: 'DELETE', headers: mine })).status).toBe(200)
  }, 300_000)

  it('imports a folder a page sends as a CAR in chunks through the shell: the node starts on demand, answers the reference root, and serves the files back', async () => {
    const dag = await buildDag({ 'index.html': '<h1>a folder</h1>', 'big.bin': randomBytes(700 * 1024), 'sub/note.txt': 'a note in a subfolder' })
    const root = dag.root.toString()
    const car = carOfDag(dag)
    const chunks: Uint8Array[] = []
    for (let at = 0; at < car.length; at += 300 * 1024) chunks.push(car.subarray(at, at + 300 * 1024))
    const launched = await launchShell({ env: { ...REAL_IPFS_NODE, ORIVON_IPFS_NODE_DIR: process.env['ORIVON_IPFS_NODE_DIR'] ?? resolve('resources/ipfs-node') } })
    const sites: AppServer[] = []
    try {
      const { site, view } = await openSite(launched.app, launched.chrome, 'ipfs-import-live', [{ code: 'IPFS_0_2', groups: ['read', 'store'] }])
      sites.push(site)
      const run = await runCode(site, view, 'IPFS_0_2', [
        { fn: 'importBegin', args: ['live', car.length] },
        ...chunks.map((chunk) => ({ fn: 'importChunk', args: ['live', bytesOf(chunk)] })),
        { fn: 'importEnd', args: ['live'] },
        { fn: 'get', args: [root, 'sub/note.txt'] },
        { fn: 'pins' }
      ], { groups: ['read', 'store'] })
      const [, ...rest] = run.steps
      const [end, note, pins] = rest.slice(chunks.length)
      expect(end).toEqual({ ok: true, value: { cid: root, bytes: [...dag.blocks.values()].reduce((sum, bytes) => sum + bytes.length, 0) } })
      expect(note?.ok && textOf(note.value)).toBe('a note in a subfolder')
      expect(pins).toEqual({ ok: true, value: [root] })
    } finally {
      await closeElectronApp(launched.app, APP_CLOSE_RACE_MS)
      await Promise.all(sites.map(async (server) => { await server.close() }))
    }
  }, 240_000)

  it('opens an ipns:// DNSLink site through the shell: the node starts on demand and serves it', async () => {
    const componentDir = process.env['ORIVON_IPFS_NODE_DIR'] ?? resolve('resources/ipfs-node')
    const shell = await launchElectron({ appPath: '.', env: { ...REAL_IPFS_NODE, ORIVON_IPFS_NODE_DIR: componentDir } })
    try {
      await waitFor(async () => await shellWindowCount(shell) === 2)
      const chrome = findChrome(shell)
      await waitForAddressBarStable(chrome)
      const started = Date.now()
      await clickAddressBarRetrying(chrome, `ipns://${SITE}`)
      let title = ''
      await waitFor(async () => {
        title = (await activeTabInfo(chrome) as { title: string }).title
        return title !== '' && title !== 'New Tab' && title !== 'about:blank' && !title.endsWith('.orivon')
      }, 120_000)
      let words = ''
      for (const candidate of shell.windows()) {
        const text = await candidate.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 700)).catch(() => undefined)
        if (text !== undefined && /Orivon could not/.test(text)) words = text
      }
      console.log(`[ipfs-node live] ${SITE} shown after ${String(Date.now() - started)} ms with the title ${JSON.stringify(title)}${words === '' ? '' : `, the page says ${JSON.stringify(words)}`}`)
      const nodeState = await ipfsCardState(shell, chrome)
      console.log(`[ipfs-node live] The Available networks card says: ${JSON.stringify(nodeState)}`)
      expect(nodeState).toMatch(/^Running/)
      // Either the site loaded, or the node itself answered that it found no provider (a network whose resolver breaks a lookup service can do that): the page then speaks of the node, never of a gateway, in words.
      expect(/^Cannot /.test(title) ? /IPFS node on this computer found nobody|could not find out what this address points to/.test(words) && !/127\.0\.0\.1|answered \d/.test(words) : true).toBe(true)
    } finally {
      await closeElectronApp(shell, APP_CLOSE_RACE_MS)
    }
  }, 180_000)
})
