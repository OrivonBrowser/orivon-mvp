// A computer whose date is days off still renews the light client's checkpoint, and only on the word of three operators:
// the two beacon servers asked for the checkpoint and the Ethereum server the person named. With the beacon servers alone,
// nothing is used and Settings says how far off the clock is. The servers are loopback fixtures, at three different host
// names, whose `Date` headers are two days ahead of this computer's: what a computer two days behind sees. The release's
// checkpoint is taken to be 30 days old.
import { afterAll, expect, it } from 'vitest'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, closeElectronApp, runPhase, waitForAddressBarStable } from '../support/e2e-helpers.js'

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

async function openCheckpointRow (app: ElectronApplication, expected: RegExp): Promise<string> {
  await findChrome(app).evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/web3') })
  let settings: Page | undefined
  await waitFor(() => { settings = app.windows().find((w) => w.url().startsWith('orivon://settings')); return settings !== undefined })
  if (settings === undefined) throw new Error('Settings did not open')
  let row = ''
  await waitFor(async () => { row = (await settings?.locator('#row-web3-checkpoint .value').textContent().catch(() => '')) ?? ''; return expected.test(row) }, 30_000)
  return row
}

async function run (name: string, third: boolean, expected: RegExp, check: (row: string) => boolean): Promise<void> {
  await runPhase(name, async (phase) => {
    const servers = [await startServer('127.0.0.1'), await startServer('127.0.0.1'), await startServer('::1')] as const
    const [a, b, own] = servers
    let app: ElectronApplication | undefined
    try {
      const values = third ? { 'web3.ethServers': 'custom', 'web3.ethRpcs': `http://[::1]:${String(own.port)}` } : {}
      app = await launchElectron({
        appPath: '.',
        args: [RESOLVER],
        env: { ORIVON_ETH_LIGHT_CLIENT: 'on', ORIVON_TEST_SHIPPED_CHECKPOINT_AGE_DAYS: '30', ORIVON_TEST_BEACON_APIS: `http://127.0.0.1:${String(a.port)},http://localhost:${String(b.port)}` },
        seedProfile: async (dir: string) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values })) }
      })
      await waitFor(() => app?.windows().length === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)
      await chrome.click('#address')
      await chrome.fill('#address', 'clock-days.eth')
      const row = await openCheckpointRow(app, expected)
      phase(`Settings says what became of the checkpoint (${row}; beacons ${a.seen.join(' ')} | ${b.seen.join(' ')}; own ${own.seen.join(' ')})`, check(row))
      expect(check(row)).toBe(true)
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      for (const fixture of servers) fixture.server.close()
    }
  })
}

it('uses the checkpoint with the clock two days behind, when a third operator agrees', async () => {
  await run('eth-clock-days-three', true, /fetched while a \.eth or \.og name was opened/, (row) => !/No usable checkpoint/.test(row) && /This computer's clock is about (2 days|47 hours) behind/.test(row))
}, 120_000)

it('uses nothing on the beacon servers\' word alone, and says how far off the clock is', async () => {
  await run('eth-clock-days-two', false, /this computer's clock is about/i, (row) => /No usable checkpoint/.test(row) && /(2 days|48 hours) behind the beacon servers', more than Orivon makes up for/.test(row))
}, 120_000)
