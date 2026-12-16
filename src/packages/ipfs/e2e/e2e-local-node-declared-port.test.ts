// The IPFS reader reads the node at the loopback port its own declaration's `tcp.connect` pattern lists (the node's port), and at no other. The node is an installed integration's page:
// a fixture packet declares that port in `tcp.listen.local` and its page holds it, relaying each connection to a fixture gateway on another port, and the build's reader is offered by the
// same packet (as the IPFS package offers its node and its reader), so the two are of one origin, the only one the broker lets reach a port the node's declaration holds; an ipfs:// address loads through the node's port with no other source on the way (every public gateway the reader declares is a refused connection,
// so none can answer). A node that answers by pointing at a port the pattern does not list is not followed: that port's gateway holds the whole site, is never asked, and the page does not load.
// Settings, on the same two integrations, names no server of the IPFS package: the node's port is the declaration's (a unit holds that), and what the package asks is on its own page.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-local-node-declared-port.test.ts
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { clickAddressBarRetrying, closeElectronApp } from '../../../../test/support/e2e-helpers.js'
import { ABSENCE_SETTLE_MS, delay, findViewShowing, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { NODE_API_PORT } from '../node/declaration.js'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { listIpfsNodeAndReader } from './ipfs-node-reader-support.js'
import { gatewayEnvOf } from '../../../../test/support/ipfs-gateway-names.js'
import { openSettings } from '../../../../test/support/web3sites-kept-support.js'

const TITLE = 'declared port fixture'
const SITE = { 'index.html': `<!doctype html><meta charset="utf-8"><title>${TITLE}</title><body>declared</body>` }

/** The listing of a launch whose node is a stand-in at the node's declared port: the fixture packet, whose page holds that port and relays each connection to the gateway at `standIn`, with the build's reader in the same packet, and no other packet. */
const listNodeAndReader = async (standIn: number) => await listIpfsNodeAndReader(NODE_API_PORT, standIn)

/** Every public gateway the reader declares is refused a connection, so a page that loads came from the node. */
const NO_GATEWAYS = gatewayEnvOf([])

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[local-node-declared-port] the IPFS reader reads the node at the loopback port its tcp.connect pattern lists, with no other source on the way', async () => {
  const node = await startFixtureGateway({ site: SITE })
  const port = NODE_API_PORT
  const root = node.roots['site']!
  const listing = await listNodeAndReader(Number(new URL(node.url).port))
  const launched = await launchShell({ env: { ...listing.env, ...NO_GATEWAYS } })
  try {
    await clickAddressBarRetrying(launched.chrome, `ipfs://${root}`)
    const loaded = await waitForTab(launched.chrome, { address: `ipfs://${root}/`, title: TITLE }, 60_000)
    expect(loaded.ok, `the page loaded from the node at the declared port ${String(port)}: ${JSON.stringify(loaded.info)}`).toBe(true)
    expect(findViewShowing(launched.app, launched.chrome, `https://${root}.ipfs.orivon/`), 'it runs at the https origin serving it').toBeDefined()
    expect(node.requests.some((request) => request.startsWith(`/ipfs/${root}`)), `the node's page relayed the read at the declared port to the gateway: ${JSON.stringify(node.requests)}`).toBe(true)
    expect(node.requests.some((request) => request.startsWith(`/ipfs/${root}`) && request.endsWith('?format=raw')), 'as raw blocks, each of which the reader checks against its content address').toBe(true)
  } finally {
    await closeElectronApp(launched.app)
    listing.dispose()
    await node.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[local-node-declared-port] the IPFS reader does not follow a node that points at a port its tcp.connect pattern does not list', async () => {
  const unlisted = await startFixtureGateway({ site: SITE })
  const root = unlisted.roots['site']!
  const asked: string[] = []
  const pointing: Server = createServer((request, response) => {
    asked.push(request.url ?? '')
    response.writeHead(307, { location: `${unlisted.url}${request.url ?? '/'}` }).end()
  })
  await new Promise<void>((done, fail) => { pointing.once('error', fail); pointing.listen(0, '127.0.0.1', done) })
  const listing = await listNodeAndReader((pointing.address() as AddressInfo).port)
  const launched = await launchShell({ env: { ...listing.env, ...NO_GATEWAYS } })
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

it('[local-node-declared-port] Settings\' servers line names no IPFS node, whichever port its declaration holds', async () => {
  const node = await startFixtureGateway({ site: SITE })
  const listing = await listNodeAndReader(Number(new URL(node.url).port))
  const launched = await launchShell({ env: { ...listing.env, ...NO_GATEWAYS } })
  try {
    const settings = await openSettings(launched.app, launched.chrome, '/web3')
    let listed = ''
    await waitFor(async () => { listed = (await settings.locator('#row-web3-servers .value').textContent().catch(() => '')) ?? ''; return /DNS-over-HTTPS, for DNSLink: https:\/\//.test(listed) }, 15_000)
    expect(listed, 'the line is drawn, and names the servers the shell asks itself').toMatch(/DNS-over-HTTPS, for DNSLink: https:\/\//)
    expect(listed, `and none of the IPFS package's: its node and its servers are on its own page (${listed})`).not.toMatch(/IPFS|127\.0\.0\.1/)
  } finally {
    await closeElectronApp(launched.app)
    listing.dispose()
    await node.close()
  }
}, QA_TEST_TIMEOUT_MS)
