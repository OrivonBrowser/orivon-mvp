// A profile that comes from an earlier build kept the IPFS node's switches, the relay and the choice of opening a port in the browser's own settings file. The browser lends the value of each the person changed to
// the node's page once, through the listing's carry, before the node starts: the page's settings read them, the reader asks no name service while the lookup switch is off, the node's `tcp.router` grant is withdrawn for
// the earlier "off" of opening a port, and the browser puts each key back to its default only after the page said it holds it. A name opened before the page is waited for asks no name service either (the browser's own copy of the switch answers until the page tells it, which the package's units hold). A second launch carries nothing.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-carry-earlier-settings.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { everyDeclaredNameEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { assertNoElectronSurvivors, profileDirOf } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { evaluateRetrying, findChrome, findViewShowing, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, waitForAddressBarStable } from '../../../../test/support/e2e-helpers.js'
import { askNodePage, nodePageRuns } from '../../../../test/web3/ipfs-node-page-support.js'
import { SETTINGS_CHANNEL } from '../node-settings-channel.js'
import { EARLIER_SETTINGS_STATE, EARLIER_SETTING_KEYS } from '../node-settings-file.js'
import { NODE_PUBLISH_PORTS } from '../node/declaration.js'

const RELAY = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
/** The profile as an earlier build left it: all four settings away from their defaults. */
const EARLIER = {
  [EARLIER_SETTING_KEYS.lookupService]: false,
  [EARLIER_SETTING_KEYS.publishRelay]: RELAY,
  [EARLIER_SETTING_KEYS.keepAnnounced]: false,
  [EARLIER_SETTING_KEYS.openPort]: false
}
const SITES = { first: { 'index.html': '<!doctype html><meta charset="utf-8"><title>carried first</title><h1>first</h1>' } }
/** A port the node's declaration covers: the router's answer is the grant's before anything else. */
const PORT = Number(NODE_PUBLISH_PORTS.split('-')[0]) + 7

let node: Awaited<ReturnType<typeof startNamedGateway>>
let service: Awaited<ReturnType<typeof startNamedGateway>>
let first = ''

beforeAll(async () => {
  node = await startNamedGateway(SITES)
  service = await startNamedGateway(SITES, { ipnsKeys: ['first'] })
  first = service.keys['first'] ?? ''
}, 120_000)

afterAll(async () => {
  await Promise.all([node.close(), service.close()])
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const env = (): Record<string, string> => ({
  ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'first.eth': `ipns://${first}` }),
  ...everyDeclaredNameEnv(service),
  ORIVON_TEST_DOH: `${service.url}/dns-query`,
  ORIVON_TEST_IPFS_NODE: node.url,
  // A router that opens no port, so the grant is the only thing that can say no.
  ORIVON_TEST_ROUTER_MAPPING: 'none'
})

/** What the node's page keeps of its settings, asked over the channel of its origin as the package's own page asks. */
async function pageView (app: ElectronApplication): Promise<{ lookupService: boolean, publishRelay: string, keepAnnounced: boolean } | undefined> {
  const answer = await askNodePage<{ ok: boolean, view?: { lookupService: boolean, publishRelay: string, keepAnnounced: boolean } }>(app, `new Promise((resolve) => {
    const id = 'spec-' + Math.random().toString(36).slice(2)
    const asker = new BroadcastChannel(${JSON.stringify(SETTINGS_CHANNEL)})
    const done = (value) => { asker.close(); resolve(value) }
    asker.onmessage = (event) => { if (event.data && event.data.id === id) done({ ok: event.data.ok === true, view: event.data.view }) }
    asker.postMessage({ id, type: 'view' })
    setTimeout(() => { done({ ok: false }) }, 15000)
  })`)
  return answer.ok ? answer.view : undefined
}

/** The node's own word on asking its router for a port: `denied` while the person's `tcp.router` grant is withdrawn. */
async function routerWord (app: ElectronApplication): Promise<string> {
  const answer = await askNodePage<{ ok: boolean, code?: string }>(app, `window.orivonIntegration.router.open(${String(PORT)}).then(() => ({ ok: true }), (error) => ({ ok: false, code: typeof error?.code === 'string' ? error.code : String(error?.name) }))`)
  return answer.ok ? 'asked' : answer.code ?? 'failed'
}

async function pageText (app: ElectronApplication, chrome: Page, address: string): Promise<string> {
  const view = findViewShowing(app, chrome, address)
  return view === undefined ? '' : await evaluateRetrying(view, () => document.body.innerText).catch(() => '')
}

it('lends the earlier settings to the node\'s page once: the page holds them, the reader asks no name service, the router grant is withdrawn, the keys read their defaults, and a second launch carries nothing', async () => {
  let profile = ''
  const launched = await launchShell({
    seedProfile: async (dir) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: EARLIER })) },
    env: env()
  })
  let app: ElectronApplication = launched.app
  try {
    profile = profileDirOf(app) ?? ''
    expect(profile).not.toBe('')
    const running = app
    const listening = await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
    expect(listening, 'the verifier host reported listening').toBe(true)

    // The name is opened as soon as the host listens, before the page is waited for: from the first load the reader asks no name service. The page has usually told the browser by then; the window before its first report is held by the units of `node-settings.test.ts` and `private-window.test.ts`.
    const chrome = findChrome(app)
    await waitForAddressBarStable(chrome)
    const before = service.requests.length
    await clickAddressBarRetrying(chrome, 'ipfs://first.eth/')
    expect(await waitFor(async () => (await pageText(app, chrome, 'https://first.eth/')).includes('Load through public gateways'), 90_000), 'the tab offers the public gateways in place of the site, before the page has told the browser its settings').toBe(true)
    expect(service.requests.length, 'nothing reached the name service before the page took the earlier settings').toBe(before)
    expect(await nodePageRuns(app), 'the node\'s page runs').toBe(true)

    // The page's settings read what the earlier build kept.
    expect(await waitFor(async () => {
      const view = await pageView(app).catch(() => undefined)
      return view?.lookupService === false && view.publishRelay === RELAY && view.keepAnnounced === false
    }, 90_000), 'the page holds the earlier switches and relay').toBe(true)

    // The earlier "off" of opening a port is carried as a withdrawal of the node's grant.
    expect(await waitFor(async () => await routerWord(app).catch(() => 'failed') === 'denied', 90_000), 'the node\'s router grant is withdrawn').toBe(true)

    // The reader asks no name service while the lookup switch is off, now that the page holds it.
    await clickAddressBarRetrying(chrome, 'ipfs://first.eth/')
    expect(await waitFor(async () => (await pageText(app, chrome, 'https://first.eth/')).includes('Load through public gateways'), 90_000), 'the tab offers the public gateways in place of the site').toBe(true)
    expect(service.requests.length, 'nothing reached the name service').toBe(before)

    // The browser put each key back to its default once the page held it, and recorded the move.
    const settingsFile = join(profile, 'settings.json')
    expect(await waitFor(() => {
      if (!existsSync(join(profile, EARLIER_SETTINGS_STATE))) return false
      try { return Object.keys((JSON.parse(readFileSync(settingsFile, 'utf8')) as { values: object }).values).every((key) => !Object.values(EARLIER_SETTING_KEYS).includes(key as never)) } catch { return false }
    }, 60_000), 'the keys left the settings file').toBe(true)
    expect(JSON.parse(readFileSync(join(profile, EARLIER_SETTINGS_STATE), 'utf8'))).toEqual({ state: 'done' })
  } finally {
    await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })
  }

  // A second launch carries nothing: the file holds no key, the state is done, and what the page kept stays as it was.
  const again = await launchShell({ reuseProfile: profile, env: env() })
  app = again.app
  try {
    expect(await nodePageRuns(app), 'the node\'s page runs again').toBe(true)
    expect(await waitFor(async () => (await pageView(app).catch(() => undefined))?.keepAnnounced === false, 60_000), 'the page still holds what it kept').toBe(true)
    expect(await routerWord(app)).toBe('denied')
    expect(JSON.parse(readFileSync(join(profile, EARLIER_SETTINGS_STATE), 'utf8'))).toEqual({ state: 'done' })
    expect(Object.keys((JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')) as { values: object }).values)).toEqual(expect.not.arrayContaining(Object.values(EARLIER_SETTING_KEYS)))
  } finally {
    await closeElectronApp(app)
  }
}, QA_TEST_TIMEOUT_MS * 3)
