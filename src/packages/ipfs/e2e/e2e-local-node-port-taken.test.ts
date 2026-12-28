// Another program of this computer holds the port the node's declaration names (another browser's node, say): this browser's node takes a free one, the package's own
// reader follows it, and the program is never dialled. The node and the reader are the fixture packet of `ipfs-node-reader-support.ts`; the program is a TCP server
// of the spec that counts what connects. The second case starts it on `::1`, which a dial of `localhost` tries first, after the node has its port.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-local-node-port-taken.test.ts
import { createServer } from 'node:net'
import type { Server } from 'node:net'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { clickAddressBarRetrying, closeElectronApp } from '../../../../test/support/e2e-helpers.js'
import { ABSENCE_SETTLE_MS, delay, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { NODE_API_PORT } from '../node/declaration.js'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { listIpfsNodeAndReader } from './ipfs-node-reader-support.js'
import { gatewayEnvOf } from '../../../../test/support/ipfs-gateway-names.js'

const TITLE = 'taken port fixture'
const SITE = { 'index.html': `<!doctype html><meta charset="utf-8"><title>${TITLE}</title><body>taken</body>` }

/** Every public gateway the reader declares is refused a connection, so a page that loads came from the node. */
const NO_GATEWAYS = gatewayEnvOf([])

/** A program that holds the node's port on `address`, counting what connects and answering nothing. */
async function holdPort (address: string): Promise<{ readonly connections: () => number, readonly close: () => Promise<void> }> {
  let connections = 0
  const server: Server = createServer((socket) => { connections += 1; socket.destroy() })
  await new Promise<void>((done, fail) => { server.once('error', fail); server.listen({ port: NODE_API_PORT, host: address, ipv6Only: address.includes(':') }, done) })
  return { connections: () => connections, close: async () => { await new Promise<void>((done) => { server.close(() => { done() }) }) } }
}

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:local-node-port-taken] the package\'s node takes a free port when another program holds its declared one, and no load dials that program', async () => {
  const holders = [await holdPort('127.0.0.1'), await holdPort('::1')]
  const node = await startFixtureGateway({ site: SITE })
  const root = node.roots['site']!
  const listing = await listIpfsNodeAndReader(NODE_API_PORT, Number(new URL(node.url).port))
  const launched = await launchShell({ env: { ...listing.env, ...NO_GATEWAYS } })
  try {
    await clickAddressBarRetrying(launched.chrome, `ipfs://${root}`)
    const loaded = await waitForTab(launched.chrome, { address: `ipfs://${root}/`, title: TITLE }, 60_000)
    expect(loaded.ok, `the page loaded from this browser's node: ${JSON.stringify(loaded.info)}`).toBe(true)
    expect(node.requests.some((request) => request.startsWith(`/ipfs/${root}`)), 'the read went through the node\'s page').toBe(true)
    await delay(ABSENCE_SETTLE_MS)
    expect(holders.map((holder) => holder.connections()), 'nothing connected to the program that holds the port').toEqual([0, 0])
  } finally {
    await closeElectronApp(launched.app)
    listing.dispose()
    await node.close()
    for (const holder of holders) await holder.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:local-node-port-taken] a program that takes the number on ::1 after the node holds it on 127.0.0.1 is never dialled', async () => {
  const node = await startFixtureGateway({ site: SITE })
  const root = node.roots['site']!
  const listing = await listIpfsNodeAndReader(NODE_API_PORT, Number(new URL(node.url).port))
  const launched = await launchShell({ env: { ...listing.env, ...NO_GATEWAYS } })
  let holder: Awaited<ReturnType<typeof holdPort>> | undefined
  try {
    const taken = async (): Promise<boolean> => await holdPort('127.0.0.1').then(async (probe) => { await probe.close(); return false }, () => true)
    await expect.poll(taken, { timeout: 30_000 }).toBe(true)
    holder = await holdPort('::1')
    await clickAddressBarRetrying(launched.chrome, `ipfs://${root}`)
    const loaded = await waitForTab(launched.chrome, { address: `ipfs://${root}/`, title: TITLE }, 60_000)
    expect(loaded.ok, `the page loaded from the node: ${JSON.stringify(loaded.info)}`).toBe(true)
    await delay(ABSENCE_SETTLE_MS)
    expect(holder.connections()).toBe(0)
  } finally {
    await closeElectronApp(launched.app)
    listing.dispose()
    await node.close()
    await holder?.close()
  }
}, QA_TEST_TIMEOUT_MS)
