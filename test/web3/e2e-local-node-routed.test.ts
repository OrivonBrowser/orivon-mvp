// With the whole browser on the person's own SOCKS5 tunnel, the real IPFS node starts anyway, through that tunnel: the shell opens an ipfs:// address, the verifier asks the
// node's page for it at the loopback port its declaration lists, the page runs the node, and every connection the node makes, to a peer or to the DNS-over-HTTPS endpoint
// that names one, arrives at the tunnel's fixture, signed in as the node's integration and by name. The fixture refuses all of it, so nothing real is reached, and the
// operating system shows the process that opens the node's sockets (the browser's own, which the page asks through the broker) holding none that leaves this computer.
// The node is an installed integration's page whose declaration names a node kind, so "Use tunnel to run network nodes" decides its route, and it is on here:
// direct-beside-the-tunnel has its own spec for the setting off. Skipped when the node's files were not fetched into resources/.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-local-node-routed.test.ts
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../support/launch-env.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { launchShell } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { CID, leaving, nodeSignIn, seedTunnel, socketsOf } from './local-node-route-support.js'

const fetched = existsSync(resolve('resources', 'ipfs-node', 'ipfs-node.js')) && existsSync(resolve('resources', 'ipfs-node', 'ipfs-node.json'))

describe.skipIf(!fetched)('the IPFS node while the whole browser and the nodes are on the tunnel', () => {
  let socks: Socks5Fixture
  let app: ElectronApplication
  let chrome: Page

  beforeAll(async () => {
    socks = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true })
    const launched = await launchShell({ env: REAL_IPFS_NODE, seedProfile: async (userDataDir) => { seedTunnel(userDataDir, socks.port, { nodes: true }) } })
    app = launched.app
    chrome = launched.chrome
  }, 180_000)

  afterAll(async () => {
    await app?.close().catch(() => {})
    await socks?.close()
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  it('[local-node-through-the-tunnel] starts when an ipfs:// address asks for it, and every connection it makes goes to the tunnel, signed in as its integration', async () => {
    await clickAddressBarRetrying(chrome, `ipfs://${CID}/`)
    const own = nodeSignIn(app)
    const nodeRequests = (): typeof socks.requests => socks.requests.filter((request) => request.userId === own)
    expect(await waitFor(() => nodeRequests().length >= 2, 120_000), `the node reached the tunnel as its integration: ${JSON.stringify(socks.requests.slice(0, 6))}`).toBe(true)
    expect(nodeRequests().every((request) => request.password !== undefined), 'every request signed in').toBe(true)
    expect(nodeRequests().some((request) => request.addressType === 'domain'), 'its names went to the tunnel unresolved, the DNS-over-HTTPS endpoint among them').toBe(true)
  }, 180_000)

  it.skipIf(process.platform !== 'linux')('[local-node-through-the-tunnel] opens no socket that leaves this computer while it runs', async () => {
    const pid = app.process().pid
    expect(pid, 'the browser runs').toBeDefined()
    expect(leaving(socketsOf(pid as number)), 'no socket that leaves this computer').toEqual([])
  }, 60_000)
})
