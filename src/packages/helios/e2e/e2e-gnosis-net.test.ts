// A page's read of Gnosis Chain, in the real shell with no network and no checkpoint for the light client to start from. A page that asks for GNOSIS_NET_0_1
// is handed the module's functions, every one is answered `unavailable` in the router's one wording, nothing reaches a Gnosis server (the names Orivon's
// default ones are reached by are all pointed at a listener that counts the connections made to it), and the light client's failure is said in Settings and
// in the log without an address. The light client is on and a test build asks no beacon server, so the fail-closed rule is the one that is exercised: it starts
// from a checkpoint it was just given and from no other.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/nodes/e2e/e2e-gnosis-net.test.ts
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
import { openSettings } from '../../../../test/support/web3sites-kept-support.js'
import { gnosisBuild } from '../../../../test/support/gnosis-replay-support.js'
import { GNOSIS_ENDPOINTS } from '../../../main/verifier/endpoints.js'
import { bytesOf, openSite, runCode } from '../../../../test/integrations/code-support.js'
import type { AppServer, CodeStep } from '../../../../test/integrations/code-support.js'

const CODE = 'GNOSIS_NET_0_1'
const UNAVAILABLE = 'no provider can answer this call now'
const ADDRESS = '0xe91d153e0b41518a2ce8dd3d7944fa863463a97d'
const HASH = `0x${'ab'.repeat(32)}`
const NO_CHECKPOINT = 'no recent Gnosis Chain checkpoint could be fetched'
/**
 * The pinned files of the light client, when the run has them (fetched into `resources/gnosis-light-client` by `node scripts/build/fetch-local-nodes.mjs`, or the
 * folder `ORIVON_GNOSIS_LIGHT_CLIENT_DIR` names): then the client starts, asks main for a checkpoint, is given none and fails closed. A run without them is told
 * so, in words that name the file, and starts nothing. Either way nothing is asked of a server.
 */
const BUILD = gnosisBuild()?.directory
const NO_FILES = /file index\.js is missing/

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
let counter: { readonly server: Server, readonly port: number, readonly connections: string[] }
const servers: AppServer[] = []

/** A listener on loopback that counts each connection made to it and closes it at once: a name pointed at it is reached only by a request that was made. */
async function startCounter (): Promise<typeof counter> {
  const connections: string[] = []
  const server = createServer((socket) => { connections.push(`${socket.remoteAddress ?? ''}`); socket.destroy() })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return { server, port: (server.address() as { port: number }).port, connections }
}

const hostsOf = (urls: readonly string[]): string[] => [...new Set(urls.map((url) => new URL(url).hostname))]

beforeAll(async () => {
  counter = await startCounter()
  const names = hostsOf([...GNOSIS_ENDPOINTS.executionRpcs, GNOSIS_ENDPOINTS.consensusRpc, ...GNOSIS_ENDPOINTS.checkpointBeaconApis])
  const rules = `${names.map((name) => `MAP ${name} 127.0.0.1:${String(counter.port)}`).join(', ')}, ${HERMETIC_RESOLVER.replace('--host-resolver-rules=', '')}`
  // The later `--host-resolver-rules` is the one in force: the names of Gnosis Chain's servers lead to the counter, every other name to nowhere.
  const launched = await launchShell({ args: [`--host-resolver-rules=${rules}`], env: { ORIVON_ETH_LIGHT_CLIENT: 'on', ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ...(BUILD === undefined ? {} : { ORIVON_GNOSIS_LIGHT_CLIENT_DIR: BUILD }) } })
  app = launched.app
  chrome = launched.chrome
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await new Promise<void>((resolve) => { counter.server.close(() => { resolve() }) })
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

it('[app:gnosis-net-0-1-unavailable-without-a-checkpoint] a page that asks for GNOSIS_NET_0_1 has every function of the module, each is answered unavailable while the light client has no checkpoint to start from, and no Gnosis server is reached', async () => {
  const { site, view } = await openSite(app, chrome, 'gnosis-net', [{ code: CODE, groups: ['read', 'broadcast'] }])
  servers.push(site)

  const run = await runCode(site, view, CODE, STEPS)
  expect(run.functions, 'a provider answers the code, so the page is handed its functions').toEqual(expect.arrayContaining(STEPS.map((step) => step.fn)))
  expect(run.steps).toEqual(STEPS.map(() => ({ ok: false, code: 'unavailable' })))
  expect(await words(site, view)).toEqual({ code: 'unavailable', message: UNAVAILABLE })

  // Settings and the log say why nothing answered, and name no server.
  const settings = await openSettings(app, chrome, '/web3')
  const row = '#row-web3-gnosis-state'
  const reason = BUILD === undefined ? NO_FILES : new RegExp(`Failed: ${NO_CHECKPOINT}\\. Trying again`)
  expect(await waitFor(async () => (await settings.locator(row).count()) > 0, 20_000)).toBe(true)
  expect(await waitFor(async () => reason.test((await settings.locator(row).textContent()) ?? ''), 20_000)).toBe(true)
  const shown = (await settings.locator(row).textContent()) ?? ''

  const profile = profileDirOf(app)
  const log = async (): Promise<string> => profile === undefined ? '' : await readFile(join(profile, 'diagnostics', 'logs', 'current.log'), 'utf8').catch(() => '')
  const logged = BUILD === undefined ? 'file index.js is missing' : `Gnosis light client failed: ${NO_CHECKPOINT}`
  expect(await waitFor(async () => (await log()).includes(logged), 20_000)).toBe(true)
  const text = await log()
  for (const name of hostsOf([...GNOSIS_ENDPOINTS.executionRpcs, GNOSIS_ENDPOINTS.consensusRpc, ...GNOSIS_ENDPOINTS.checkpointBeaconApis])) {
    expect(text, `the log names ${name}`).not.toContain(name)
    expect(shown, `Settings names ${name}`).not.toContain(name)
  }

  expect(counter.connections, 'a connection reached the servers Orivon asks for Gnosis Chain').toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
