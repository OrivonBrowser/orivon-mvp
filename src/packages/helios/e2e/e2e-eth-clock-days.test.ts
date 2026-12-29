// A computer whose date is days off still renews the light client's checkpoint, and only on the word of three operators:
// the two beacon servers asked for the checkpoint and the Ethereum server the person named. With the beacon servers alone,
// nothing is used. The servers are loopback fixtures, at three different host names, whose `Date` headers are two days
// ahead of this computer's: what a computer two days behind sees. The test build lends the Helios package's page the beacon
// servers and the age it takes the release's checkpoint to be (30 days); the person's own server is named on the package's
// page, and the spec reads what that page says of its checkpoint through the host seam, and what a bug report says of the clock.
import { afterAll, expect, it } from 'vitest'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../../../../test/support/launch-electron.mjs'
import { findChrome, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, shellWindowCount, waitForAddressBarStable } from '../../../../test/support/e2e-helpers.js'
import { seamRaw } from '../../../../test/integrations/channel-support.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { CheckpointReading } from '../integration/checkpoints.js'
import { READING_GLOBAL, TEST_VALUE_NAME } from '../integration/test-seam.js'
import { openHeliosPage, reportStatingTheClock } from './helios-page-support.js'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const GENESIS_SECONDS = 1_606_824_023
const ROOT = `0x${'a'.repeat(64)}`
const TWO_DAYS_MS = 2 * 86_400_000
const RESOLVER = '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'

interface Fixture { readonly server: Server, readonly port: number, readonly seen: string[] }

/** A server on `address` whose clock is two days ahead, serving a beacon server's answers for a head an hour old by that clock. */
async function startServer (address: string): Promise<Fixture> {
  const seen: string[] = []
  const head = Math.floor(((Date.now() + TWO_DAYS_MS) / 1000 - 3600 - GENESIS_SECONDS) / 12) | 31
  const first = head - 31
  const answers = new Map<string, unknown>([
    ['/eth/v1/beacon/headers/finalized', { execution_optimistic: false, finalized: true, data: { root: `0x${'e'.repeat(64)}`, canonical: true, header: { message: { slot: String(head) } } } }],
    [`/eth/v1/beacon/headers/${String(first)}`, { execution_optimistic: false, finalized: true, data: { root: ROOT, canonical: true, header: { message: { slot: String(first) } } } }],
    [`/eth/v1/beacon/light_client/bootstrap/${ROOT}`, { version: 'fulu', data: { header: { beacon: { slot: String(first) } } } }]
  ])
  const server = createServer((request, response) => {
    seen.push(`${request.method ?? ''} ${request.url ?? ''}`)
    response.setHeader('date', new Date(Date.now() + TWO_DAYS_MS).toUTCString())
    const answer = answers.get(request.url ?? '')
    if (answer === undefined) response.writeHead(404, { 'content-type': 'application/json' }).end('{"message":"not found"}')
    else response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer))
  })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, address, resolve) })
  return { server, port: (server.address() as AddressInfo).port, seen }
}

const HELIOS_PRINCIPAL = integrationPrincipal('https://helios.orivon.eth', 'helios') as string

/** What the package's page says of the checkpoint it would start from, or undefined while the page is not up. */
async function readingOf (app: ElectronApplication): Promise<CheckpointReading | undefined> {
  try {
    return await seamRaw<CheckpointReading>(app, 'call', HELIOS_PRINCIPAL, READING_GLOBAL)
  } catch {
    return undefined
  }
}

async function run (name: string, third: boolean): Promise<void> {
  await runPhase(name, async (phase) => {
    const servers = [await startServer('127.0.0.1'), await startServer('127.0.0.1'), await startServer('::1')] as const
    const [a, b, own] = servers
    let app: ElectronApplication | undefined
    try {
      const lent = JSON.stringify({ beaconApis: [`http://127.0.0.1:${String(a.port)}`, `http://localhost:${String(b.port)}`], shippedCheckpointAgeDays: 30 })
      app = await launchElectron({ appPath: '.', args: [RESOLVER], env: { ORIVON_ETH_LIGHT_CLIENT: 'on', ORIVON_TEST_INTEGRATION_VALUES: JSON.stringify({ [TEST_VALUE_NAME]: lent }) } })
      await waitFor(async () => app !== undefined && await shellWindowCount(app) === 2)
      await waitForAddressBarStable(findChrome(app))
      if (third) {
        const page = await openHeliosPage(app, 'ethereum')
        await page.locator('input[name="ethereum-choice"][value="custom"]').check()
        await page.waitForSelector('#ethereum-own', { state: 'visible' })
        await page.locator('#ethereum-rpcs').fill(`http://[::1]:${String(own.port)}`)
        await page.locator('#ethereum-servers button[type="submit"]').click()
        await waitFor(async () => ((await page.locator('#ethereum-saved').textContent()) ?? '') !== '', 15_000)
      }
      await clickAddressBarRetrying(findChrome(app), 'clock-days.eth')
      let reading: CheckpointReading | undefined
      const said = await waitFor(async () => { reading = await readingOf(app as ElectronApplication); return third ? reading?.ok === true && reading.source === 'fetched' : reading?.ok === false && reading.fetchProblem !== undefined }, 30_000)
      phase(`the page says what became of the checkpoint (${JSON.stringify(reading)}; beacons ${a.seen.join(' ')} | ${b.seen.join(' ')}; own ${own.seen.join(' ')})`, said)
      expect(said).toBe(true)
      if (third) {
        const report = await reportStatingTheClock(app)
        const clock = /Clock: 17[23]\d{3} s behind the servers/.test(report)
        phase(`a report says the clock is two days behind (${report.slice(-600)})`, clock)
        expect(clock).toBe(true)
      }
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      for (const fixture of servers) fixture.server.close()
    }
  })
}

it('uses the checkpoint with the clock two days behind, when a third operator agrees', async () => {
  await run('eth-clock-days-three', true)
}, 120_000)

it('uses nothing on the beacon servers\' word alone', async () => {
  await run('eth-clock-days-two', false)
}, 120_000)
