// The names a tab set to a tunnel has to do with are proved, and read, through that tunnel or not at all: a `.eth` website it
// opens for the first time (Orivon reads its manifest and tree beside the page, and keeps its files after the tab has gone
// elsewhere), a name a page in it opens a WebSocket to, and one it asks the Web3 Score of. The gateway's names and the DNS server's lead a direct request to a decoy that
// serves the same sites, and the SOCKS5 fixture sends a tunnelled one to the real one, so each block is counted where it was asked.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-tab-tunnel-names.test.ts
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { ipfsGatewayEnv, startNamedGateway, tunnelGatewayNames } from '../support/ipfs-gateway-names.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { delay, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { pageAt, pinPath, withDeclaredTree } from '../web3/first-visit-support.js'
import type { PageFacts } from '../web3/first-visit-support.js'
import { bucketOf } from '../../src/main/browsing/score-provider-client.js'
import { SCORE_STANDARD } from '../../src/trust/score-provider.js'
import { appManifest, grantApp } from './app-behaviour-support.js'
import { giveProxy, newTab, openSite, website } from './tab-tunnel-support.js'
import type { Website } from './tab-tunnel-support.js'

/** The DNS server's name; the gateway's are the ones the reader declares. */
const GATEWAY = 'gw.socks.test'
const SITE = 'site.socks.test'
/** The files of an app are kept this long after the person let it in: time for the tab to go elsewhere first. */
const KEEP_DELAY_MS = 8_000

type Gateway = Awaited<ReturnType<typeof startFixtureGateway>>
const page = (title: string): Record<string, string> => ({ 'index.html': `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>` })
const APP_FILES: Record<string, string> = {
  'index.html': '<!doctype html><meta charset="utf-8"><title>visited app</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>visited app<script src="app.js"></script></body>',
  'app.js': 'document.body.dataset.app = "ran"',
  'later.js': '// not asked for by the page: only the keeping of the app reads it',
  '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id: 'visited.app', name: 'Visited app', version: '1.0.0', entry: 'index.html', assets: ['app.js', 'later.js'], capabilities: { fs: { quotaBytes: 1_048_576 } } })
}

let socks: Socks5Fixture
let decoy: Gateway
let real: Gateway
let site: Website
const blocksAsked = (gateway: Gateway): number => gateway.requests.filter((request) => request.endsWith('?format=raw')).length
/** The questions put to DNS-over-HTTPS for a DNSLink name, which is how such a name is proved. */
const lookupsAsked = (gateway: Gateway): number => gateway.requests.filter((request) => request.startsWith('/dns-query')).length

beforeAll(async () => {
  const sites = { visited: await withDeclaredTree(APP_FILES), asked: page('asked about') }
  const options = { dnslinks: { 'linked.example': 'visited' } }
  ;[decoy, real] = [await startNamedGateway(sites, options), await startNamedGateway(sites, options)]
  site = await website((request, response) => {
    // The Web3 Score provider the person chose, which judges the website asked about. Orivon then reads that website's manifest.
    if (request.url?.startsWith('/score/') === true) {
      const id = `cid:${real.roots['asked'] ?? ''}`
      const files: Record<string, unknown> = {
        '/score/provider.json': { standard: SCORE_STANDARD, name: 'Test provider', bucketHexChars: 2 },
        [`/score/website/${bucketOf(id, 2)}.json`]: { standard: SCORE_STANDARD, subject: 'website', bucket: bucketOf(id, 2), entries: [{ id, name: 'Asked about', evaluated: '2026-10-05', trustlessity: { level: 3 } }] }
      }
      const file = files[request.url]
      response.writeHead(file === undefined ? 404 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(file ?? {}))
      return
    }
    const script = request.url === '/app.js'
    response.writeHead(200, { 'content-type': script ? 'text/javascript' : 'text/html', 'cache-control': 'no-store' })
    response.end(script ? 'window.score = async (address) => { try { return await window.orivon.trust.websiteScore(address) } catch (error) { return String(error && error.code || error) } }' : '<!doctype html><title>asking</title><body><script src="/app.js"></script></body>')
  })
  const decoyPort = Number(new URL(decoy.url).port)
  socks = await startSocks5Fixture({
    preferAuth: true,
    names: { ...tunnelGatewayNames(real), [`${GATEWAY}:${String(decoyPort)}`]: { host: '127.0.0.1', port: Number(new URL(real.url).port) }, [`${SITE}:${String(site.port)}`]: { host: '127.0.0.1', port: site.port } }
  })
}, 60_000)

afterAll(async () => {
  for (const one of [socks, decoy, real, site]) await one.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const url = (): string => `http://${SITE}:${String(site.port)}/`

async function start (): Promise<{ app: ElectronApplication, chrome: Page }> {
  const launched = await launchShell({
    env: {
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'visited.eth': `ipfs://${real.roots['visited']}`, 'asked.eth': `ipfs://${real.roots['asked']}` }),
      ...ipfsGatewayEnv(decoy),
      ORIVON_TEST_DOH: `http://${GATEWAY}:${new URL(decoy.url).port}/dns-query`,
      ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: String(KEEP_DELAY_MS)
    },
    args: [`--host-resolver-rules=MAP ${GATEWAY} 127.0.0.1, MAP ${SITE} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`],
    seedProfile: async (dir) => {
      writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'network.route.proxy': `127.0.0.1:${String(socks.port)}`, 'web3.scoreProvider': `http://127.0.0.1:${String(site.port)}/score` } }))
    }
  })
  await stubNativeDialogs(launched.app)
  const listening = await waitFor(async () => await launched.app.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 30_000)
  expect(listening, 'the verifier host listens').toBe(true)
  return launched
}

it('[app:tab-tunnel-proves-names-through-the-tunnel] a .eth website first opened in a tab set to a tunnel is proved, read and kept through that tunnel, also after the tab has gone elsewhere', async () => {
  const { app, chrome } = await start()
  try {
    const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
    await giveProxy(app, chrome)
    await clickAddressBarRetrying(chrome, 'visited.eth')
    await waitQuestion(app, 90_000)
    expect(blocksAsked(real), 'the website was read through the tunnel').toBeGreaterThan(0)
    expect(blocksAsked(decoy), 'its name was not proved again, nor its manifest and tree read, directly').toBe(0)

    await answerQuestion(app, 'Grant all')
    let facts = null as PageFacts | null
    expect(await waitFor(async () => { facts = await pageAt(app, 'https://visited.eth/'); return facts?.ran === 'ran' && facts.hasProcess }, 60_000), JSON.stringify(facts)).toBe(true)
    await clickAddressBarRetrying(chrome, url())
    expect((await waitForTab(chrome, { address: url(), title: 'asking' })).ok, 'the tab went elsewhere').toBe(true)
    expect(existsSync(pinPath(userData, 'https://visited.eth')), 'before its files were kept').toBe(false)

    expect(await waitFor(() => existsSync(pinPath(userData, 'https://visited.eth')), 60_000), 'they are kept all the same').toBe(true)
    expect(blocksAsked(decoy), 'and were read through the tunnel').toBe(0)
  } finally {
    await closeElectron(app)
  }
}, 2 * QA_TEST_TIMEOUT_MS)

it('[app:tab-tunnel-proves-names-through-the-tunnel] an ipns:// name first opened in a tab set to a tunnel is asked of DNS-over-HTTPS, and read, through that tunnel only', async () => {
  const { app, chrome } = await start()
  try {
    await giveProxy(app, chrome)
    const before = { decoy: lookupsAsked(decoy), real: lookupsAsked(real), blocks: blocksAsked(decoy) }
    await clickAddressBarRetrying(chrome, 'ipns://linked.example')
    expect((await waitForTab(chrome, { title: 'visited app' }, 90_000)).ok, 'the website shows').toBe(true)
    // Time for what Orivon asks about the website once its page is there.
    await delay(3000)
    expect(lookupsAsked(real) - before.real, 'the name was asked through the tunnel').toBeGreaterThan(0)
    expect({ lookups: lookupsAsked(decoy) - before.decoy, blocks: blocksAsked(decoy) - before.blocks }, 'and never directly').toEqual({ lookups: 0, blocks: 0 })
  } finally {
    await closeElectron(app)
  }
}, 2 * QA_TEST_TIMEOUT_MS)

it('[app:tab-tunnel-proves-names-through-the-tunnel] a page in a tab set to a tunnel that opens a WebSocket to a name Orivon proves has that name neither proved nor read directly', async () => {
  const { app, chrome } = await start()
  try {
    await giveProxy(app, chrome)
    const view = await openSite(app, chrome, url(), 'asking', 'score')
    // Loaded by the page itself, so the socket goes to where the names are served: the name is proved and read through the tunnel.
    const load = async (address: string): Promise<string> => await view.evaluate(async (asked) => await fetch(asked, { mode: 'no-cors' }).then((answer) => answer.type, (error: unknown) => String(error)), address)
    expect(await load('https://linked-example.ipns.orivon/')).toBe('opaque')
    const before = { lookups: lookupsAsked(decoy), blocks: blocksAsked(decoy) }
    const ended = await view.evaluate(async (names) => await Promise.all(names.map(async (name) => await new Promise<string>((resolve) => {
      const socket = new WebSocket(`wss://${name}/`)
      socket.addEventListener('open', () => { resolve('open') })
      socket.addEventListener('close', () => { resolve('ended') })
    }))), ['linked-example.ipns.orivon', `${real.roots['asked'] ?? ''}.ipfs.orivon`])
    expect(ended).toEqual(['ended', 'ended'])
    await delay(1000)
    expect({ lookups: lookupsAsked(decoy) - before.lookups, blocks: blocksAsked(decoy) - before.blocks }, 'nothing was asked for them directly').toEqual({ lookups: 0, blocks: 0 })
  } finally {
    await closeElectron(app)
  }
}, 2 * QA_TEST_TIMEOUT_MS)

it('[app:tab-tunnel-proves-names-through-the-tunnel] a page in a tab set to a tunnel that asks for the Web3 Score of a website has nothing asked directly about it', async () => {
  const { app, chrome } = await start()
  try {
    await grantApp(app, new URL(url()).origin, appManifest('tab-tunnel-names', { trust: { score: true } }), [{ capability: 'trust.score', patterns: [] }])
    const score = async (view: Page, address: string): Promise<unknown> => await view.evaluate(async (asked) => await (window as unknown as { score: (a: string) => Promise<unknown> }).score(asked), address)
    const content = `ipfs://${real.roots['asked'] ?? ''}`
    await giveProxy(app, chrome)
    const tunnelled = await openSite(app, chrome, url(), 'asking', 'score')
    const before = blocksAsked(decoy)
    expect(await score(tunnelled, 'asked.eth')).toMatchObject({ level: null })
    expect(await score(tunnelled, content)).toEqual({ provider: 'Test provider', level: null })
    await delay(1000)
    expect(blocksAsked(decoy) - before, 'no name was proved and no manifest read for it').toBe(0)

    await newTab(chrome)
    const plain = await score(await openSite(app, chrome, url(), 'asking', 'score', [tunnelled]), content)
    expect(await waitFor(() => blocksAsked(decoy) > before), `as it is for a page with no tunnel: ${JSON.stringify(plain)}`).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, 2 * QA_TEST_TIMEOUT_MS)
