// The same WASIX program in a site loaded from IPFS: by its content address and by a `.eth` name of the test build. The person is
// asked once for each, the files are the site's own and its quota holds.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-wasix-ipfs.test.ts
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, closeElectron, launchElectron } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying, shellWindowCount, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { findChrome, HERMETIC_RESOLVER, tabViews, waitFor } from '../support/smoke-helpers.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../support/ipfs-gateway-names.js'
import { answerAccepting } from '../support/question-support.js'
import { bundleForApp } from './pinned-app.js'
import type { GrantsApi } from './wasix-grants-entry.js'

const built = JSON.parse(readFileSync(new URL('./wasix-grants.generated.json', import.meta.url), 'utf8')) as { fork: string }

let gateway: Awaited<ReturnType<typeof startNamedGateway>>
let app: ElectronApplication
let chrome: Page
let seen = 0
const peer = createServer((socket) => { seen++; socket.on('error', () => {}); socket.on('data', (data) => { socket.write(`echo ${String(data)}`) }) })

beforeAll(async () => {
  await new Promise<void>((resolve) => { peer.listen(0, '127.0.0.1', resolve) })
  const script = await bundleForApp(fileURLToPath(new URL('./wasix-grants-entry.ts', import.meta.url)))
  const site = (name: string): Record<string, string | Uint8Array> => ({
    'index.html': `<!doctype html><title>${name}</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body><script src="/app.js"></script></body>`,
    'app.js': script,
    'bin/fork.wasm': new Uint8Array(inflateRawSync(Buffer.from(built.fork, 'base64'))),
    '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id: `eth.orivon.wasix-ipfs.${name}`, name, version: '1.0.0', entry: 'index.html', assets: ['app.js', 'bin/fork.wasm'], crossOriginIsolated: true, capabilities: { fs: { quotaBytes: 1_048_576 }, net: { tcp: { connect: ['localhost:*'] } } } })
  })
  gateway = await startNamedGateway({ byaddress: site('byaddress'), byname: site('byname') })
  app = await launchElectron({
    appPath: '.',
    args: [HERMETIC_RESOLVER],
    env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'byname.eth': { contenthash: `ipfs://${gateway.roots['byname']!}` } }), ...ipfsGatewayEnv(gateway), ORIVON_TEST_DOH: `${gateway.url}/dns-query`, ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: '600000' }
  })
  expect(await waitFor(async () => await app.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 30_000)).toBe(true)
  await waitFor(async () => await shellWindowCount(app) === 2)
  chrome = findChrome(app) as unknown as Page
  await waitForAddressBarStable(chrome as never)
}, 180_000)

afterAll(async () => {
  await closeElectron(app)
  await gateway.close()
  peer.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

type G = { grants: GrantsApi }

async function visitAndRun (address: string, title: string): Promise<void> {
  await clickAddressBarRetrying(chrome as never, address)
  await answerAccepting(app, 60_000)
  let view: Page | undefined
  expect(await waitFor(async () => {
    for (const one of tabViews(app, chrome) as Page[]) {
      if (await one.evaluate((wanted) => document.title === wanted && (globalThis as { grants?: unknown }).grants !== undefined, title).catch(() => false)) { view = one; return true }
    }
    return false
  }, 40_000)).toBe(true)
  const found = view as Page
  console.log(title, 'at', found.url(), 'isolated', await found.evaluate(() => crossOriginIsolated))
  const id = await found.evaluate(() => (globalThis as unknown as G).grants.start('/bin/fork.wasm'))
  expect(await found.evaluate((id) => (globalThis as unknown as G).grants.line(id, 30_000), id)).toBe('ready')
  const send = async (command: string): Promise<string> => {
    const said = await found.evaluate(({ id, command }) => (globalThis as unknown as G).grants.send(id, command), { id, command })
    console.log(`  ${command} => ${said}`)
    return said
  }
  const port = (peer.address() as { port: number }).port
  expect(await send(`tcp 127.0.0.1 ${port}`)).toBe('connect ok send ok read 7 echo hi')
  expect(await send('write a.txt 7')).toBe('write 7 ok fsync ok close ok')
  expect(await send('read a.txt')).toBe('read 7 wwwwwww')
  expect(await send('write big 2000000')).toContain('ENOSPC')
  await send('rm big')
}

describe('a WASIX program in a site loaded from IPFS', () => {
  it('[app:wasix-program-in-a-site-from-ipfs] by its content address', async () => {
    await visitAndRun(`ipfs://${gateway.roots['byaddress']!}/`, 'byaddress')
  }, 300_000)

  it('by a .eth name of the test build', async () => {
    const before = seen
    await visitAndRun('byname.eth', 'byname')
    expect(seen - before).toBe(1)
  }, 300_000)
})
