// `window.ethereum` and its EIP-6963 announce, from a real page in the real shell. The provider is a compatibility shim over the
// wallet codes: it exists in an ordinary tab's top frame before the page's first script runs, and in no frame below it.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ethereum-provider.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

let app: ElectronApplication
let chrome: Page
const servers: AppServer[] = []

beforeAll(async () => {
  const launched = await launchShell()
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
}, 120_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The page's very first script: it records what it finds on `window` the moment it runs, and asks for the announce. */
const FIRST_SCRIPT = `
const own = Object.getOwnPropertyDescriptor(window, 'ethereum')
const provider = window.ethereum
window.__first = {
  present: provider !== undefined,
  writable: own?.writable,
  configurable: own?.configurable,
  isMetaMask: provider !== undefined && 'isMetaMask' in provider,
  methods: provider === undefined ? [] : ['request', 'on', 'removeListener'].filter((name) => typeof provider[name] === 'function')
}
window.__announced = []
window.addEventListener('eip6963:announceProvider', (event) => {
  const { info, provider: announced } = event.detail
  window.__announced.push({ name: info.name, rdns: info.rdns, uuid: info.uuid, icon: info.icon.slice(0, 26), frozen: Object.isFrozen(event.detail), sameProvider: announced === window.ethereum })
})
window.dispatchEvent(new Event('eip6963:requestProvider'))
`

async function dapp (): Promise<{ server: AppServer, view: Page }> {
  const server = await startAppServer({
    '/': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>dapp</title><script src="/first.js"></script><body><iframe src="/frame.html" id="below"></iframe></body>' },
    '/first.js': { type: 'text/javascript', body: FIRST_SCRIPT },
    '/frame.html': { type: 'text/html; charset=utf-8', body: '<!doctype html><title>frame</title><body>frame</body>' }
  })
  servers.push(server)
  return { server, view: await visit(app, chrome, `${server.origin}/`) }
}

it('[app:ethereum-provider-announces-orivon] has window.ethereum before the first script runs, writable and configurable, and answers a requestProvider with Orivon', async () => {
  const { view } = await dapp()

  const first = await view.evaluate(() => (window as unknown as { __first: unknown }).__first)
  expect(first).toEqual({ present: true, writable: true, configurable: true, isMetaMask: false, methods: ['request', 'on', 'removeListener'] })

  const announced = await view.evaluate(() => (window as unknown as { __announced: Array<{ name: string, rdns: string, uuid: string, icon: string, frozen: boolean, sameProvider: boolean }> }).__announced)
  expect(announced.length).toBeGreaterThanOrEqual(1)
  for (const entry of announced) {
    expect(entry).toMatchObject({ name: 'Orivon', rdns: 'org.orivon', icon: 'data:image/svg+xml;base64,', frozen: true, sameProvider: true })
    expect(entry.uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  }
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('[app:ethereum-provider-announces-orivon] gives a frame below the top frame no provider, and the announce is the top frame\'s alone', async () => {
  const { view } = await dapp()

  const below = await view.evaluate(() => {
    const frame = document.getElementById('below') as HTMLIFrameElement
    const inner = frame.contentWindow as unknown as { ethereum?: unknown, orivon?: unknown }
    return { ethereum: typeof inner.ethereum, orivon: typeof inner.orivon }
  })
  expect(below).toEqual({ ethereum: 'undefined', orivon: 'undefined' })
}, QA_TEST_TIMEOUT_MS)
