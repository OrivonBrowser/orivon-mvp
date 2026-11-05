// The real Swarm node, live and opt-in (ORIVON_SWARM_NODE_LIVE=1; CI never sets it): its utility process
// starts from the built app, finds peers on the public network, and answers a chunk request with bytes
// whose binary-merkle-tree hash is the address asked for. The node's files are the ones the build pins,
// or the directory ORIVON_SWARM_NODE_DIR names (a build not yet published; ORIVON_SWARM_NODE_NAME is its
// component name when that is not swarm-node). Needs `npm run build` first, and the network.
import { fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { keccak256 } from 'viem'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { evaluateRetrying, findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { clickAddressBarRetrying, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { referenceCid } from '../../src/protocols/swarm/reference.js'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { APP_CLOSE_RACE_MS, closeElectronApp } from '../support/e2e-helpers.js'
import { SWARM_NODE_IDENTITY } from '../../src/protocols/swarm-node/protocol.js'
import type { ChainResult, LocalNodeConfig, PinnedFile } from '../../src/protocols/local-node/protocol.js'
import { array, bytes, integer, log, text, transactionParam } from '../../src/main/standards/builtin-providers/eth-values.js'
import { DEFAULT_ENDPOINTS } from '../../src/main/verifier/endpoints.js'
import { verifyArtifact } from '../../src/main/verifier/local-node-artifact.js'
import type { LocalNodeManifest } from '../../src/main/verifier/local-node-artifact.js'
import type { ElectronApplication } from 'playwright'

const LIVE = process.env['ORIVON_SWARM_NODE_LIVE'] === '1'
/** A chunk of the network's own content: the manifest chunk of a published site, 8 bytes of span and 384 of payload. */
const CHUNK = '03b80b08353b288c08b161fcf0e904eff3001c88006bcc7087290929197eb69f'
const READY_BY_MS = 75_000

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')

/** A chunk's address: keccak256 of its span and the root of the binary merkle tree over its payload, zero-padded to 4096 bytes in 128 segments. */
function chunkAddress (chunk: Uint8Array): string {
  const span = chunk.subarray(0, 8)
  const payload = new Uint8Array(4096)
  payload.set(chunk.subarray(8))
  let level: Uint8Array[] = Array.from({ length: 128 }, (_, index) => payload.subarray(index * 32, index * 32 + 32))
  while (level.length > 1) {
    const next: Uint8Array[] = []
    for (let index = 0; index < level.length; index += 2) {
      next.push(Buffer.from(keccak256(Buffer.concat([level[index] as Uint8Array, level[index + 1] as Uint8Array]), 'bytes')))
    }
    level = next
  }
  return keccak256(Buffer.concat([span, level[0] as Uint8Array])).slice(2)
}

async function freePort (): Promise<number> {
  const server = createServer()
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done) })
  const port = (server.address() as { port: number }).port
  await new Promise<void>((done) => { server.close(() => { done() }) })
  return port
}

describe.skipIf(!LIVE)('the Swarm node, live', () => {
  let app: ElectronApplication | undefined
  let data: string | undefined

  beforeAll(async () => {
    data = await mkdtemp(join(tmpdir(), 'orivon-swarm-node-live-'))
  })

  afterAll(async () => {
    if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
    if (data !== undefined) await rm(data, { recursive: true, force: true })
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  it('finds peers and serves a chunk whose hash is its address', async () => {
    const host = resolve('out/main/local-node-host.js')
    expect(existsSync(host), 'run `npm run build` first').toBe(true)
    const manifest = JSON.parse(readFileSync('resources/swarm-node/swarm-node.json', 'utf8')) as LocalNodeManifest
    const componentDir = process.env['ORIVON_SWARM_NODE_DIR'] ?? resolve('resources/swarm-node')
    const checked = await verifyArtifact(componentDir, manifest, SWARM_NODE_IDENTITY)
    expect(checked.ok, checked.ok ? '' : checked.reason).toBe(true)
    const apiPort = await freePort()

    app = await launchElectron({ chrome: false })
    const run = await app.evaluate(async ({ utilityProcess, app: electronApp }, arg) => {
      const started = Date.now()
      const child = utilityProcess.fork(arg.host, [], { serviceName: 'Swarm node live', stdio: 'ignore' })
      const timeline: Array<{ at: number, type: string, peers?: number }> = []
      let ready = false
      let failure: string | undefined
      child.on('message', (message: { type: string, count?: number, peers?: number, message?: string }) => {
        timeline.push({ at: Date.now() - started, type: message.type, ...(message.count === undefined ? {} : { peers: message.count }) })
        if (message.type === 'ready') ready = true
        if (message.type === 'failed') failure = message.message
      })
      child.postMessage({ type: 'start', config: { kind: 'swarm-node', apiPort: arg.apiPort, dataDir: arg.data, componentDir: arg.componentDir, componentName: arg.name, files: arg.files, dohEndpoints: arg.dohEndpoints } })
      while (!ready && failure === undefined && Date.now() - started < arg.readyByMs) await new Promise((resolveWait) => setTimeout(resolveWait, 250))
      let chunk: string | undefined
      let chunkMs: number | undefined
      let memoryMb: number | undefined
      if (ready) {
        const asked = Date.now()
        const response = await fetch(`http://127.0.0.1:${String(arg.apiPort)}/chunks/${arg.chunk}`, { signal: AbortSignal.timeout(20_000) })
        chunkMs = Date.now() - asked
        if (response.ok) chunk = Buffer.from(await response.arrayBuffer()).toString('hex')
        const metric = electronApp.getAppMetrics().find((entry) => entry.name === 'Swarm node live')
        memoryMb = metric === undefined ? undefined : Math.round(metric.memory.workingSetSize / 1024)
      }
      child.kill()
      return { timeline, failure, chunk, chunkMs, memoryMb }
    }, { host, apiPort, data: data as string, componentDir, name: process.env['ORIVON_SWARM_NODE_NAME'] ?? manifest.name, files: manifest.files, dohEndpoints: DEFAULT_ENDPOINTS.dnsOverHttps, chunk: CHUNK, readyByMs: READY_BY_MS })

    console.log(`[swarm-node live] ${JSON.stringify({ chunkMs: run.chunkMs, memoryMb: run.memoryMb, timeline: run.timeline.filter((entry) => entry.type !== 'peers' || (entry.peers ?? 0) % 10 === 0) })}`)
    expect(run.failure).toBeUndefined()
    expect(run.timeline.map((entry) => entry.type)).toContain('listening')
    expect(run.timeline.map((entry) => entry.type)).toContain('ready')
    expect(run.chunk).toBeDefined()
    const bytes = Buffer.from(run.chunk as string, 'hex')
    expect(bytes.length).toBe(392)
    expect(chunkAddress(bytes)).toBe(CHUNK)
    expect(hex(bytes.subarray(0, 8))).toMatch(/^[0-9a-f]{16}$/)
    expect(run.memoryMb).toBeLessThan(700)
  }, 180_000)

  it('opens the site the manifest chunk roots, through the shell: the node starts on demand and the page loads from verified chunks', async () => {
    const componentDir = process.env['ORIVON_SWARM_NODE_DIR'] ?? resolve('resources/swarm-node')
    const shell = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: { ORIVON_SWARM_NODE_DIR: componentDir } })
    try {
      await waitFor(() => shell.windows().length === 2)
      const chrome = findChrome(shell)
      await waitForAddressBarStable(chrome)
      const started = Date.now()
      await clickAddressBarRetrying(chrome, `bzz://${CHUNK}`)
      const cid = referenceCid(CHUNK)
      const shown = await waitForTab(chrome, { address: `bzz://${cid}/` })
      let view = findViewShowing(shell, chrome, `https://${cid}.bzz.orivon/`)
      // A first mount may end at "still finding peers, try again in a moment": the person types the address again, so the test does.
      const refusals: string[] = []
      let askedAt = Date.now()
      await waitFor(async () => {
        view = findViewShowing(shell, chrome, `https://${cid}.bzz.orivon/`)
        if (view === undefined) return false
        const seen = await evaluateRetrying(view, () => ({ title: document.title, words: document.body.innerText })).catch(() => ({ title: '', words: '' }))
        if (seen.title === '') return false
        if (!/^Cannot /.test(seen.title)) return true
        if (Date.now() - askedAt > 8_000) {
          refusals.push(seen.words.replace(/\s+/g, ' ').slice(0, 300))
          askedAt = Date.now()
          await clickAddressBarRetrying(chrome, `bzz://${CHUNK}`)
        }
        return false
      }, 85_000)
      if (refusals.length > 0) console.log(`[swarm-node live] the address was refused ${String(refusals.length)} time(s): ${JSON.stringify(refusals)}`)
      const page = view === undefined ? undefined : await evaluateRetrying(view, () => ({ title: document.title, text: document.body.innerText.length, words: document.body.innerText.slice(0, 600), origin: location.origin }))
      console.log(`[swarm-node live] page after ${String(Date.now() - started)} ms: ${JSON.stringify({ shown: shown.info, page })}`)
      expect(view).toBeDefined()
      expect(page?.origin).toBe(`https://${cid}.bzz.orivon`)
      expect(page?.title).not.toMatch(/^Cannot /)
      expect(page?.text).toBeGreaterThan(0)
    } finally {
      await closeElectronApp(shell, APP_CLOSE_RACE_MS)
    }
  }, 180_000)
})

/** The one public Gnosis RPC the test's answerer reads from (the node is given none): a test of this build only, never an address in the product. */
const CHAIN_RPC = process.env['ORIVON_SWARM_NODE_CHAIN_RPC'] ?? 'https://rpc.gnosischain.com'
/** The build under test: the chain import is in a build of this branch, not in the one the app pins. */
const BUILD_DIR = process.env['ORIVON_SWARM_NODE_DIR']
/** How long a chain call is held, one run of the steps per figure; a hold suspends the node's one thread for that long, and 0 is a control. */
const HOLDS_MS = (process.env['ORIVON_SWARM_NODE_HOLDS_MS'] ?? '5000').split(',').map(Number)

const sleep = async (ms: number): Promise<void> => { await new Promise((done) => setTimeout(done, ms)) }

/** One function of the chain's standard code, answered from a public RPC the way the standard's provider answers it. Nothing is ever sent: a transaction is refused. */
async function readFromGnosis (fn: string, args: readonly unknown[]): Promise<ChainResult> {
  const block = (at: number): unknown => args[at] ?? 'latest'
  const requests: Record<string, () => { method: string, params: unknown[], answer: (result: unknown) => unknown }> = {
    chainId: () => ({ method: 'eth_chainId', params: [], answer: integer }),
    blockNumber: () => ({ method: 'eth_blockNumber', params: [], answer: integer }),
    getBalance: () => ({ method: 'eth_getBalance', params: [args[0], block(1)], answer: text }),
    getTransactionCount: () => ({ method: 'eth_getTransactionCount', params: [args[0], block(1)], answer: integer }),
    getCode: () => ({ method: 'eth_getCode', params: [args[0], block(1)], answer: bytes }),
    call: () => ({ method: 'eth_call', params: [transactionParam(args[0]), block(1)], answer: (result) => ({ data: bytes(result), revert: null, offchainLookup: null }) }),
    getLogs: () => ({ method: 'eth_getLogs', params: [args[0]], answer: (result) => array(result, log) })
  }
  if (!Object.hasOwn(requests, fn)) return { ok: false, failure: 'denied' }
  try {
    const request = (requests[fn] as () => { method: string, params: unknown[], answer: (result: unknown) => unknown })()
    const response = await fetch(CHAIN_RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: request.method, params: request.params }), signal: AbortSignal.timeout(15_000) })
    const body = await response.json() as { result?: unknown, error?: { code?: number, data?: string } }
    if (body.error?.code === 3 && typeof body.error.data === 'string') return { ok: true, value: { data: null, revert: bytes(body.error.data), offchainLookup: null } }
    return body.error === undefined ? { ok: true, value: request.answer(body.result) } : { ok: false, failure: 'unavailable' }
  } catch {
    return { ok: false, failure: 'unavailable' }
  }
}

function pinsOf (directory: string): PinnedFile[] {
  return readdirSync(directory).filter((name) => /\.(js|wasm)$/.test(name)).map((name) => {
    const content = readFileSync(join(directory, name))
    return { name, bytes: content.length, sha256: createHash('sha256').update(content).digest('hex') }
  })
}

describe.skipIf(!LIVE || BUILD_DIR === undefined)('the Swarm node reaches the chain through the host, live', () => {
  let data: string | undefined

  beforeAll(async () => { data = await mkdtemp(join(tmpdir(), 'orivon-swarm-node-chain-live-')) })
  afterAll(async () => { if (data !== undefined) await rm(data, { recursive: true, force: true }) })

  /** Starts the node under Node with JSPI, as the utility process starts it, and answers each of its chain calls with `answer`; `hold(ms)` delays the next one. */
  async function startChainNode (answer: (fn: string, args: readonly unknown[]) => Promise<ChainResult>) {
    const root = data as string
    const entry = join(root, 'chain-live-entry.cjs')
    await build({ entryPoints: [fileURLToPath(new URL('./swarm-node-chain-live-entry.ts', import.meta.url))], bundle: true, platform: 'node', format: 'cjs', outfile: entry, logLevel: 'silent' })
    const apiPort = await freePort()
    const config: LocalNodeConfig = { kind: 'swarm-node', apiPort, dataDir: join(root, `node-${String(apiPort)}`), componentDir: BUILD_DIR as string, componentName: process.env['ORIVON_SWARM_NODE_NAME'] ?? 'swarm-node', files: pinsOf(BUILD_DIR as string), dohEndpoints: DEFAULT_ENDPOINTS.dnsOverHttps }
    const node = {
      base: `http://127.0.0.1:${String(apiPort)}`,
      started: Date.now(),
      timeline: [] as Array<{ at: number, type: string }>,
      calls: [] as Array<{ fn: string, startedAt: number, endedAt: number, ok: boolean }>,
      lines: [] as string[],
      failure: undefined as string | undefined,
      held: 0,
      hold (ms: number): void { node.held = ms },
      child: fork(entry, [JSON.stringify(config)], { execArgv: ['--experimental-wasm-jspi'], serialization: 'advanced', stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
    }
    node.child.on('message', (message: { type: string, id?: number, fn?: string, args?: unknown[], line?: string, message?: string }) => {
      if (message.type === 'log') {
        node.lines.push(message.line ?? '')
        return
      }
      if (message.type === 'chain-call') {
        const holdNow = node.held
        node.held = 0
        const startedAt = Date.now()
        void (async () => {
          if (holdNow > 0) await sleep(holdNow)
          const result = await answer(message.fn ?? '', message.args ?? [])
          node.calls.push({ fn: message.fn ?? '', startedAt, endedAt: Date.now(), ok: result.ok })
          if (node.child.connected) node.child.send({ type: 'chain-reply', id: message.id, ...result })
        })()
        return
      }
      node.timeline.push({ at: Date.now() - node.started, type: message.type })
      if (message.type === 'failed') node.failure = message.message
    })
    return node
  }

  it('is ready, with a page read answered, when no chain source answers: every call is unavailable', async () => {
    const node = await startChainNode(async () => ({ ok: false, failure: 'unavailable' }))
    try {
      while (!node.timeline.some((entry) => entry.type === 'ready') && node.failure === undefined && Date.now() - node.started < READY_BY_MS) await sleep(250)
      expect(node.failure, node.lines.slice(-5).join(' | ')).toBeUndefined()
      expect(node.timeline.map((entry) => entry.type)).toContain('ready')
      const state = await fetch(`${node.base}/chainstate`, { signal: AbortSignal.timeout(30_000) }).then((response) => response.status).catch(() => -1)
      const chunk = await fetch(`${node.base}/chunks/${CHUNK}`, { signal: AbortSignal.timeout(60_000) })
      console.log(`[swarm-node chain live] every call unavailable: ready after ${String(node.timeline.find((entry) => entry.type === 'ready')?.at)} ms; /chainstate ${String(state)}; chunk ${String(chunk.status)}; asked ${JSON.stringify([...new Set(node.calls.map((call) => call.fn))])}`)
      expect(node.calls.length).toBeGreaterThan(0)
      expect(node.calls.every((call) => !call.ok)).toBe(true)
      expect(chunk.ok).toBe(true)
      expect((await chunk.arrayBuffer()).byteLength).toBe(392)
    } finally {
      node.child.kill('SIGKILL')
    }
  }, 240_000)

  it('answers a chain read through the import, and keeps its peers and a page read in flight while one call is held', async () => {
    const node = await startChainNode(readFromGnosis)
    const { base, started, timeline, calls, lines, child } = node
    const failure = (): string | undefined => node.failure
    const peersOf = async (): Promise<number> => {
      try {
        const body = await (await fetch(`${base}/peers`, { signal: AbortSignal.timeout(5_000) })).json() as { peers?: unknown[] }
        return body.peers?.length ?? -1
      } catch {
        return -1
      }
    }
    try {
      while (!timeline.some((entry) => entry.type === 'ready') && failure() === undefined && Date.now() - started < READY_BY_MS) await sleep(250)
      expect(failure(), lines.slice(-5).join(' | ')).toBeUndefined()
      expect(timeline.map((entry) => entry.type)).toContain('ready')

      // The chain context the node builds at its start reads the chain through the import before /chainstate answers.
      let state: { status: number, body: { block?: number, chainTip?: number } } | undefined
      const chainWaitStart = Date.now()
      while (Date.now() - chainWaitStart < 60_000) {
        const response = await fetch(`${base}/chainstate`, { signal: AbortSignal.timeout(20_000) }).catch(() => undefined)
        if (response !== undefined && response.status !== 503) {
          state = { status: response.status, body: await response.json() as { block?: number } }
          break
        }
        await sleep(1_000)
      }
      const methods = [...new Set(calls.map((call) => call.fn))]
      console.log(`[swarm-node chain live] /chainstate ${JSON.stringify(state)} after ${String(Date.now() - chainWaitStart)} ms; functions asked of the host: ${JSON.stringify(methods)}`)
      expect(state?.status).toBe(200)
      expect(state?.body.block).toBeGreaterThan(0)
      expect(methods).toContain('blockNumber')

      // Each hold: one call held, a page read started just before it, a request to the node's API made while it is held, and the peers read every second until they settle.
      for (const holdMs of HOLDS_MS) {
        const callsBefore = calls.length
        const peersBefore = await peersOf()
        node.hold(holdMs)
        const t0 = Date.now()
        const series: Array<[number, number]> = []
        let sampling = true
        const sampler = (async () => { while (sampling) { const peers = await peersOf(); series.push([Math.round((Date.now() - t0) / 100) / 10, peers]); await sleep(1_000) } })()
        const chunkRead = fetch(`${base}/chunks/${CHUNK}`, { signal: AbortSignal.timeout(60_000) }).then(async (response) => ({ ok: response.ok, size: response.ok ? (await response.arrayBuffer()).byteLength : 0, ms: Date.now() - t0 })).catch(() => ({ ok: false, size: 0, ms: Date.now() - t0 }))
        await sleep(200)
        const heldState = fetch(`${base}/chainstate`, { signal: AbortSignal.timeout(30_000) }).then((response) => response.status).catch(() => -1)
        await sleep(1_000)
        const healthAt = Date.now()
        const health = await fetch(`${base}/health`, { signal: AbortSignal.timeout(20_000) }).then((response) => response.status).catch(() => -1)
        const healthMs = Date.now() - healthAt
        const heldStatus = await heldState
        const heldMs = Date.now() - t0 - 200
        const chunk = await chunkRead
        const heldCall = calls.slice(callsBefore).find((call) => call.fn === 'blockNumber')
        await sleep(25_000)
        sampling = false
        await sampler
        console.log(`[swarm-node chain live] one call held ${String(holdMs)} ms: ${JSON.stringify({ peersBefore, healthStatus: health, healthAnsweredAfterMs: healthMs, chainstateStatus: heldStatus, chainstateMs: heldMs, heldCallMs: heldCall === undefined ? undefined : heldCall.endedAt - heldCall.startedAt, chunk })}\n  peers by second since the hold began: ${JSON.stringify(series)}`)
        expect(heldCall).toBeDefined()
        expect(health).toBe(200)
        expect(chunk.ok).toBe(true)
        expect(chunk.size).toBe(392)
        expect(series.at(-1)?.[1]).toBeGreaterThan(0)
      }
    } finally {
      child.kill('SIGKILL')
    }
  }, 120_000 + 45_000 * HOLDS_MS.length)
})
