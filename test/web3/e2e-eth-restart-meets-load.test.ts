// A page that is loading when the verifier host goes away, or before there is a checkpoint to start the light client from,
// still opens with no click. The beacon servers are loopback fixtures that answer nothing for the first 40 s, as a Wi-Fi
// that says it is online and reaches nobody does, and then serve a checkpoint; the release's own is taken to be 30 days
// old. The host is killed with a load of its in flight: once, and again each time the tab asks, until the reloads end.
import { afterAll, expect, it } from 'vitest'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, closeElectron, launchElectron, profileDirOf, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { delay, findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'

const SITE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>restart meets load fixture</title><body>here</body>' }
const TITLE = 'restart meets load fixture'
const URL_ASKED = 'https://opens.eth/'
const GENESIS_SECONDS = 1_606_824_023
const ROOT = `0x${'a'.repeat(64)}`
/** The two beacon fixtures answer at two host names, so `localhost` must resolve. */
const RESOLVER = '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost'
/** How long the checkpoint servers answer nothing, counted from the launch. */
const SILENT_MS = 40_000
/** Past the silence, the wait after the failures met during it, and the page's own reload. */
const OPENS_WITHIN_MS = 150_000

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 2 + OPENS_WITHIN_MS + 60_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A beacon server that reads every request and answers none until `SILENT_MS` after it started. */
async function lateBeacon (): Promise<{ server: Server, port: number }> {
  const started = Date.now()
  const head = Math.floor((Date.now() / 1000 - 3600 - GENESIS_SECONDS) / 12) | 31
  const first = head - 31
  const answers = new Map<string, unknown>([
    ['/eth/v1/beacon/headers/finalized', { execution_optimistic: false, finalized: true, data: { root: `0x${'e'.repeat(64)}`, canonical: true, header: { message: { slot: String(head) } } } }],
    [`/eth/v1/beacon/headers/${String(first)}`, { execution_optimistic: false, finalized: true, data: { root: ROOT, canonical: true, header: { message: { slot: String(first) } } } }],
    [`/eth/v1/beacon/light_client/bootstrap/${ROOT}`, { version: 'fulu', data: { header: { beacon: { slot: String(first) } } } }]
  ])
  const server = createServer((request, response) => {
    if (Date.now() - started < SILENT_MS) return
    const answer = answers.get(request.url ?? '')
    if (answer === undefined) response.writeHead(404, { 'content-type': 'application/json' }).end('{"message":"not found"}')
    else response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer))
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return { server, port: (server.address() as AddressInfo).port }
}

async function title (app: ElectronApplication): Promise<string | undefined> {
  return await app.evaluate(({ webContents }, url) => {
    const wc = webContents.getAllWebContents().find((c) => c.getURL() === url)
    return wc === undefined || wc.isLoading() ? undefined : wc.getTitle()
  }, URL_ASKED)
}

async function shown (app: ElectronApplication, wanted: string, within: number): Promise<boolean> {
  return await waitFor(async () => await title(app).catch(() => undefined) === wanted, within)
}

async function ready (app: ElectronApplication): Promise<ReturnType<typeof findChrome>> {
  await waitFor(() => app.windows().length >= 2)
  const chrome = findChrome(app)
  await waitForAddressBarStable(chrome)
  return chrome
}

async function withLateCheckpoint (name: string, restored: boolean): Promise<void> {
  await runPhase(name, async (check) => {
    const gateway = await startFixtureGateway({ site: SITE })
    const beacons = [await lateBeacon(), await lateBeacon()] as const
    const env = {
      ORIVON_ETH_LIGHT_CLIENT: 'on',
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'opens.eth': `ipfs://${gateway.roots['site']!}` }),
      ORIVON_TEST_ETH_FIXTURES_NEED_CHECKPOINT: '1',
      ORIVON_TEST_IPFS_GATEWAYS: gateway.url,
      ORIVON_TEST_SHIPPED_CHECKPOINT_AGE_DAYS: '30',
      ORIVON_TEST_BEACON_APIS: `http://127.0.0.1:${String(beacons[0].port)},http://localhost:${String(beacons[1].port)}`
    }
    // The light client, once started, asks a server that answers nothing: nothing leaves this computer.
    const own = `http://127.0.0.1:${String(beacons[0].port)}`
    const seedProfile = async (profile: string): Promise<void> => {
      await writeFile(join(profile, 'settings.json'), JSON.stringify({ version: 1, values: { 'startup.mode': 'continue', 'web3.ethServers': 'custom', 'web3.ethRpcs': own, 'web3.ethBeacon': own } }))
    }
    let app: ElectronApplication | undefined
    try {
      if (restored) {
        const first = await launchElectron({ appPath: '.', args: [RESOLVER], env, seedProfile })
        let profile = ''
        try {
          const chrome = await ready(first)
          await clickAddressBarRetrying(chrome, URL_ASKED)
          await waitFor(async () => await title(first).catch(() => undefined) !== undefined, 60_000)
          profile = profileDirOf(first) ?? ''
        } finally {
          await closeElectron(first, { keepProfile: true })
        }
        // The beacons fall silent again for the start that restores the tab.
        for (const beacon of beacons) beacon.server.close()
        const again = [await lateBeacon(), await lateBeacon()] as const
        app = await launchElectron({ appPath: '.', args: [RESOLVER], env: { ...env, ORIVON_TEST_BEACON_APIS: `http://127.0.0.1:${String(again[0].port)},http://localhost:${String(again[1].port)}` }, reuseProfile: profile })
        try {
          check('the restored tab opens its page with no click', await shown(app, TITLE, OPENS_WITHIN_MS), String(await title(app)))
        } finally {
          for (const beacon of again) { beacon.server.closeAllConnections(); beacon.server.close() }
        }
      } else {
        app = await launchElectron({ appPath: '.', args: [RESOLVER], env, seedProfile })
        const chrome = await ready(app)
        await clickAddressBarRetrying(chrome, URL_ASKED)
        check('the page first says it cannot be checked', await shown(app, 'Cannot check this site right now', 60_000), String(await title(app)))
        check('and then opens with no click', await shown(app, TITLE, OPENS_WITHIN_MS), String(await title(app)))
      }
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      for (const beacon of beacons) { beacon.server.closeAllConnections(); beacon.server.close() }
      await gateway.close()
    }
  })
}

it('[app:eth-page-opens-by-itself] a .eth name opened before the checkpoint servers can be reached shows its page once they can', async () => {
  await withLateCheckpoint('eth-late-checkpoint', false)
}, TEST_TIMEOUT_MS)

it('[app:eth-page-opens-by-itself] a .eth tab restored before the checkpoint servers can be reached shows its page once they can', async () => {
  await withLateCheckpoint('eth-late-checkpoint-restored', true)
}, TEST_TIMEOUT_MS)

/** Ends the verifier host's process, as a crash does; false when none runs. */
async function killHost (app: ElectronApplication): Promise<boolean> {
  return await app.evaluate(({ app: main }) => {
    const host = main.getAppMetrics().find((metric) => metric.name === 'Orivon verifier' || metric.serviceName === 'Orivon verifier')
    if (host === undefined) return false
    process.kill(host.pid, 'SIGKILL')
    return true
  })
}

async function killedInMidLoad (name: string, kills: number): Promise<void> {
  await runPhase(name, async (check) => {
    const gateway = await startFixtureGateway({ site: SITE })
    let app: ElectronApplication | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'opens.eth': `ipfs://${gateway.roots['site']!}` }), ORIVON_TEST_IPFS_GATEWAYS: gateway.url }
      })
      const running = app
      const chrome = await ready(running)
      const file = gateway.blockOf('site', 'index.html')
      const asked = (): number => gateway.requests.filter((request) => request.includes(file)).length
      const release = gateway.hold('site', 'index.html')
      await clickAddressBarRetrying(chrome, URL_ASKED)
      for (let kill = 1; kill <= kills; kill++) {
        check(`load ${String(kill)} is waiting on the host`, await waitFor(() => asked() >= kill, 30_000), gateway.requests.join(' '))
        check(`the host is killed (${String(kill)})`, await killHost(running))
      }
      if (kills <= 3) {
        check('the tab loads again by itself', await waitFor(() => asked() > kills, 30_000), gateway.requests.join(' '))
        release()
        check('and shows the page', await shown(running, TITLE, 30_000), String(await title(running)))
      } else {
        await delay(20_000)
        check('after three reloads in a row the failure is left standing', asked() === kills, `${String(asked())} loads`)
        release()
        await clickAddressBarRetrying(chrome, URL_ASKED)
        check('and asking again opens the page', await shown(running, TITLE, 30_000), String(await title(running)))
      }
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      await gateway.close()
    }
  })
}

it('[app:eth-page-opens-by-itself] a load cut by the verifier host going away loads again by itself', async () => {
  await killedInMidLoad('eth-host-killed-once', 1)
}, TEST_TIMEOUT_MS)

it('[app:eth-page-opens-by-itself] a host that keeps going away is reloaded three times in a row and no more', async () => {
  await killedInMidLoad('eth-host-killed-again', 4)
}, TEST_TIMEOUT_MS)
