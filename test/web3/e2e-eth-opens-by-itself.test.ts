// A .eth page that cannot be opened yet opens by itself once it can, with no click: the fixture name answers `not-synced`
// for a few seconds, as a light client still syncing does, and then serves the fixture site. The page reloads by a meta
// refresh under its own `default-src 'none'`, which only a real browser can show is honoured and adds no history entry.
// And while a light client's first sync takes long (a beacon server of the person's that never answers, on loopback), the
// loading screen stays over the tab and says Orivon is connecting, well past the few seconds a sync usually takes.
import { afterAll, expect, it } from 'vitest'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { delay, findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'

const SITE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>opens by itself fixture</title><body>here</body>' }
const URL_ASKED = 'https://opens.eth/'
/** Long enough that the first load and at least one reload find it not synced. */
const NOT_SYNCED_MS = 8_000
/** Past the 8 s a first sync used to be given. */
const PAST_THE_OLD_WAIT_MS = 14_000

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS + DEFAULT_ACTION_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS + 90_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Tab { readonly title: string, readonly entries: number, readonly text: string }

async function tab (app: ElectronApplication): Promise<Tab | undefined> {
  return await app.evaluate(async ({ webContents }, url) => {
    const wc = webContents.getAllWebContents().find((c) => c.getURL() === url)
    if (wc === undefined || wc.isLoading()) return undefined
    const text = await wc.executeJavaScript('document.documentElement.outerHTML') as string
    return { title: wc.getTitle(), entries: wc.navigationHistory.length(), text }
  }, URL_ASKED)
}

async function shown (app: ElectronApplication, title: string, within = 30_000): Promise<Tab | undefined> {
  let found: Tab | undefined
  await waitFor(async () => {
    const now = await tab(app).catch(() => undefined)
    if (now?.title === title) found = now
    return found !== undefined
  }, within)
  return found
}

it('[app:eth-page-opens-by-itself] a .eth page that cannot open yet says so, and opens by itself once it can', async () => {
  await runPhase('eth-opens-by-itself', async (check) => {
    const gateway = await startFixtureGateway({ site: SITE })
    let app: ElectronApplication | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'opens.eth': `ipfs://${gateway.roots['site']!}` }), ORIVON_TEST_IPFS_GATEWAYS: gateway.url, ORIVON_TEST_ETH_NOT_SYNCED_MS: String(NOT_SYNCED_MS) }
      })
      const running = app
      await waitFor(() => running.windows().length === 2)
      const chrome = findChrome(running)
      await waitForAddressBarStable(chrome)
      await clickAddressBarRetrying(chrome, URL_ASKED)

      const waiting = await shown(running, 'Cannot verify this name yet')
      check('the page first says it cannot verify yet', waiting !== undefined, JSON.stringify(waiting))
      check('and says that it opens by itself', waiting?.text.includes('This page opens by itself as soon as it can.') === true, waiting?.text)

      const opened = await shown(running, 'opens by itself fixture')
      check('the site is then served with no click', opened !== undefined, JSON.stringify(await tab(running)))
      check('and the reloads added no history entry', opened !== undefined && opened.entries === waiting?.entries, `${String(waiting?.entries)} -> ${String(opened?.entries)}`)
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await gateway.close()
    }
  })
}, TEST_TIMEOUT_MS)

/** A loopback server that answers `eth_chainId` with mainnet and nothing else, ever. */
async function silentServer (): Promise<{ server: Server, url: string }> {
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    request.on('end', () => {
      if (!Buffer.concat(chunks).toString('utf8').includes('eth_chainId')) return
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: '0x1' }))
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return { server, url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}` }
}

async function loadingWords (app: ElectronApplication): Promise<string> {
  // Only the shell's overlays: a tab that is still loading answers no evaluation until its page arrives.
  for (const page of app.windows().filter((w) => w.url().includes('/renderer/overlay/'))) {
    const text = await page.evaluate(() => document.querySelector('.loading-screen')?.textContent ?? '').catch(() => '')
    if (text !== '') return text
  }
  return ''
}

it('a .eth load waits for a slow first sync, the loading screen saying Orivon is connecting to Ethereum', async () => {
  await runPhase('eth-slow-sync', async (check) => {
    const silent = await silentServer()
    let app: ElectronApplication | undefined
    try {
      app = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER],
        env: { ORIVON_ETH_LIGHT_CLIENT: 'on' },
        seedProfile: async (profile: string) => {
          await writeFile(join(profile, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.ethServers': 'custom', 'web3.ethRpcs': silent.url, 'web3.ethBeacon': silent.url } }))
          await mkdir(join(profile, 'verifier'), { recursive: true })
          await writeFile(join(profile, 'verifier', 'checkpoint.json'), JSON.stringify({ root: `0x${'1'.repeat(64)}`, timestamp: Math.floor(Date.now() / 1000) - 3600 }))
        }
      })
      const running = app
      await waitFor(() => running.windows().length === 2)
      const chrome = findChrome(running)
      await waitForAddressBarStable(chrome)
      const asked = Date.now()
      await clickAddressBarRetrying(chrome, URL_ASKED)

      const connecting = await waitFor(async () => (await loadingWords(running)).includes('Orivon is connecting to Ethereum'), 15_000)
      check('the loading screen says Orivon is connecting to Ethereum', connecting, await loadingWords(running))
      await delay(Math.max(0, asked + PAST_THE_OLD_WAIT_MS - Date.now()))
      check('and is still over the tab, with no error page, well into the sync', (await loadingWords(running)).includes('connecting to Ethereum') && await tab(running) === undefined, await loadingWords(running))

      const gaveUp = await shown(running, 'Cannot verify this name yet', 45_000)
      check('a sync that never ends becomes the page that opens by itself', gaveUp?.text.includes('http-equiv="refresh"') === true, gaveUp?.text)
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      silent.server.closeAllConnections()
      silent.server.close()
    }
  })
}, TEST_TIMEOUT_MS)
