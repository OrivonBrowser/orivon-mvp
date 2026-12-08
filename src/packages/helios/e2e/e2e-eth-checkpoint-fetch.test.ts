// A release whose own checkpoint has aged out renews it at run time: opening a .eth name asks two beacon servers for
// the finalized block, uses the first block of its epoch if they agree on it and the first server serves its bootstrap,
// and the Helios package's page says where the checkpoint came from. When they disagree it is not used, the page says why,
// and the servers are not asked again for a while. The beacon servers are two loopback fixtures the test build lends the
// page (`orivonIntegration.testValue`), with the age the release's checkpoint is taken to be (30 days); the spec reads
// what the page says of its checkpoint through the host seam's call of the page's `orivonHeliosCheckpoint`.
import { afterAll, expect, it } from 'vitest'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { assertNoElectronSurvivors, launchElectron } from '../../../../test/support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, findChrome, HERMETIC_RESOLVER, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../../../../test/support/e2e-helpers.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { CheckpointReading } from '../integration/checkpoints.js'
import { READING_GLOBAL, TEST_VALUE_NAME } from '../integration/test-seam.js'
import { seamRaw } from '../../../../test/integrations/channel-support.js'
import type { ElectronApplication } from 'playwright'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const GENESIS_SECONDS = 1_606_824_023
const ROOT_A = `0x${'a'.repeat(64)}`
const ROOT_B = `0x${'b'.repeat(64)}`
const HEADER_PATH = '/eth/v1/beacon/headers/finalized'
const ROOT_HEAD = `0x${'e'.repeat(64)}`

interface Beacon { readonly server: Server, readonly origin: string, readonly seen: string[] }

/**
 * A beacon server whose finalized head is the last slot of an epoch about an hour before now, and whose block at that
 * epoch's first slot is `root`, served as a bootstrap too. It records the paths asked; anything else is a 404.
 */
async function startBeacon (root: string): Promise<Beacon> {
  const seen: string[] = []
  const head = Math.floor((Date.now() / 1000 - 3600 - GENESIS_SECONDS) / 12) | 31
  const first = head - 31
  const answers = new Map<string, unknown>([
    ['/eth/v1/beacon/headers/finalized', { execution_optimistic: false, finalized: true, data: { root: ROOT_HEAD, canonical: true, header: { message: { slot: String(head) } } } }],
    [`/eth/v1/beacon/blocks/${String(first)}/root`, { execution_optimistic: false, finalized: true, data: { root } }],
    [`/eth/v1/beacon/light_client/bootstrap/${root}`, { version: 'fulu', data: { header: { beacon: { slot: String(first) } } } }]
  ])
  const server = createServer((request, response) => {
    const url = request.url ?? ''
    seen.push(url)
    const answer = answers.get(url)
    if (answer === undefined) response.writeHead(404, { 'content-type': 'application/json' }).end('{"message":"not found"}')
    else response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer))
  })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return { server, origin: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`, seen }
}

const HELIOS_PRINCIPAL = integrationPrincipal('https://helios.orivon.eth', 'helios') as string

async function launch (beacons: readonly Beacon[]): Promise<ElectronApplication> {
  const lent = JSON.stringify({ beaconApis: beacons.map((b) => b.origin), shippedCheckpointAgeDays: 30 })
  return await launchElectron({
    appPath: '.',
    args: [HERMETIC_RESOLVER],
    env: { ORIVON_ETH_LIGHT_CLIENT: 'on', ORIVON_TEST_INTEGRATION_VALUES: JSON.stringify({ [TEST_VALUE_NAME]: lent }) }
  })
}

/** Opens a .eth name in the tab: its load is what makes the package's first call, so its page starts. */
async function openEthAddress (app: ElectronApplication, name: string): Promise<void> {
  await clickAddressBarRetrying(findChrome(app), name)
}

/** What the package's page says of the checkpoint it would start from, or undefined while the page is not up. */
async function readingOf (app: ElectronApplication): Promise<CheckpointReading | undefined> {
  try {
    return await seamRaw<CheckpointReading>(app, 'call', HELIOS_PRINCIPAL, READING_GLOBAL)
  } catch {
    return undefined
  }
}

it('fetches a checkpoint from two beacon servers that agree, uses it, and says where it came from', async () => {
  await runPhase('checkpoint-fetch-agree', async (check) => {
    const a = await startBeacon(ROOT_A)
    const b = await startBeacon(ROOT_A)
    let app: ElectronApplication | undefined
    try {
      app = await launch([a, b])
      await waitFor(async () => app !== undefined && await shellWindowCount(app) === 2)
      await waitForAddressBarStable(findChrome(app))
      check('no beacon server is asked before a .eth name is needed', a.seen.length === 0 && b.seen.length === 0)
      await openEthAddress(app, 'checkpoint-fetch.eth')
      const asked = await waitFor(() => a.seen.length === 3 && b.seen.length === 2, 20_000)
      check(`both servers are asked for the finalized header and for the block at the epoch's first slot, and only the first for its bootstrap (${a.seen.join(',')} ${b.seen.join(',')})`, asked && a.seen[0] === HEADER_PATH && b.seen[0] === HEADER_PATH && /^\/eth\/v1\/beacon\/blocks\/\d+\/root$/.test(a.seen[1] ?? '') && a.seen[1] === b.seen[1] && a.seen[2] === `/eth/v1/beacon/light_client/bootstrap/${ROOT_A}`)
      let reading: CheckpointReading | undefined
      const said = await waitFor(async () => { reading = await readingOf(app as ElectronApplication); return reading?.ok === true && reading.source === 'fetched' }, 20_000)
      check(`the page says the checkpoint was fetched, the hour old head's epoch, from the two servers that agreed (${JSON.stringify(reading)})`, said && reading?.ok === true && (reading.fetchedFrom?.length ?? 0) === 2 && reading.ageSeconds > 3_000 && reading.ageSeconds < 10_000)
      check('and lists the servers it asks for a fresh checkpoint', JSON.stringify(reading?.asked) === JSON.stringify([a.origin, b.origin]))
      expect([asked, said]).toEqual([true, true])
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      a.server.close()
      b.server.close()
    }
  })
}, 120_000)

it('uses nothing when the servers disagree, says why, and does not ask them again at once', async () => {
  await runPhase('checkpoint-fetch-disagree', async (check) => {
    const a = await startBeacon(ROOT_A)
    const b = await startBeacon(ROOT_B)
    let app: ElectronApplication | undefined
    try {
      app = await launch([a, b])
      await waitFor(async () => app !== undefined && await shellWindowCount(app) === 2)
      await waitForAddressBarStable(findChrome(app))
      await openEthAddress(app, 'checkpoint-fetch.eth')
      await waitFor(() => a.seen.length === 3 && b.seen.length === 2, 20_000)
      let reading: CheckpointReading | undefined
      const said = await waitFor(async () => { reading = await readingOf(app as ElectronApplication); return reading?.ok === false && reading.fetchProblem === 'disagree' }, 20_000)
      const days = reading?.ok === false ? Math.round((reading.ageSeconds ?? 0) / 86_400) : undefined
      check(`the page says no checkpoint is usable, that the newest is the release's, 30 days old, and that the servers did not give the same answer (${JSON.stringify(reading)})`, said && reading?.ok === false && reading.problem === 'too-old' && days === 30)
      await openEthAddress(app, 'another-name.eth')
      await delay(ABSENCE_SETTLE_MS)
      check(`a second name opened within the wait asks nobody again (${String(a.seen.length)}, ${String(b.seen.length)})`, a.seen.length === 3 && b.seen.length === 2)
      expect(said).toBe(true)
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      a.server.close()
      b.server.close()
    }
  })
}, 120_000)
