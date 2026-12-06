// A name resolver that opens no connection of its own, and reads Ethereum through ETH_NET_0_1_READONLY while it answers, resolves the names of a website that has a
// tunnel (the Nym profile's front, which a website whose entry is Nym is carried by): the host walks the name on Nym's route, main serves the resolver for that
// website, and the read the resolver makes inside its answer carries the same website and the same tunnel, so the Ethereum provider it reaches reads by Nym and by no
// other road. The proof is on the wire and in the page: the fixture chain was asked, and the stand-in for Nym records the connection it was asked through, while the
// resolver's own page keeps what its read came back with. The same name on the host's own road is the control: the resolver answers it and its read is answered
// without Nym. The Ethereum provider that holds a call in a tunnel is a node a site offers as a page (the browser's own row starts off in a test build, and a suite's
// stand-in node holds no call in a tunnel): its host on Nym's route asks the fixture chain itself, so the stand-in is asked for the connection.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-tunnel-name-reads.test.ts
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import type { Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { FrontEndpoint, FrontEndpointsSeam } from '../../src/main/route/front-endpoints-test-seam.js'
import { EMPTY_WASM, FAKE_NYM_MODULE } from '../app-behaviours/nym-stand-in.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { ethNodePageSiteFiles } from '../apps/integrations/node-pages/eth-site.mjs'
import { connectCapabilities } from '../apps/integrations/site-files.mjs'
import { APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { answerQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { seam as hosting } from './install-seam-support.js'
import { NAMED_HOST, NAMED_HOST_RULES } from './use-support.js'

const SITE = 'reading-resolver.eth'
const ORIGIN = `https://${SITE}`
const READ = 'ETH_NET_0_1_READONLY'
/** A name the resolver answers, and one it answers the same way for the host's own road. */
const ANSWERED = 'site.readns'
const CONTROL = 'control.readns'
/** A website whose entry is Nym: the front that carries it is the Nym profile's. */
const NYM_ORIGIN = 'https://through-nym.test'
const PAGE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>tunnel name reads fixture</title><body>opened from a resolver\'s answer</body>' }
const TEST_TIMEOUT_MS = DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS + 360_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Hook {
  readonly outcomes: Array<{ outcome: string }>
}

interface Read {
  readonly name: string
  readonly value?: unknown
  readonly error?: string
}

async function installed (app: ElectronApplication): Promise<number> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return hook.outcomes.filter((outcome) => outcome.outcome === 'installed').length
  })
}

/** Adds the resolver offered at `site` the way a person adds it from a site: the install's one question, and nothing after it. */
async function install (app: ElectronApplication, site: string): Promise<void> {
  await app.evaluate((_, url) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
  }, `https://${site}/`)
  const asking = await waitQuestion(app, 90_000)
  await asking.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Add to browser')
  expect(await waitFor(async () => await installed(app) >= 1, 90_000), `${site} was installed`).toBe(true)
}

const front = async <K extends keyof FrontEndpointsSeam>(app: ElectronApplication, method: K, ...args: Parameters<FrontEndpointsSeam[K]>): Promise<Awaited<ReturnType<FrontEndpointsSeam[K]>>> =>
  await app.evaluate(async (_electron, [name, params]) => {
    const found = (globalThis as unknown as { __orivonDevFrontEndpoints?: Record<string, (...rest: unknown[]) => unknown> }).__orivonDevFrontEndpoints
    if (found === undefined) throw new Error('the front endpoints seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    return await found[name as string]!(...(params as unknown[]))
  }, [method, args] as const) as Awaited<ReturnType<FrontEndpointsSeam[K]>>

/** What a front answers a `CONNECT` with: the status line's code, and the open connection (which carries the bytes after a 200). */
async function connectVia (endpoint: FrontEndpoint, target: string): Promise<{ readonly status: number, readonly socket: Socket }> {
  const socket = connect(endpoint.port, '127.0.0.1')
  await new Promise<void>((resolve, reject) => { socket.once('connect', resolve); socket.once('error', reject) })
  const proof = Buffer.from(`${endpoint.username}:${endpoint.secret}`).toString('base64')
  socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\nProxy-Authorization: Basic ${proof}\r\n\r\n`)
  const status = await new Promise<number>((resolve, reject) => {
    let head = ''
    const onData = (chunk: Buffer): void => {
      head += chunk.toString('latin1')
      if (!head.includes('\r\n\r\n')) return
      socket.off('data', onData)
      resolve(Number(head.split(' ')[1]))
    }
    socket.on('data', onData)
    socket.once('error', reject)
    socket.once('close', () => { resolve(0) })
  })
  return { status, socket }
}

it('[tunnel-name-reads] a resolver that opens no connection and reads Ethereum while it answers resolves a website that has a tunnel, and the read it makes leaves by that tunnel', async () => {
  await runPhase('tunnel-name-reads', async (check) => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-tunnel-name-reads-'))
    const moduleDir = join(dir, 'module')
    mkdirSync(moduleDir)
    writeFileSync(join(moduleDir, 'smolmix_wasm.js'), FAKE_NYM_MODULE)
    writeFileSync(join(moduleDir, 'smolmix_wasm_bg.wasm'), EMPTY_WASM)
    const nymLog = join(dir, 'fake.log')
    writeFileSync(nymLog, '')
    const nymConfig = join(dir, 'fake.json')
    const chain = await startEthRpcFixture()
    const rpc = new URL(chain.url)
    // The node page asks the chain by a name the browser maps to this computer: a loopback address is never sent through a tunnel, so a read that must leave by one names its server.
    const named = `http://${NAMED_HOST}:${rpc.port}`
    // The stand-in connects the one server the spec names, the fixture chain, and logs the connection it was asked for.
    writeFileSync(nymConfig, JSON.stringify({ log: nymLog, targets: { [`${NAMED_HOST}:${rpc.port}`]: { host: rpc.hostname, port: Number(rpc.port) } } }))
    const dialledByNym = (): boolean => readFileSync(nymLog, 'utf8').split('\n').some((line) => line.startsWith('tcp ') && line.endsWith(`${NAMED_HOST}:${rpc.port}`))
    const chainCalls = (): number => chain.calls.filter((call) => call.method === 'eth_chainId').length
    /** What the chain was asked before the reads under test: the node's install tests ask it too. */
    let before = 0

    const probe = await startFixtureGateway({ page: PAGE }, {})
    const cid = probe.roots['page']!
    await probe.close()
    const content = `ipfs://${cid}`
    const reading = await withDeclaredTree(fixturensResolverFiles({
      appId: 'fixturens.reading.example',
      namespaces: ['.readns'],
      title: 'Reading names',
      uses: [{ code: READ, why: 'reads the chain the names live on' }],
      reads: { code: READ, fn: 'chainId' },
      names: { [ANSWERED]: { ownerDefault: { type: 'ipfs', value: content } }, [CONTROL]: { ownerDefault: { type: 'ipfs', value: content } } }
    }))
    const node = await withDeclaredTree(ethNodePageSiteFiles({ appId: 'tunnel.reads.node', uses: [], capabilities: connectCapabilities(named), forward: named }))
    const rig = await startRig({ reading, node, page: PAGE }, {})
    let app: ElectronApplication | undefined
    try {
      const live = await launchPhase(rig, {
        names: { [SITE]: 'reading' },
        owners: ownedByPublisher(SITE),
        args: [NAMED_HOST_RULES],
        env: { ORIVON_TEST_NYM_MODULE: moduleDir, ORIVON_TEST_NYM_FAKE: nymConfig, ORIVON_TEST_ETH_RPC: chain.url },
        seed: (profile) => {
          // The website's entry is Nym, as a person's pick is saved: its traffic goes by the Nym profile, whose front the seam names.
          writeFileSync(join(profile, 'routes.json'), JSON.stringify({ version: 1, profiles: 1, kinds: 1, origins: [NYM_ORIGIN], via: { [NYM_ORIGIN]: 'nym' }, off: [], apart: [], apartProxy: [], apartDirect: [], apartIntegration: [] }))
        }
      })
      app = live
      await stubNativeDialogs(live)
      await install(live, SITE)
      // The node is added through the install the browser tests every declaration by, which asks no question. It is served from the address of its files, not from a name: a node
      // that answers the code the `.eth` resolver reads through could not be loaded from a `.eth` name, which the resolver must read before the node starts.
      const nodeAdded = await hosting<{ outcome: string }>(live, 'install', `https://${rig.gateway.roots['node']!}.ipfs.orivon/`, ['node'])
      expect(nodeAdded.outcome, JSON.stringify(nodeAdded)).toBe('installed')
      const principal = integrationPrincipal(ORIGIN, 'fixturens') ?? ''
      const reads = async (): Promise<Read[]> => await hosting<Read[]>(live, 'call', principal, 'askedReads')
      // A name asked for a website in a tunnel is answered by the resolver's instance on that tunnel, whose page keeps what its own read came back with.
      const readsOnNym = async (): Promise<Read[]> => await hosting<Read[]>(live, 'call', principal, 'askedReads', null, 'nym')

      before = chainCalls()
      const name = await front(live, 'name')
      const nym = await front(live, 'tunnel', NYM_ORIGIN)
      check('the name front listens and the Nym profile has a front of its own', name !== undefined && nym !== undefined && name.port !== nym.port)
      if (name === undefined || nym === undefined) return
      const answers = async (host: string): Promise<string[]> => (await front(live, 'outcomes')).filter((asked) => asked.host === host).map((asked) => `${asked.route ?? 'own'}:${asked.kind}${asked.reason === undefined ? '' : `(${asked.reason})`}`)

      // The control: the host's own road, where the resolver answers and the read it makes is answered with no tunnel in it.
      const direct = await connectVia(name, `${CONTROL}:443`)
      direct.socket.destroy()
      check(`the name front opens a name its resolver answered (status ${String(direct.status)}, ${(await answers(CONTROL)).join(',')})`, direct.status === 200 && (await answers(CONTROL)).join(',') === 'own:content')
      const afterControl = await reads()
      check(`the resolver's read of Ethereum came back with the chain (${JSON.stringify(afterControl)})`, afterControl.length === 1 && afterControl[0]?.name === CONTROL && afterControl[0].error === undefined && afterControl[0].value !== undefined)
      check('the chain was asked, and the Nym stand-in dialled nothing', chainCalls() === before + 1 && !dialledByNym())

      // The website that has a tunnel: the same resolver, asked on Nym's route.
      const asked = chainCalls()
      const throughNym = await connectVia(nym, `${ANSWERED}:443`)
      throughNym.socket.destroy()
      check(`the Nym front opens the name (status ${String(throughNym.status)}, ${(await answers(ANSWERED)).join(',')})`, throughNym.status === 200 && (await answers(ANSWERED)).join(',') === 'nym:content')
      const afterNym = await readsOnNym()
      check(`the resolver's instance on Nym's tunnel was served for the website in the tunnel, and its read of Ethereum came back with the chain (${JSON.stringify(afterNym)})`, afterNym.length === 1 && afterNym[0]?.name === ANSWERED && afterNym[0].error === undefined && afterNym[0].value !== undefined)
      check(`and the resolver's own host answered no call in the tunnel (${JSON.stringify(await reads())})`, (await reads()).length === 1)
      check(`the read reached the chain, and by Nym: the stand-in was asked for a connection to it (the chain was asked ${String(chainCalls() - asked)} times; the stand-in logged ${JSON.stringify(readFileSync(nymLog, 'utf8').split('\n').filter((line) => line.startsWith('tcp ')))})`, chainCalls() === asked + 1 && dialledByNym())
    } finally {
      if (app !== undefined) await closeElectronApp(app).catch(() => {})
      await rig.close()
      await chain.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
