// A page that is loading when the verifier host goes away still opens with no click. The host is killed with a load of
// its in flight: once, and again each time the tab asks, until the reloads end.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { delay, findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'

const SITE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>restart meets load fixture</title><body>here</body>' }
const TITLE = 'restart meets load fixture'
const URL_ASKED = 'https://opens.eth/'
/** The longest one phase waits on the host, kills and reloads included. */
const OPENS_WITHIN_MS = 150_000

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 2 + OPENS_WITHIN_MS + 60_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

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
    const gateway = await startNamedGateway({ site: SITE })
    let app: ElectronApplication | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'opens.eth': `ipfs://${gateway.roots['site']!}` }), ...ipfsGatewayEnv(gateway) }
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
