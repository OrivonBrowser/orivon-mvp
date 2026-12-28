// A private window held to Nym asks Orivon's servers only: the person's own, which may carry a key that ties the window's lookups to their account, are left out of it. On the Helios package's page
// (`orivon://integrations/GUI/orivon.helios`) such a window says so, refuses a save of either chain's servers in the page's words and keeps nothing; and a choice found in the page's storage all
// the same is not asked: the light client asks Orivon's servers, through the tunnel and never around it, and never the fixtures that stand for the person's. An ordinary window is told nothing of the kind. The window is the process the command
// "Open a private window with Nym" starts (`--orivon-private --orivon-private-tunnel=nym`) over a profile that allowed the package in private windows; the tunnel is the stand-in of `test/support/stand-in-tunnel.ts`.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/helios/e2e/e2e-helios-page-held-choice.test.ts
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { standInTunnel } from '../../../../test/support/stand-in-tunnel.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput, profileDirOf } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, delay, findChrome, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import type { AppServer } from '../../../../test/integrations/code-support.js'
import { readInstalledEntries } from '../../../main/integrations/registry-store.js'
import { GNOSIS_ENDPOINTS } from '../integration/endpoints.js'
import { HELIOS_ORIGIN } from '../integration/declaration.js'
import { HELD_WORDS } from '../integration/held.js'
import { GNOSIS_SETTINGS_KEY } from '../integration/servers.js'
import { openHeliosPage, savedChoice, shownWords } from './helios-page-support.js'
import { KEY, closeServer, hasBuild, hostsOf, logText, readChain, reportPreview, startBeaconFixture, startCounter, startExecutionFixture } from './helios-fixtures.test-helpers.js'

const cleanups: Array<() => Promise<void> | void> = []
const sites: AppServer[] = []
afterAll(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Fills the form of `chain` with the fixtures' addresses, as the person's own, and presses Save. */
async function trySave (page: Page, chain: 'ethereum' | 'gnosis', rpcs: string, beacon: string): Promise<void> {
  await page.locator(`input[name="${chain}-choice"][value="custom"]`).check()
  await page.locator(`#${chain}-rpcs`).fill(rpcs)
  await page.locator(`#${chain}-beacon`).fill(beacon)
  await page.locator(`#${chain}-servers button[type="submit"]`).click()
}

it('a private window held to Nym says its servers are Orivon\'s, refuses a save of either chain\'s and asks no server of the person\'s, while an ordinary window is told nothing', async () => {
  const counter = await startCounter()
  const direct = await startCounter()
  const execution = await startExecutionFixture()
  const beacon = await startBeaconFixture()
  cleanups.push(async () => { for (const server of [counter.server, direct.server, execution.server, beacon.server]) await closeServer(server) })
  // Each name of Orivon's Gnosis servers is carried to `counter` by the tunnel. Dialled around it, through the seam of the integrations' sockets, it reaches `direct` instead. The person's servers are
  // loopback addresses, which the seam leaves alone.
  const names = hostsOf([...GNOSIS_ENDPOINTS.executionRpcs, GNOSIS_ENDPOINTS.consensusRpc, ...GNOSIS_ENDPOINTS.checkpointBeaconApis])
  const servers = JSON.stringify(Object.fromEntries(names.map((name) => [`${name}:443`, direct.port])))
  // The tunnel the profile is given, and the held window is held to: a stand-in that reaches Orivon's Gnosis servers' stand-in and nothing else.
  const dir = mkdtempSync(join(tmpdir(), 'orivon-helios-held-e2e-'))
  cleanups.push(() => { rmSync(dir, { recursive: true, force: true }) })
  const configFile = join(dir, 'fake.json')
  const targets = Object.fromEntries(names.map((name) => [`${name}:443`, { host: '127.0.0.1', port: counter.port }]))
  writeFileSync(configFile, JSON.stringify({ failStart: false, log: join(dir, 'fake.log'), targets }))
  writeFileSync(join(dir, 'fake.log'), '')
  const env = { ORIVON_ETH_LIGHT_CLIENT: 'on', ORIVON_TEST_INTEGRATION_SERVERS: servers, ...(await standInTunnel(configFile, { cleanups })).env }

  // ---- 1. an ordinary window: the page says nothing of a held choice, and the profile allows the package in private windows afterwards ----
  const ordinary = await launchShell({ env })
  let profile = ''
  try {
    profile = profileDirOf(ordinary.app) ?? ''
    expect(await waitFor(() => readInstalledEntries(profile).some((entry) => entry.origin === HELIOS_ORIGIN), 60_000), 'the package\'s rows were not added').toBe(true)
    expect(await waitFor(() => readInstalledEntries(profile).some((entry) => entry.type === 'tunnel'), 60_000), 'the tunnel\'s row was not added').toBe(true)
    const page = await openHeliosPage(ordinary.app, 'gnosis')
    expect(await shownWords(page), 'an ordinary window was told its choice is held').not.toContain(HELD_WORDS)
  } finally {
    await closeElectron(ordinary.app, { keepProfile: true })
  }
  const file = join(profile, 'integrations', 'installed.json')
  const record = JSON.parse(readFileSync(file, 'utf8')) as { entries: Array<{ origin?: string, privateWindows?: boolean }> }
  for (const entry of record.entries) if (entry.origin === HELIOS_ORIGIN) entry.privateWindows = true
  writeFileSync(file, JSON.stringify(record))

  // ---- 2. the held window, over that profile ----
  const dialledBefore = direct.connections.length
  const held = await launchShell({ reuseProfile: profile, args: ['--orivon-private', '--orivon-private-tunnel=nym'], env })
  const app: ElectronApplication = held.app
  cleanups.push(async () => { await Promise.all(sites.map(async (site) => { await site.close() })); await closeElectron(app) })

  const page = await openHeliosPage(app, 'gnosis')
  expect(await waitFor(async () => (await shownWords(page)).includes(HELD_WORDS), 30_000), `the page does not say the choice is held:\n${await shownWords(page)}`).toBe(true)

  // Gnosis Chain's servers: the person's own are refused in the page's words and nothing is kept.
  await trySave(page, 'gnosis', execution.address, beacon.address)
  expect(await waitFor(async () => (await page.locator('#gnosis-problem').textContent()) === HELD_WORDS)).toBe(true)
  expect(await savedChoice(page, 'gnosis'), 'a held choice was saved').toBeNull()
  expect(await page.locator('#gnosis-saved').textContent()).toBe('')
  // Ethereum's the same.
  await trySave(page, 'ethereum', execution.address, beacon.address)
  expect(await waitFor(async () => (await page.locator('#ethereum-problem').textContent()) === HELD_WORDS)).toBe(true)
  expect(await savedChoice(page, 'ethereum'), 'a held choice was saved').toBeNull()

  // A choice found in the page's storage all the same (written by anything that reaches it) is not the one asked: Orivon's servers are, and the fixtures are not.
  await page.evaluate(([key, rpcs, beaconAddress]) => { window.localStorage.setItem(key as string, JSON.stringify({ choice: 'custom', rpcs, beacon: beaconAddress, pending: [] })) }, [GNOSIS_SETTINGS_KEY, execution.address, beacon.address])
  const reading = await readChain(app, findChrome(app), sites)
  if (hasBuild) expect(await waitFor(() => counter.connections.length > 0, 60_000), `Orivon's Gnosis servers were not asked through the tunnel (the read: ${reading})`).toBe(true)
  await delay(ABSENCE_SETTLE_MS)
  expect(direct.connections.length, 'a held window dialled a server around its tunnel').toBe(dialledBefore)
  expect([execution.paths, beacon.paths], 'a server of the person\'s was asked in a held window').toEqual([[], []])
  // The hidden page takes a held chain's choice away, so the person's address is kept nowhere in the window.
  expect(await waitFor(async () => await savedChoice(page, 'gnosis') === null), 'the choice of a held chain was kept').toBe(true)

  // The key the person typed is in no log, process output or bug report preview.
  expect(await logText(app)).not.toContain(KEY)
  expect(mainOutput(app)).not.toContain(KEY)
  const preview = await reportPreview(app, 'my own servers are refused in a private window')
  expect(preview).not.toContain(KEY)
}, QA_TEST_TIMEOUT_MS * 6)
