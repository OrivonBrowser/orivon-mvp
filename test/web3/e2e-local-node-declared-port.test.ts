// The verifier host reads the IPFS node at the loopback port its installed declaration lists, and at no other. The node is an installed integration's page: a fixture
// packet declares a port in `tcp.listen.local` and holds none, a fixture gateway stands where the declaration says the node listens, and an ipfs:// address loads from it
// with no other source on the way (the run's resolver reaches nothing, and the test seam that names fixture endpoints is not on, so only the declaration says where the node is).
// A node that answers by pointing at a port its declaration does not list is not followed: that port's gateway holds the whole site, is never asked, and the page does not load.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-local-node-declared-port.test.ts
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { clickAddressBarRetrying, closeElectronApp } from '../support/e2e-helpers.js'
import { ABSENCE_SETTLE_MS, delay, findViewShowing, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { listFixtureIpfsNode } from '../integrations/ipfs-port-listing.js'

const TITLE = 'declared port fixture'
const SITE = { 'index.html': `<!doctype html><meta charset="utf-8"><title>${TITLE}</title><body>declared</body>` }

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A loopback port nothing holds now. */
async function freePort (): Promise<number> {
  const server = createNetServer()
  await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done) })
  const { port } = server.address() as AddressInfo
  await new Promise<void>((done) => { server.close(() => { done() }) })
  return port
}

it('[local-node-declared-port] reads the IPFS node at the loopback port its installed declaration lists, with no other source on the way', async () => {
  const port = await freePort()
  const node = await startFixtureGateway({ site: SITE }, { port })
  const root = node.roots['site']!
  const listing = await listFixtureIpfsNode(port)
  const launched = await launchShell({ env: listing.env })
  try {
    await clickAddressBarRetrying(launched.chrome, `ipfs://${root}`)
    const loaded = await waitForTab(launched.chrome, { address: `ipfs://${root}/`, title: TITLE }, 60_000)
    expect(loaded.ok, `the page loaded from the node at the declared port ${String(port)}: ${JSON.stringify(loaded.info)}`).toBe(true)
    expect(findViewShowing(launched.app, launched.chrome, `https://${root}.ipfs.orivon/`), 'it runs at the https origin serving it').toBeDefined()
    expect(node.requests.some((request) => request.startsWith(`/ipfs/${root}`)), `the node at the declared port was asked for the site's root: ${JSON.stringify(node.requests)}`).toBe(true)
  } finally {
    await closeElectronApp(launched.app)
    listing.dispose()
    await node.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[local-node-declared-port] does not follow a node that points at a port its declaration does not list', async () => {
  const port = await freePort()
  const unlisted = await startFixtureGateway({ site: SITE })
  const root = unlisted.roots['site']!
  const asked: string[] = []
  const pointing: Server = createServer((request, response) => {
    asked.push(request.url ?? '')
    response.writeHead(307, { location: `${unlisted.url}${request.url ?? '/'}` }).end()
  })
  await new Promise<void>((done, fail) => { pointing.once('error', fail); pointing.listen(port, '127.0.0.1', done) })
  const listing = await listFixtureIpfsNode(port)
  const launched = await launchShell({ env: listing.env })
  try {
    await clickAddressBarRetrying(launched.chrome, `ipfs://${root}`)
    expect(await waitFor(() => asked.length > 0, 60_000), 'the node at the declared port was asked').toBe(true)
    const loaded = await waitForTab(launched.chrome, { address: `ipfs://${root}/`, title: TITLE }, 10_000)
    await delay(ABSENCE_SETTLE_MS)
    expect(loaded.ok, `the page did not load from a port the declaration does not list: ${JSON.stringify(loaded.info)}`).toBe(false)
    expect(unlisted.requests, `nothing was asked of the port the node pointed at (${unlisted.url})`).toEqual([])
  } finally {
    await closeElectronApp(launched.app)
    listing.dispose()
    pointing.close()
    pointing.closeAllConnections()
    await unlisted.close()
  }
}, QA_TEST_TIMEOUT_MS)
