// A site reads many files at once through the browser's IPFS node: thirty-nine files of 128 KB from a real page in the real shell, against a fixture node that answers each block after 300 ms.
// The fixture counts the block requests open at it at once. A public gateway beside the node must never be asked.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-ipfs-page-reads.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { pageCall } from '../../../../test/app-behaviours/app-behaviour-support.js'
import { openSite, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer } from '../../../../test/integrations/code-support.js'

const FILES = 39
const BYTES = 128 * 1024
const ANSWER_MS = 300
/** A page keeps at most this many calls of one code in flight. */
const IN_FLIGHT = 16
const names = Array.from({ length: FILES }, (_, at) => `part-${String(at)}.bin`)
const SITES = {
  first: { 'index.html': '<!doctype html><title>index</title>', ...Object.fromEntries(names.map((name, at) => [name, String.fromCharCode(65 + at % 26).repeat(BYTES)])) }
}

let app: ElectronApplication
let chrome: Page
let ipfs: Awaited<ReturnType<typeof startFixtureGateway>>
let publicGateway: Awaited<ReturnType<typeof startFixtureGateway>>
const servers: AppServer[] = []

beforeAll(async () => {
  ipfs = await startFixtureGateway(SITES, { blockDelayMs: ANSWER_MS })
  publicGateway = await startFixtureGateway(SITES)
  const launched = await launchShell({
    env: {
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
      ORIVON_TEST_IPFS_GATEWAYS: publicGateway.url,
      ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
      ORIVON_TEST_IPFS_NODE: ipfs.url
    }
  })
  app = launched.app
  chrome = launched.chrome
  expect(await verifierListening(app)).toBe(true)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await ipfs.close()
  await publicGateway.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:ipfs-code-reads-at-once] reads thirty-nine files of a site sixteen at once through the handle, every one answered', async () => {
  const opened = await openSite(app, chrome, 'ipfs-reads-at-once', [{ code: 'IPFS_0_3', groups: ['read'] }])
  servers.push(opened.site)
  const run = await pageCall(opened.site, opened.view, async (cid: string, paths: string[], width: number) => {
    const orivon = (window as unknown as { orivon: { use: (code: string, options: unknown) => Promise<Record<string, (...args: unknown[]) => Promise<Uint8Array>>> } }).orivon
    const handle = await orivon.use('IPFS_0_3', { groups: ['read'] })
    const sizes: number[] = []
    const refused: string[] = []
    let next = 0
    const started = Date.now()
    await Promise.all(Array.from({ length: width }, async () => {
      while (next < paths.length) {
        const path = paths[next++]
        try { sizes.push((await handle['get']!(cid, path)).byteLength) } catch (error) { refused.push((error as { code: string }).code) }
      }
    }))
    return { sizes, refused, ms: Date.now() - started }
  }, ipfs.roots['first'], names, IN_FLIGHT)
  console.log(`${String(FILES)} files of ${String(BYTES / 1024)} KB, ${String(ANSWER_MS)} ms a block: ${String(run.ms)} ms, most block requests open at once: ${String(ipfs.blockPeak())}`)
  expect(run.refused).toEqual([])
  expect(run.sizes).toEqual(Array.from({ length: FILES }, () => BYTES))
  expect(ipfs.blockPeak()).toBeGreaterThan(8)
  expect(publicGateway.requests).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
