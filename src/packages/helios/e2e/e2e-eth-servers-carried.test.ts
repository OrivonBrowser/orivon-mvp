// A profile that holds the Ethereum servers an earlier version let the person name (`web3.ethServers`, `web3.ethRpcs`, `web3.ethBeacon`) keeps them after Ethereum's light client became a
// package: the first start offers the settings to the package's hidden page through the browser's one-time offer door, the page keeps them, and the light client it starts asks the
// person's servers and never Orivon's. Only after the page has said it holds them does the browser forget its own copy. The fixtures are plain http at a loopback literal, which the
// package's declaration reaches; HERMETIC_RESOLVER makes every name Orivon's servers would be reached by unresolvable, so nothing leaves the machine. The unit tests of
// `src/packages/helios/main/tests/carry.test.ts` and `src/packages/helios/integration/tests/carry.test.ts` hold the rest of the carry: a server on a home network named and not carried,
// a second start that carries nothing, a private session that carries nothing.
import { afterAll, expect, it } from 'vitest'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { assertNoElectronSurvivors, launchElectron, mainOutput, profileDirOf } from '../../../../test/support/launch-electron.mjs'
import { delay, findChrome, HERMETIC_RESOLVER, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../../../../test/support/e2e-helpers.js'
import type { ElectronApplication } from 'playwright'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const KEY = 'FAKE-KEY-0123456789abcdef'
/** The browser's three settings an earlier version kept for the servers. */
const EARLIER = ['web3.ethServers', 'web3.ethRpcs', 'web3.ethBeacon'] as const

interface Fixture { readonly server: Server, readonly address: string, readonly paths: string[] }

/** A loopback server that answers every request with 401, so no client ever completes a start on it, and records the path of each request. */
async function startFixture (route: string): Promise<Fixture> {
  const paths: string[] = []
  const server = createServer((request, response) => {
    paths.push(request.url ?? '')
    request.resume()
    response.writeHead(401, { 'content-type': 'application/json' }).end('{"error":"unauthorized"}')
  })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const { port } = server.address() as AddressInfo
  return { server, address: `http://127.0.0.1:${String(port)}${route}${KEY}`, paths }
}

/** The settings the profile holds on disk now, which the browser writes a moment after a change. */
async function storedSettings (app: ElectronApplication): Promise<Record<string, unknown>> {
  const profile = profileDirOf(app)
  if (profile === undefined) return {}
  const text = await readFile(join(profile, 'settings.json'), 'utf8').catch(() => '{}')
  return (JSON.parse(text) as { values?: Record<string, unknown> }).values ?? {}
}

async function logText (app: ElectronApplication): Promise<string> {
  const profile = profileDirOf(app)
  return profile === undefined ? '' : await readFile(join(profile, 'diagnostics', 'logs', 'current.log'), 'utf8').catch(() => '')
}

it('carries the servers of an earlier version into the package once, asks them and not Orivon\'s, and forgets the browser\'s copy only after the page holds them', async () => {
  await runPhase('eth-servers-carried', async (check) => {
    const execution = await startFixture('/v3/')
    const beacon = await startFixture('/beacon/')
    let app: ElectronApplication | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: { ORIVON_ETH_LIGHT_CLIENT: 'on' },
        seedProfile: async (dir: string) => {
          await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.ethServers': 'custom', 'web3.ethRpcs': execution.address, 'web3.ethBeacon': beacon.address } }))
        }
      })
      await waitFor(async () => app !== undefined && await shellWindowCount(app) === 2)
      await waitForAddressBarStable(findChrome(app))
      check('the fixtures are asked nothing before a name needs Ethereum', execution.paths.length === 0 && beacon.paths.length === 0)

      // Opening a .eth name makes the first call of the package's codes: its hidden page starts, imports the offered settings, and starts a client on them. Typing it alone only wakes the verifier host,
      // which runs no Ethereum client of its own, so the name is opened with Enter.
      await clickAddressBarRetrying(findChrome(app), 'carried-servers.eth')
      const asked = await waitFor(() => execution.paths.length + beacon.paths.length > 0, 60_000)
      check(`the person's servers are asked (${String(execution.paths.length)} and ${String(beacon.paths.length)} requests)`, asked)
      check('every request is on the path that holds the key', execution.paths.every((path) => path === `/v3/${KEY}`) && beacon.paths.every((path) => path.startsWith(`/beacon/${KEY}/`)))

      // The page confirmed, so the browser forgot its copy: the three settings are at their defaults.
      let stored: Record<string, unknown> = {}
      const forgotten = await waitFor(async () => {
        stored = await storedSettings(app as ElectronApplication)
        return EARLIER.every((key) => stored[key] === undefined || stored[key] === '' || stored[key] === 'orivon')
      }, 30_000)
      check(`the browser holds no copy of the servers once the page does (${JSON.stringify(EARLIER.map((key) => stored[key]))})`, forgotten)

      // Nothing prints the key, and the carry leaves a line the report can read: counts, never an address.
      await delay(1000)
      const log = await logText(app)
      check('current.log holds no key and no address of the servers', !log.includes(KEY) && !log.includes(execution.address) && !log.includes(beacon.address))
      check('the main process output holds no key', !mainOutput(app).includes(KEY))
      check('the log says the earlier settings were carried', /\[orivon\]\[helios\] the earlier server settings were carried into the package's page/.test(log))
      expect([asked, forgotten]).toEqual([true, true])
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      await new Promise<void>((resolve) => { execution.server.close(() => { resolve() }) })
      await new Promise<void>((resolve) => { beacon.server.close(() => { resolve() }) })
    }
  })
}, 240_000)
