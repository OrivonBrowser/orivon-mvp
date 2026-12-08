// A page's read of Gnosis Chain, in the real shell, with servers that give no checkpoint: the Helios package's page asks for one as its light client starts and, when none can be had,
// fails closed. A page that asks for GNOSIS_NET_0_1 is handed the module's functions, every read is answered `unavailable` in the router's one wording (the send, a write, is
// answered `timeout`, as every write an installed integration fails to make is: it may have left, so no other provider is handed it), and the log says why nothing answered, in words that name no server. The names of Orivon's Gnosis servers are all pointed (ORIVON_TEST_INTEGRATION_SERVERS, the seam of the integrations' own sockets) at two
// listeners that count and close each connection: the servers that vouch for a checkpoint are asked, and no execution server is, since the light client never started.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/helios/e2e/e2e-gnosis-net.test.ts
import { createServer } from 'node:net'
import type { Server } from 'node:net'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { pageCall } from '../../../../test/app-behaviours/app-behaviour-support.js'
import { assertNoElectronSurvivors, profileDirOf } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { HERMETIC_RESOLVER, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { GNOSIS_ENDPOINTS } from '../../../main/verifier/endpoints.js'
import { bytesOf, openSite, runCode } from '../../../../test/integrations/code-support.js'
import type { AppServer, CodeStep } from '../../../../test/integrations/code-support.js'

const CODE = 'GNOSIS_NET_0_1'
const UNAVAILABLE = 'no provider can answer this call now'
const ADDRESS = '0xe91d153e0b41518a2ce8dd3d7944fa863463a97d'
const HASH = `0x${'ab'.repeat(32)}`
const NO_CHECKPOINT = 'no recent Gnosis Chain checkpoint could be fetched'
/** The servers that vouch for a checkpoint, and the execution servers the started client would read the chain from. */
const BEACON_HOSTS = [...new Set([GNOSIS_ENDPOINTS.consensusRpc, ...GNOSIS_ENDPOINTS.checkpointBeaconApis].map((url) => new URL(url).hostname))]
const EXECUTION_HOSTS = [...new Set(GNOSIS_ENDPOINTS.executionRpcs.map((url) => new URL(url).hostname))]
/** Every function of the module, each with arguments that pass the shape check, so what is answered is the provider's and not the router's refusal. */
const STEPS: readonly CodeStep[] = [
  { fn: 'chainId' },
  { fn: 'blockNumber' },
  { fn: 'getBalance', args: [ADDRESS] },
  { fn: 'getTransactionCount', args: [ADDRESS] },
  { fn: 'getCode', args: [ADDRESS] },
  { fn: 'call', args: [{ to: ADDRESS, data: bytesOf('313ce567') }] },
  { fn: 'getLogs', args: [{ fromBlock: '0x1', toBlock: '0x2' }] },
  { fn: 'getTransactionReceipt', args: [HASH] },
  { fn: 'sendRawTransaction', args: [bytesOf(Buffer.from('02f8010101', 'hex'))] }
]

let app: ElectronApplication
let chrome: Page
interface Counter { readonly server: Server, readonly port: number, readonly connections: string[] }
let beacons: Counter
let executions: Counter
const servers: AppServer[] = []

/** A listener on loopback that counts each connection made to it and closes it at once: a name pointed at it is reached only by a request that was made. */
async function startCounter (): Promise<Counter> {
  const connections: string[] = []
  const server = createServer((socket) => { connections.push(`${socket.remoteAddress ?? ''}`); socket.destroy() })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return { server, port: (server.address() as { port: number }).port, connections }
}

beforeAll(async () => {
  beacons = await startCounter()
  executions = await startCounter()
  // The integrations' sockets dial the declared name `host:443`; the seam makes each name's dial reach the listener of its kind, and a name no pattern names is refused before it is asked.
  const standIn = { ...Object.fromEntries(BEACON_HOSTS.map((host) => [`${host}:443`, beacons.port])), ...Object.fromEntries(EXECUTION_HOSTS.map((host) => [`${host}:443`, executions.port])) }
  const launched = await launchShell({ args: [HERMETIC_RESOLVER], env: { ORIVON_ETH_LIGHT_CLIENT: 'on', ORIVON_TEST_INTEGRATION_SERVERS: JSON.stringify(standIn) } })
  app = launched.app
  chrome = launched.chrome
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  for (const counter of [beacons, executions]) await new Promise<void>((resolve) => { counter.server.close(() => { resolve() }) })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** One call asked of the page's handle, answered with the code and the words of the error it rejected with. */
async function words (site: AppServer, view: Page): Promise<{ readonly code?: string | undefined, readonly message?: string | undefined }> {
  return await pageCall(site, view, async () => {
    const orivon = (window as unknown as { orivon: { use: (code: string) => Promise<Record<string, () => Promise<unknown>> | null> } }).orivon
    const handle = await orivon.use('GNOSIS_NET_0_1')
    try {
      await handle?.['blockNumber']?.()
      return {}
    } catch (error) {
      return { code: (error as { code?: string }).code, message: (error as { message?: string }).message }
    }
  })
}

it('[app:gnosis-net-0-1-unavailable-without-a-checkpoint] a page that asks for GNOSIS_NET_0_1 has every function of the module, each is answered unavailable while the light client has no checkpoint to start from, and no execution server is reached', async () => {
  const { site, view } = await openSite(app, chrome, 'gnosis-net', [{ code: CODE, groups: ['read', 'broadcast'] }])
  servers.push(site)

  const run = await runCode(site, view, CODE, STEPS)
  expect(run.functions, 'a provider answers the code, so the page is handed its functions').toEqual(expect.arrayContaining(STEPS.map((step) => step.fn)))
  // A write an installed integration fails to make is answered `timeout` (the router's rule: the bytes may have left, so no other provider is handed them); every read is `unavailable`.
  expect(run.steps).toEqual(STEPS.map((step) => step.fn === 'sendRawTransaction' ? { ok: false, code: 'timeout' } : { ok: false, code: 'unavailable' }))
  expect(await words(site, view)).toEqual({ code: 'unavailable', message: UNAVAILABLE })

  // The log says why nothing answered, in the client's own words, and the words name no server.
  const profile = profileDirOf(app)
  const log = async (): Promise<string> => profile === undefined ? '' : await readFile(join(profile, 'diagnostics', 'logs', 'current.log'), 'utf8').catch(() => '')
  const reason = new RegExp(`failed: unavailable: Helios failed: ${NO_CHECKPOINT}`)
  expect(await waitFor(async () => reason.test(await log()), 20_000), 'the log says the client had no checkpoint').toBe(true)
  // The line the page's own fetch writes for a request that failed names its origin and path (as Chromium's does for a native one); the client's words, which say why nothing answered, name none.
  const told = (await log()).split('\n').filter((line) => line.includes(NO_CHECKPOINT))
  expect(told.length, 'the log has the client\'s words').toBeGreaterThan(0)
  for (const name of [...BEACON_HOSTS, ...EXECUTION_HOSTS]) expect(told.join('\n'), `the client's words name ${name}`).not.toContain(name)

  // The servers that vouch for a checkpoint were asked, since a client starts from one it was just given; none that the started client reads the chain from was.
  expect(beacons.connections.length, 'the servers that vouch for a checkpoint were not asked').toBeGreaterThan(0)
  expect(executions.connections, 'a connection reached an execution server of Orivon\'s').toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
