// A Gnosis Chain server of the person's own on this computer is read on this computer, whatever tunnel the nodes follow, and its key is in no status, log, process output or bug report preview. The browser
// is wholly on Nym, with "Use tunnel to run network nodes" on, so the light client's reads of Orivon's servers go through the tunnel (the Nym module is the stand-in `e2e-app-routed-nym` uses, which
// connects only to the names the spec lists and logs each connection it opens): the control reads Orivon's servers first and the stand-in logs and the counter behind it show the tunnel carried them. Then the person's
// own servers, loopback addresses that carry a key in their path, are the ones asked; the fixtures answer at those paths, the tunnel opens no connection to this computer and Orivon's servers are not asked.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/helios/e2e/e2e-gnosis-own-server-tunnel.test.ts
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { EMPTY_WASM, FAKE_NYM_MODULE } from '../../../../test/app-behaviours/nym-stand-in.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, delay, evaluateRetrying, findChrome, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import type { AppServer } from '../../../../test/integrations/code-support.js'
import { GNOSIS_ENDPOINTS } from '../../../main/verifier/endpoints.js'
import { openHeliosPage, shownWords } from './helios-page-support.js'
import { KEY, closeServer, hasBuild, hostsOf, logText, readChain, reportPreview, startBeaconFixture, startCounter, startExecutionFixture } from './helios-fixtures.test-helpers.js'

const cleanups: Array<() => Promise<void> | void> = []
const sites: AppServer[] = []
afterAll(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const popupOf = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().endsWith('/renderer/networks/index.html') && !w.isClosed())

/**
 * The words of the package's card in the Available networks popup: what a person reads of the client's state, which a failing client puts there with its reason. The popup is opened once and read
 * as it stands (a second press of the button would close it); a read of a popup that closed meanwhile says nothing, and the next one opens it again.
 */
async function statusWords (app: ElectronApplication): Promise<string> {
  if (popupOf(app) === undefined) {
    await findChrome(app).click('#networks-btn')
    await waitFor(() => popupOf(app) !== undefined)
  }
  const panel = popupOf(app)
  if (panel === undefined) return ''
  try {
    return await evaluateRetrying(panel, () => document.querySelector('.integration-card[data-id^="https://helios.orivon.eth#"]')?.textContent ?? '')
  } catch {
    return ''
  }
}

it('reads the person\'s own Gnosis Chain server on this computer and not through the tunnel the nodes follow, and shows its key nowhere', async () => {
  const counter = await startCounter()
  const execution = await startExecutionFixture()
  const beacon = await startBeaconFixture()
  cleanups.push(async () => { for (const server of [counter.server, execution.server, beacon.server]) await closeServer(server) })

  const dir = mkdtempSync(join(tmpdir(), 'orivon-helios-tunnel-e2e-'))
  cleanups.push(() => { rmSync(dir, { recursive: true, force: true }) })
  const moduleDir = join(dir, 'module')
  mkdirSync(moduleDir)
  writeFileSync(join(moduleDir, 'smolmix_wasm.js'), FAKE_NYM_MODULE)
  writeFileSync(join(moduleDir, 'smolmix_wasm_bg.wasm'), EMPTY_WASM)
  // The stand-in opens a connection for exactly the names of Orivon's Gnosis servers, to the counter; any other name or address is refused, and each connection it opens is a line of its log.
  const names = hostsOf([...GNOSIS_ENDPOINTS.executionRpcs, GNOSIS_ENDPOINTS.consensusRpc, ...GNOSIS_ENDPOINTS.checkpointBeaconApis])
  const logFile = join(dir, 'fake.log')
  writeFileSync(logFile, '')
  const configFile = join(dir, 'fake.json')
  writeFileSync(configFile, JSON.stringify({ failStart: false, log: logFile, targets: Object.fromEntries(names.map((name) => [`${name}:443`, { host: '127.0.0.1', port: counter.port }])) }))
  const tunnelled = (): string[] => readFileSync(logFile, 'utf8').split('\n').filter((line) => line.startsWith('tcp '))

  const { app, chrome } = await launchShell({
    env: { ORIVON_ETH_LIGHT_CLIENT: 'on', ORIVON_TEST_NYM_MODULE: moduleDir, ORIVON_TEST_NYM_FAKE: configFile },
    seedProfile: async (userDataDir: string) => {
      writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 2, values: { 'network.tunnel.everywhere': true, 'network.route.kind': 'nym', 'network.nym.enabled': true, 'network.tunnel.nodes': true } }))
    }
  })
  cleanups.push(async () => { await Promise.all(sites.map(async (site) => { await site.close() })); await closeElectron(app) })

  // Control: with Orivon's servers chosen, a read goes out through the tunnel to the names the stand-in knows, and to nothing on this computer.
  if (hasBuild) {
    await readChain(app, chrome, sites)
    expect(await waitFor(() => tunnelled().length > 0 && counter.connections.length > 0, 90_000), `the nodes' reads did not go through the tunnel (log: ${tunnelled().join(' | ')})`).toBe(true)
    expect(tunnelled().every((line) => names.some((name) => line.endsWith(` ${name}:443`))), tunnelled().join(' | ')).toBe(true)
  }
  const before = { tunnel: tunnelled().length, counter: counter.connections.length }

  // The person's own servers, on this computer.
  const page = await openHeliosPage(app, 'gnosis')
  await page.locator('input[name="gnosis-choice"][value="custom"]').check()
  await page.locator('#gnosis-rpcs').fill(execution.address)
  await page.locator('#gnosis-beacon').fill(beacon.address)
  await page.locator('#gnosis-servers button[type="submit"]').click()
  expect(await waitFor(async () => ((await page.locator('#gnosis-saved').textContent()) ?? '').startsWith('Asking: '), 15_000)).toBe(true)
  const reading = await readChain(app, chrome, sites)
  if (hasBuild) {
    const asked = await waitFor(() => execution.paths.length > 0 && beacon.paths.length > 0, 60_000)
    expect(asked, `the read: ${reading}; the fixtures on this computer were asked ${JSON.stringify([execution.paths, beacon.paths])}`).toBe(true)
    expect(execution.paths.every((path) => path === `/v3/${KEY}`), execution.paths.join(',')).toBe(true)
    expect(beacon.paths.every((path) => path.startsWith(`/beacon/${KEY}/eth/v1/beacon/`)), beacon.paths.join(',')).toBe(true)
  }
  await delay(ABSENCE_SETTLE_MS)
  const after = tunnelled().slice(before.tunnel)
  expect(after, 'the tunnel opened a connection while the person\'s own servers were asked').toEqual([])
  expect(tunnelled().some((line) => /127\.0\.0\.1|localhost/.test(line)), 'a connection to this computer went through the tunnel').toBe(false)
  expect(counter.connections.length, 'Orivon\'s servers were asked in place of the person\'s').toBe(before.counter)

  // The key is in no status, page, log, process output or bug report preview.
  // The servers give no checkpoint, so the client fails and its card says so with the reason: there is a status to read.
  let status = ''
  if (hasBuild) expect(await waitFor(async () => { status = await statusWords(app); return /Failing/i.test(status) }, 30_000), `the package's card says: ${status}`).toBe(true)
  expect(status).not.toContain(KEY)
  expect(await shownWords(page)).not.toContain(KEY)
  expect(await logText(app)).not.toContain(KEY)
  expect(mainOutput(app)).not.toContain(KEY)
  const preview = await reportPreview(app, 'my own Gnosis Chain server is read through the tunnel')
  for (const secret of [KEY, execution.address, beacon.address]) expect(preview).not.toContain(secret)
}, QA_TEST_TIMEOUT_MS * 6)
