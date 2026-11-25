// The real IPFS node, live and opt-in (ORIVON_IPFS_NODE_LIVE=1; CI never sets it): its utility process
// starts from the built app, answers /health, and serves a raw block whose hash is the CID asked for; then
// the shell opens an ipns:// DNSLink site with the node as its source. The node's files are the ones the build
// pins, or the directory ORIVON_IPFS_NODE_DIR names (a build not yet published; ORIVON_IPFS_NODE_NAME is its
// component name when that is not ipfs-node). Needs `npm run build` first, and the network (the add, pin and
// read-back test needs none: what it reads comes from the node's own store).
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import * as dagPb from '@ipld/dag-pb'
import { CID } from 'multiformats/cid'
import { sha256 } from 'multiformats/hashes/sha2'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { activeTabInfo, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { clickAddressBarRetrying, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { APP_CLOSE_RACE_MS, closeElectronApp } from '../support/e2e-helpers.js'
import { IPFS_NODE_IDENTITY, PARTITION_HEADER, featureOptions, routingOptions } from '../../src/protocols/ipfs-node/protocol.js'
import { DEFAULT_ENDPOINTS } from '../../src/main/verifier/endpoints.js'
import { PLAIN_START_FEATURES } from '../apps/ipfs-gateway/gateway.mjs'
import { carOf, carOfDag } from '../../src/protocols/ipfs/tests/car.test-helpers.js'
import { buildDag } from '../../src/protocols/ipfs/tests/dag.test-helpers.js'
import { bytesOf, openSite, runCode, textOf } from '../integrations/code-support.js'
import type { AppServer } from '../integrations/code-support.js'
import { launchShell } from '../support/qa-helpers.js'
import { verifyArtifact } from '../../src/main/verifier/local-node-artifact.js'
import type { LocalNodeManifest } from '../../src/main/verifier/local-node-artifact.js'
import type { ElectronApplication } from 'playwright'

const LIVE = process.env['ORIVON_IPFS_NODE_LIVE'] === '1'
/** The public gateway checker's own test content, which the network holds widely. */
const CONTENT = 'bafybeifx7yeb55armcsxwwitkymga5xf53dxiarykms3ygqic223w5sk3m'
/** A site published with DNSLink, whose name is resolved over DNS-over-HTTPS and whose blocks the node fetches. */
const SITE = 'docs.ipfs.tech'
const READY_BY_MS = 45_000

async function freePort (): Promise<number> {
  const server = createServer()
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done) })
  const port = (server.address() as { port: number }).port
  await new Promise<void>((done) => { server.close(() => { done() }) })
  return port
}

describe.skipIf(!LIVE)('the IPFS node, live', () => {
  let app: ElectronApplication | undefined
  let data: string | undefined

  beforeAll(async () => {
    data = await mkdtemp(join(tmpdir(), 'orivon-ipfs-node-live-'))
  })

  afterAll(async () => {
    if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
    if (data !== undefined) await rm(data, { recursive: true, force: true })
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  it('answers /health and serves a raw block whose hash is its CID, with a lookup service and without', async () => {
    const host = resolve('out/main/local-node-host.js')
    expect(existsSync(host), 'run `npm run build` first').toBe(true)
    const manifest = JSON.parse(readFileSync('resources/ipfs-node/ipfs-node.json', 'utf8')) as LocalNodeManifest
    const componentDir = process.env['ORIVON_IPFS_NODE_DIR'] ?? resolve('resources/ipfs-node')
    const checked = await verifyArtifact(componentDir, manifest, IPFS_NODE_IDENTITY)
    expect(checked.ok, checked.ok ? '' : checked.reason).toBe(true)

    app = await launchElectron({ chrome: false })
    for (const lookupService of [true, false]) {
      const apiPort = await freePort()
      const run = await app.evaluate(async ({ utilityProcess, app: electronApp }, arg) => {
        const started = Date.now()
        const child = utilityProcess.fork(arg.host, [], { serviceName: 'IPFS node live', stdio: 'ignore' })
        const timeline: Array<{ at: number, type: string }> = []
        let ready = false
        let failure: string | undefined
        child.on('message', (message: { type: string, message?: string }) => {
          timeline.push({ at: Date.now() - started, type: message.type })
          if (message.type === 'ready') ready = true
          if (message.type === 'failed') failure = message.message
        })
        child.postMessage({ type: 'start', config: { kind: 'ipfs-node', apiPort: arg.apiPort, dataDir: arg.data, componentDir: arg.componentDir, componentName: arg.name, files: arg.files, dohEndpoints: arg.dohEndpoints, options: arg.options } })
        while (!ready && failure === undefined && Date.now() - started < arg.readyByMs) await new Promise((resolveWait) => setTimeout(resolveWait, 250))
        let block: string | undefined
        let blockMs: number | undefined
        let memoryMb: number | undefined
        if (ready) {
          const asked = Date.now()
          try {
            const response = await fetch(`http://127.0.0.1:${String(arg.apiPort)}/ipfs/${arg.content}?format=raw`, { headers: { accept: 'application/vnd.ipld.raw' }, signal: AbortSignal.timeout(60_000) })
            if (response.ok) block = Buffer.from(await response.arrayBuffer()).toString('hex')
          } catch {
            // A lookup that finds nothing in time: reported below, not an error of the node.
          }
          blockMs = Date.now() - asked
          const metric = electronApp.getAppMetrics().find((entry) => entry.name === 'IPFS node live')
          memoryMb = metric === undefined ? undefined : Math.round(metric.memory.workingSetSize / 1024)
        }
        child.kill()
        return { timeline, failure, block, blockMs, memoryMb }
      }, { host, apiPort, data: join(data as string, lookupService ? 'auto' : 'light-dht'), componentDir, name: process.env['ORIVON_IPFS_NODE_NAME'] ?? manifest.name, files: manifest.files, dohEndpoints: DEFAULT_ENDPOINTS.dnsOverHttps, content: CONTENT, readyByMs: READY_BY_MS, options: routingOptions(lookupService) })

      console.log(`[ipfs-node live] ${JSON.stringify({ lookupService, blockMs: run.blockMs, memoryMb: run.memoryMb, timeline: run.timeline })}`)
      expect(run.failure).toBeUndefined()
      expect(run.timeline.map((entry) => entry.type)).toContain('listening')
      expect(run.timeline.map((entry) => entry.type)).toContain('ready')
      if (run.block === undefined) {
        // Network-only lookups can be slow to find a provider; a missing block is reported, a wrong one fails.
        console.log(`[ipfs-node live] no block with lookupService=${String(lookupService)}`)
        expect(lookupService, 'with the lookup service the block must arrive').toBe(false)
        continue
      }
      const bytes = Buffer.from(run.block, 'hex')
      const digest = await sha256.digest(bytes)
      expect(Buffer.from(digest.digest).toString('hex')).toBe(Buffer.from(CID.parse(CONTENT).multihash.digest).toString('hex'))
      expect(run.memoryMb).toBeLessThan(700)
    }
  }, 300_000)

  it('keeps each partition\'s blocks apart: the same block asked by a second partition goes to the network, a repeat by the first does not', async () => {
    const host = resolve('out/main/local-node-host.js')
    const manifest = JSON.parse(readFileSync('resources/ipfs-node/ipfs-node.json', 'utf8')) as LocalNodeManifest
    const componentDir = process.env['ORIVON_IPFS_NODE_DIR'] ?? resolve('resources/ipfs-node')
    const apiPort = await freePort()
    const shell = await launchElectron({ chrome: false })
    let run
    try {
      run = await shell.evaluate(async ({ utilityProcess }, arg) => {
      const started = Date.now()
      const child = utilityProcess.fork(arg.host, [], { serviceName: 'IPFS node live partitions', stdio: 'ignore' })
      let ready = false
      let failure: string | undefined
      child.on('message', (message: { type: string, message?: string }) => {
        if (message.type === 'ready') ready = true
        if (message.type === 'failed') failure = message.message
      })
      child.postMessage({ type: 'start', config: { kind: 'ipfs-node', apiPort: arg.apiPort, dataDir: arg.data, componentDir: arg.componentDir, componentName: arg.name, files: arg.files, dohEndpoints: arg.dohEndpoints, options: arg.options } })
      while (!ready && failure === undefined && Date.now() - started < arg.readyByMs) await new Promise((resolveWait) => setTimeout(resolveWait, 250))
      const ask = async (partition: string | undefined): Promise<{ ms: number, ok: boolean }> => {
        const asked = Date.now()
        try {
          const response = await fetch(`http://127.0.0.1:${String(arg.apiPort)}/ipfs/${arg.content}?format=raw`, {
            headers: { accept: 'application/vnd.ipld.raw', ...(partition === undefined ? {} : { 'x-orivon-partition': partition }) },
            signal: AbortSignal.timeout(60_000)
          })
          await response.arrayBuffer()
          return { ms: Date.now() - asked, ok: response.ok }
        } catch {
          return { ms: Date.now() - asked, ok: false }
        }
      }
      const timings = ready
        ? { aFirst: await ask('A'.repeat(43)), aAgain: await ask('A'.repeat(43)), bFirst: await ask('B'.repeat(43)), none: await ask(undefined) }
        : undefined
      child.kill()
      return { failure, timings }
      }, { host, apiPort, data: join(data as string, 'partitions'), componentDir, name: process.env['ORIVON_IPFS_NODE_NAME'] ?? manifest.name, files: manifest.files, dohEndpoints: DEFAULT_ENDPOINTS.dnsOverHttps, content: CONTENT, readyByMs: READY_BY_MS, options: routingOptions(true) })
    } finally {
      await closeElectronApp(shell, APP_CLOSE_RACE_MS)
    }
    console.log(`[ipfs-node live] partitions: ${JSON.stringify(run.timings)}`)
    expect(run.failure).toBeUndefined()
    const timings = run.timings
    expect(timings?.aFirst.ok && timings.aAgain.ok && timings.bFirst.ok && timings.none.ok).toBe(true)
    // A repeat in the same partition is a store hit; another partition, or none, asks the network again.
    expect(timings?.aAgain.ms ?? Infinity).toBeLessThan(50)
    expect(timings?.bFirst.ms ?? 0).toBeGreaterThan(100)
    expect(timings?.none.ms ?? 0).toBeGreaterThan(100)
  }, 180_000)

  it('adds 2 MB, pins it, and after a restart reads every block back from its own store, in its own partition only', async () => {
    const host = resolve('out/main/local-node-host.js')
    const manifest = JSON.parse(readFileSync('resources/ipfs-node/ipfs-node.json', 'utf8')) as LocalNodeManifest
    const componentDir = process.env['ORIVON_IPFS_NODE_DIR'] ?? resolve('resources/ipfs-node')
    expect(manifest.features, 'the pinned node must name add and pin').toEqual(expect.arrayContaining(['add', 'pin']))
    const apiPort = await freePort()
    const base = `http://127.0.0.1:${String(apiPort)}`
    const mine = { [PARTITION_HEADER]: 'K'.repeat(43) }
    const other = { [PARTITION_HEADER]: 'L'.repeat(43) }
    // Random, so that no two of its nine chunks are the same block.
    const file = randomBytes(2 * 1024 * 1024 + 1000)
    const shell = await launchElectron({ chrome: false })
    const config = { host, apiPort, data: join(data as string, 'keep'), componentDir, name: process.env['ORIVON_IPFS_NODE_NAME'] ?? manifest.name, files: manifest.files, dohEndpoints: DEFAULT_ENDPOINTS.dnsOverHttps, readyByMs: READY_BY_MS, options: { ...routingOptions(false), ...featureOptions(manifest.features) } }
    const start = async (): Promise<string | undefined> => await shell.evaluate(async ({ utilityProcess }, arg) => {
      const started = Date.now()
      const child = utilityProcess.fork(arg.host, [], { serviceName: 'IPFS node live keep', stdio: 'ignore' })
      ;(globalThis as { __keepChild?: typeof child }).__keepChild = child
      let ready = false
      let failure: string | undefined
      child.on('message', (message: { type: string, message?: string }) => {
        if (message.type === 'ready') ready = true
        if (message.type === 'failed') failure = message.message
      })
      child.postMessage({ type: 'start', config: { kind: 'ipfs-node', apiPort: arg.apiPort, dataDir: arg.data, componentDir: arg.componentDir, componentName: arg.name, files: arg.files, dohEndpoints: arg.dohEndpoints, options: arg.options } })
      while (!ready && failure === undefined && Date.now() - started < arg.readyByMs) await new Promise((resolveWait) => setTimeout(resolveWait, 250))
      return ready ? undefined : (failure ?? 'the node was not ready in time')
    }, config)
    const stop = async (): Promise<void> => {
      await shell.evaluate(async () => {
        const child = (globalThis as { __keepChild?: { kill: () => boolean, once: (event: 'exit', listener: () => void) => void } }).__keepChild
        if (child === undefined) return
        await new Promise<void>((done) => { child.once('exit', () => { done() }); child.kill() })
      })
    }
    const block = async (cid: CID, headers: Record<string, string>): Promise<Buffer> => {
      const response = await fetch(`${base}/ipfs/${cid.toString()}?format=raw`, { headers: { accept: 'application/vnd.ipld.raw', ...headers }, signal: AbortSignal.timeout(10_000) })
      expect(response.status, `block ${cid.toString()}`).toBe(200)
      const bytes = Buffer.from(await response.arrayBuffer())
      expect(Buffer.from((await sha256.digest(bytes)).digest).toString('hex')).toBe(Buffer.from(cid.multihash.digest).toString('hex'))
      return bytes
    }
    try {
      expect(await start()).toBeUndefined()
      const health = await fetch(`${base}/health`)
      expect(health.headers.get('x-orivon-node-features')?.split(',')).toEqual(expect.arrayContaining(['add', 'pin']))
      const added = await fetch(`${base}/orivon/add`, { method: 'POST', headers: mine, body: file })
      expect(added.status).toBe(200)
      const { cid } = await added.json() as { cid: string }
      const pinned = await fetch(`${base}/orivon/pin/${cid}`, { method: 'POST', headers: mine, signal: AbortSignal.timeout(60_000) })
      expect(pinned.status).toBe(200)
      const pin = await pinned.json() as { cid: string, blocks: number, bytes: number }
      expect(pin).toMatchObject({ cid, blocks: 10 })
      // The nine leaves are the file, and the root adds its links.
      expect(pin.bytes).toBeGreaterThan(file.length)
      await stop()

      // The same data directory with a new process: the pinned blocks are in the store, and this partition's list still holds the pin.
      expect(await start()).toBeUndefined()
      const readAt = Date.now()
      const root = CID.parse(cid)
      const links = dagPb.decode(await block(root, mine)).Links
      expect(links).toHaveLength(9)
      const leaves: Buffer[] = []
      for (const link of links) leaves.push(await block(link.Hash, mine))
      expect(Buffer.concat(leaves).equals(file)).toBe(true)
      console.log(`[ipfs-node live] 2 MB read back after a restart in ${String(Date.now() - readAt)} ms`)
      const list = await (await fetch(`${base}/orivon/pins`, { headers: mine })).json() as { pins: Array<{ cid: string }> }
      expect(list.pins.map((pin) => pin.cid)).toEqual([cid])
      const others = await (await fetch(`${base}/orivon/pins`, { headers: other })).json() as { pins: unknown[] }
      expect(others.pins).toEqual([])
      expect((await fetch(`${base}/orivon/pin/${cid}`, { method: 'DELETE', headers: mine })).status).toBe(200)
    } finally {
      await stop().catch(() => undefined)
      await closeElectronApp(shell, APP_CLOSE_RACE_MS)
    }
  }, 240_000)

  it('imports a folder as a CAR, keeps it pinned in its own partition only across a restart, and refuses a CAR that lacks a block', async () => {
    const host = resolve('out/main/local-node-host.js')
    const manifest = JSON.parse(readFileSync('resources/ipfs-node/ipfs-node.json', 'utf8')) as LocalNodeManifest
    const componentDir = process.env['ORIVON_IPFS_NODE_DIR'] ?? resolve('resources/ipfs-node')
    expect(manifest.features, 'the pinned node must name the import of a CAR').toEqual(expect.arrayContaining(['add', 'pin', 'car']))
    const apiPort = await freePort()
    const base = `http://127.0.0.1:${String(apiPort)}`
    const mine = { [PARTITION_HEADER]: 'M'.repeat(43) }
    const other = { [PARTITION_HEADER]: 'N'.repeat(43) }
    const dag = await buildDag({ 'index.html': '<h1>a folder</h1>', 'big.bin': randomBytes(700 * 1024), 'sub/note.txt': 'a note in a subfolder' })
    const root = dag.root.toString()
    const car = carOfDag(dag)
    const shell = await launchElectron({ chrome: false })
    const config = { host, apiPort, data: join(data as string, 'import'), componentDir, name: process.env['ORIVON_IPFS_NODE_NAME'] ?? manifest.name, files: manifest.files, dohEndpoints: DEFAULT_ENDPOINTS.dnsOverHttps, readyByMs: READY_BY_MS, options: { ...routingOptions(false), ...featureOptions(manifest.features) } }
    const start = async (): Promise<string | undefined> => await shell.evaluate(async ({ utilityProcess }, arg) => {
      const started = Date.now()
      const child = utilityProcess.fork(arg.host, [], { serviceName: 'IPFS node live import', stdio: 'ignore' })
      ;(globalThis as { __importChild?: typeof child }).__importChild = child
      let ready = false
      let failure: string | undefined
      child.on('message', (message: { type: string, message?: string }) => {
        if (message.type === 'ready') ready = true
        if (message.type === 'failed') failure = message.message
      })
      child.postMessage({ type: 'start', config: { kind: 'ipfs-node', apiPort: arg.apiPort, dataDir: arg.data, componentDir: arg.componentDir, componentName: arg.name, files: arg.files, dohEndpoints: arg.dohEndpoints, options: arg.options } })
      while (!ready && failure === undefined && Date.now() - started < arg.readyByMs) await new Promise((resolveWait) => setTimeout(resolveWait, 250))
      return ready ? undefined : (failure ?? 'the node was not ready in time')
    }, config)
    const stop = async (): Promise<void> => {
      await shell.evaluate(async () => {
        const child = (globalThis as { __importChild?: { kill: () => boolean, once: (event: 'exit', listener: () => void) => void } }).__importChild
        if (child === undefined) return
        await new Promise<void>((done) => { child.once('exit', () => { done() }); child.kill() })
      })
    }
    const block = async (cid: string, headers: Record<string, string>): Promise<Response> =>
      await fetch(`${base}/ipfs/${cid}?format=raw`, { headers: { accept: 'application/vnd.ipld.raw', ...headers }, signal: AbortSignal.timeout(10_000) })
    const post = async (body: Uint8Array, headers: Record<string, string>): Promise<Response> =>
      await fetch(`${base}/orivon/import`, { method: 'POST', headers: { ...headers, 'content-type': 'application/vnd.ipld.car' }, body: new Uint8Array(body), signal: AbortSignal.timeout(60_000) })
    try {
      expect(await start()).toBeUndefined()
      const health = await fetch(`${base}/health`)
      // This start is given no publishing flag, so the header names the words of a node that only dials out, with its keys (the start is given a key argument, as every start of this build is): the announce routes,
      // the address it can be dialled at and punching are advertised by a start given the publishing flags, which no test here makes.
      expect(health.headers.get('x-orivon-node-features')?.split(',').sort()).toEqual(PLAIN_START_FEATURES.split(',').sort())

      // A CAR without the root's links is not the folder it names: nothing is kept and the node says so.
      const rootBlock = dag.blocks.get(root) as Uint8Array
      const partial = await post(carOf([dag.root], [[dag.root, rootBlock]]), mine)
      expect(partial.status).toBe(400)
      expect(await (await fetch(`${base}/orivon/pins`, { headers: mine })).json()).toMatchObject({ pins: [] })

      const imported = await post(car, mine)
      expect(imported.status).toBe(200)
      expect(await imported.json()).toEqual({ cid: root, blocks: dag.blocks.size, bytes: [...dag.blocks.values()].reduce((sum, bytes) => sum + bytes.length, 0) })
      await stop()

      // The same data directory with a new process: every block is in the store and the pin is in this partition's list alone.
      expect(await start()).toBeUndefined()
      for (const [cid, bytes] of dag.blocks) {
        const response = await block(cid, mine)
        expect(response.status, cid).toBe(200)
        expect(Buffer.from(await response.arrayBuffer()).equals(Buffer.from(bytes)), cid).toBe(true)
      }
      const list = await (await fetch(`${base}/orivon/pins`, { headers: mine })).json() as { pins: Array<{ cid: string }> }
      expect(list.pins.map((pin) => pin.cid)).toEqual([root])
      const others = await (await fetch(`${base}/orivon/pins`, { headers: other })).json() as { pins: unknown[] }
      expect(others.pins).toEqual([])
      expect((await fetch(`${base}/orivon/pin/${root}`, { method: 'DELETE', headers: mine })).status).toBe(200)
    } finally {
      await stop().catch(() => undefined)
      await closeElectronApp(shell, APP_CLOSE_RACE_MS)
    }
  }, 240_000)

  it('imports a folder a page sends as a CAR in chunks through the shell: the node starts on demand, answers the reference root, and serves the files back', async () => {
    const dag = await buildDag({ 'index.html': '<h1>a folder</h1>', 'big.bin': randomBytes(700 * 1024), 'sub/note.txt': 'a note in a subfolder' })
    const root = dag.root.toString()
    const car = carOfDag(dag)
    const chunks: Uint8Array[] = []
    for (let at = 0; at < car.length; at += 300 * 1024) chunks.push(car.subarray(at, at + 300 * 1024))
    const launched = await launchShell({ env: { ORIVON_IPFS_NODE_DIR: process.env['ORIVON_IPFS_NODE_DIR'] ?? resolve('resources/ipfs-node') } })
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
    const shell = await launchElectron({ appPath: '.', env: { ORIVON_IPFS_NODE_DIR: componentDir } })
    try {
      await waitFor(() => shell.windows().length === 2)
      const chrome = findChrome(shell)
      await waitForAddressBarStable(chrome)
      const started = Date.now()
      await clickAddressBarRetrying(chrome, `ipns://${SITE}`)
      let title = ''
      await waitFor(async () => {
        title = (await activeTabInfo(chrome) as { title: string }).title
        return title !== '' && title !== 'New Tab' && !title.endsWith('.orivon')
      }, 120_000)
      let words = ''
      for (const candidate of shell.windows()) {
        const text = await candidate.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 700)).catch(() => undefined)
        if (text !== undefined && /Orivon could not/.test(text)) words = text
      }
      console.log(`[ipfs-node live] ${SITE} shown after ${String(Date.now() - started)} ms with the title ${JSON.stringify(title)}${words === '' ? '' : `, the page says ${JSON.stringify(words)}`}`)
      await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (target: string, path?: string) => void } }).orivonShell.openInternal('settings', '/web3') })
      await waitFor(() => shell.windows().some((candidate) => candidate.url().startsWith('orivon://settings')))
      const settings = shell.windows().find((candidate) => candidate.url().startsWith('orivon://settings'))
      const nodeState = await settings?.locator('#row-web3-ipfs-node .value').textContent().catch(() => undefined)
      console.log(`[ipfs-node live] Settings says: ${JSON.stringify(nodeState)}`)
      expect(nodeState).toMatch(/^Running/)
      // Either the site loaded, or the node itself answered that it found no provider (a network whose resolver breaks a lookup service can do that): the page then names the node, never a gateway.
      expect(/^Cannot /.test(title) ? /http:\/\/127\.0\.0\.1:\d+ answered (404|50\d)/.test(words) : true).toBe(true)
    } finally {
      await closeElectronApp(shell, APP_CLOSE_RACE_MS)
    }
  }, 180_000)
})
