// With the whole browser on the tunnel, what Orivon itself fetches arrives through it too: the read an installed data source makes of its store for a
// name's files (the source is a page of the fixture of test/apps/integrations/arw-like-source/, which reads its store over the sockets the browser gives it)
// and a Web3 Score lookup about a page. Each name has a decoy on the same port on loopback, so a fetch that skipped the tunnel would land on a decoy and
// count a hit. The site is then shown as fully tunnelled, not in part.
//
// The data source is added in a first start with no tunnel, since the installs read their site from the fixture gateway, which the tunnel does not map;
// the same profile then starts with the whole browser on the tunnel.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-tunnel-everywhere-own-requests.test.ts
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { arwSourceSiteFiles } from '../apps/integrations/arw-like-source/site.mjs'
import { startArwStore } from '../support/arw-store-fixture.js'
import type { ArwStore } from '../support/arw-store-fixture.js'
import { shoot } from '../support/auth-support.js'
import { APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, navigateToFixture } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { answerQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { findChrome, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { bucketFile, bucketOf, readScore, startSite } from '../web3/score-provider-support.js'
import { installedOutcomes } from '../integrations/protocol-support.js'
import { startInstall } from '../integrations/install-seam-support.js'

/** Names that exist only inside the SOCKS5 fixture and, for a request that skipped it, on the decoy on this computer. */
const STORE = 'store.socks.test'
const PROVIDER = 'score.socks.test'
const SOURCE_SITE = 'tunnelsource.eth'
const SOURCE_ORIGIN = `https://${SOURCE_SITE}`
const NAMED_SITE = 'tunnelled.eth'
const NAMED_ID = 'C'.repeat(43)
const NAMED_TITLE = 'a site read through the tunnel'
const SCORED = 'sha256:' + '1a'.repeat(32)
const PROVIDER_NAME = 'Tunnelled provider'

interface Counted { server: Server, port: number, hits: () => number }

async function counted (answer: (url: string) => { status: number, body: string } = () => ({ status: 404, body: '' })): Promise<Counted> {
  let hits = 0
  const server = createServer((req, res) => {
    hits += 1
    const { status, body } = answer(req.url ?? '')
    res.writeHead(status, { 'content-type': 'application/json' }).end(body)
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return { server, port: (server.address() as AddressInfo).port, hits: () => hits }
}

let dir: string
let socks: Socks5Fixture
let rig: Rig
let store: ArwStore
let storeDecoy: Counted
let providerDecoy: Counted
let providerReal: Counted
let scored: Awaited<ReturnType<typeof startSite>>
let app: ElectronApplication
let chrome: Page
const cleanups: Array<() => Promise<void> | void> = []

const requestsTo = (name: string): number => socks.requests.filter((request) => request.destination === name).length
const closeServer = (server: Server) => async (): Promise<void> => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) }
const findPopup = (): Page | undefined => app.windows().find((w) => w.url().includes('/site-info/') && !w.isClosed())
const enc = (text: string): Uint8Array => new TextEncoder().encode(text)

function setSettings (profile: string, values: Record<string, unknown>): void {
  const file = join(profile, 'settings.json')
  const held = JSON.parse(readFileSync(file, 'utf8')) as { version: number, values: Record<string, unknown> }
  writeFileSync(file, JSON.stringify({ ...held, values: { ...held.values, ...values } }))
}

/** Adds what the site at `origin` offers the way a person does: the install runs, asks, and is answered Add to browser in the panel. */
async function addFromSite (running: ElectronApplication, origin: string, outcomes: number): Promise<void> {
  await startInstall(running, origin)
  try {
    await waitQuestion(running, 90_000)
  } catch (error) {
    throw new Error(`the install of ${origin} asked nothing (${JSON.stringify(await installedOutcomes(running))}): ${String(error)}`)
  }
  await answerQuestion(running, 'Add to browser')
  if (!await waitFor(async () => (await installedOutcomes(running)).length === outcomes, 90_000)) throw new Error(`the install of ${origin} did not end`)
  const ended = (await installedOutcomes(running))[outcomes - 1]
  if (ended?.outcome !== 'installed') throw new Error(`${origin} was not installed: ${JSON.stringify(ended)}`)
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-tunnel-everywhere-own-e2e-'))
  store = await startArwStore({ [NAMED_ID]: { '/index.html': enc(`<!doctype html><meta charset="utf-8"><title>${NAMED_TITLE}</title><body>${NAMED_TITLE}</body>`) } })
  storeDecoy = await counted()
  providerDecoy = await counted()
  providerReal = await counted((url) => {
    const files = new Map<string, string>([
      ['/score/provider.json', JSON.stringify({ standard: 'orivon-web3-score/1', name: PROVIDER_NAME, bucketHexChars: 2 })],
      [`/score/website/${bucketOf(SCORED)}.json`, bucketFile(SCORED, 3)]
    ])
    const body = files.get(url)
    return body === undefined ? { status: 404, body: '' } : { status: 200, body }
  })
  scored = await startSite('scored fixture', SCORED)
  socks = await startSocks5Fixture({
    preferAuth: true,
    names: {
      [`${STORE}:${String(storeDecoy.port)}`]: { host: '127.0.0.1', port: store.port },
      [`${PROVIDER}:${String(providerDecoy.port)}`]: { host: '127.0.0.1', port: providerReal.port }
    }
  })
  rig = await startRig({ source: await withDeclaredTree(arwSourceSiteFiles({ store: `http://${STORE}:${String(storeDecoy.port)}` })) }, {})
  cleanups.push(
    closeServer(storeDecoy.server), closeServer(providerDecoy.server), closeServer(providerReal.server), closeServer(scored.server),
    async () => { await store.close() },
    async () => { await rig.close() },
    async () => { await socks.close() },
    () => { rmSync(dir, { recursive: true, force: true }) }
  )

  // The first start has no tunnel: the data source is added from the fixture gateway.
  const first = await launchPhase(rig, { names: { [SOURCE_SITE]: 'source' }, owners: ownedByPublisher(SOURCE_SITE) })
  await stubNativeDialogs(first)
  await devGrant(first, grantRequest(SOURCE_ORIGIN, manifestOf('app.orivon.integrations.arw', 'Arweave source site')))
  await addFromSite(first, SOURCE_ORIGIN, 1)
  const profile = profileOf(first)
  await closeElectronApp(first, APP_CLOSE_RACE_MS, { keepProfile: true })

  setSettings(profile, {
    'network.route.kind': 'socks5',
    'network.route.proxy': `127.0.0.1:${String(socks.port)}`,
    'network.tunnel.everywhere': true,
    'web3.scoreProvider': `http://${PROVIDER}:${String(providerDecoy.port)}/score`
  })
  app = await launchPhase(rig, {
    names: { [SOURCE_SITE]: 'source', [NAMED_SITE]: { 'content.arw': `ar://${NAMED_ID}` } },
    owners: ownedByPublisher(SOURCE_SITE),
    reuse: profile,
    env: { ORIVON_DEV_ORIGINS: '1' },
    // The store and the provider reach loopback (the decoys) if a request is not sent to the tunnel, everything else is refused.
    args: [`--host-resolver-rules=MAP ${STORE} 127.0.0.1, MAP ${PROVIDER} 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`]
  })
  chrome = findChrome(app)
}, 480_000)

afterAll(async () => {
  await app?.close().catch(() => {})
  for (const cleanup of cleanups) await cleanup()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:tunnel-everywhere-carries-orivons-own-requests] the data source reads a name\'s files from its store through the tunnel, by name, and the site is shown as fully tunnelled', async () => {
  expect(await waitFor(async () => await chrome.getAttribute('#tunnel-btn', 'data-tunnel') === 'on'), 'the whole browser is on the tunnel').toBe(true)
  await clickAddressBarRetrying(chrome, NAMED_SITE)
  const loaded = await waitForTab(chrome, { title: NAMED_TITLE }, 120_000)
  expect(loaded.ok, `the name loads its body (${JSON.stringify(loaded.info)})`).toBe(true)

  expect(store.reads.some((read) => read.id === NAMED_ID), 'the store was read for the site').toBe(true)
  expect(requestsTo(STORE), 'the data source asked its store through the tunnel').toBeGreaterThan(0)
  expect(socks.requests.filter((request) => request.destination === STORE).every((request) => request.addressType === 'domain'), 'by name, never resolved here first').toBe(true)
  expect(storeDecoy.hits(), 'and never directly').toBe(0)
  expect(socks.requests.find((request) => request.destination === STORE)?.userId, 'it signed in to the tunnel').toBeDefined()
  expect(socks.requests.map((request) => request.destination).filter((name) => name.endsWith('.eth')), 'the name itself never went to the tunnel').toEqual([])

  expect(await waitFor(async () => await chrome.getAttribute('#tunnel-btn', 'data-tunnel') === 'on'), 'the tunnel button is purple').toBe(true)
  await chrome.click('#tunnel-btn')
  expect(await waitFor(() => findPopup() !== undefined)).toBe(true)
  const popover = findPopup() as Page
  await popover.waitForSelector('#tunnel-switch-socks5')
  expect(await popover.locator('#tunnel-switch-socks5').getAttribute('aria-checked')).toBe('true')
  expect(await popover.locator('.tunnel-row[data-tunnel="socks5"] .tunnel-state').textContent(), 'the popover says the whole browser goes through it, and not that any part stays outside').toBe('This browser\'s traffic goes through your tunnel.')
  await popover.click('#tunnel-tab-first')
  expect(await popover.locator('.tunnel-row[data-tunnel="socks5"] .tunnel-state').textContent(), 'the tab\'s own panel says the same of the tab').toBe('This tab\'s traffic goes through your tunnel.')
  await shoot(app, chrome, popover, 'tunnel-everywhere-web3')
}, 4 * QA_TEST_TIMEOUT_MS)

it('[app:tunnel-everywhere-carries-orivons-own-requests] a Web3 Score lookup about a page goes to the provider through the tunnel', async () => {
  await chrome.click('#tunnel-btn').catch(() => {})
  await navigateToFixture(app, `http://127.0.0.1:${String(scored.port)}/`, 'scored fixture')

  const judged = await readScore(app, '3')
  expect(judged.level, 'the provider judged the page').toBe('3')
  expect(judged.text).toContain(PROVIDER_NAME)
  expect(requestsTo(PROVIDER), 'the lookup went through the tunnel').toBeGreaterThan(0)
  expect(providerDecoy.hits(), 'and never directly').toBe(0)
}, 4 * QA_TEST_TIMEOUT_MS)
