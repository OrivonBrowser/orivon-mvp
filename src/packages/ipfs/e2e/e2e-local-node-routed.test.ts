// With the whole browser on the person's own SOCKS5 tunnel, the real IPFS node starts anyway, through that tunnel: the shell opens an ipfs:// address, the verifier asks the
// node's page for it at the loopback port its declaration lists, the page runs the node, and every connection the node makes, to a peer, to one of its two plain-DNS resolvers (the
// names of its peers) and to the DNS-over-HTTPS endpoint it asks for a lookup service's name, arrives at the tunnel's fixture, signed in as the node's integration and by name. The fixture
// refuses all of it, so nothing real is reached, and the operating system shows the process that opens the node's sockets (the browser's own, which the page asks through the broker) holding
// none that leaves this computer.
// The node follows the package's lookup-service switch, in both positions: with it on (its default) the node asks its lookup services, whose names it resolves through the browser, so the
// fixture sees the DNS-over-HTTPS endpoint asked by name from the node by itself; with it off the node asks the IPFS network only and asks for no name of its own, until the person turns the
// switch on, when the node starts again on the new choice and its lookups reach the fixture.
// The node is an installed integration's page whose declaration names a node kind, so "Use tunnel to run network nodes" decides its route, and it is on here:
// direct-beside-the-tunnel has its own spec for the setting off. Skipped when the node's files were not fetched into resources/.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-local-node-routed.test.ts
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../../../../test/support/launch-env.mjs'
import { clickAddressBarRetrying } from '../../../../test/support/e2e-helpers.js'
import { launchShell } from '../../../../test/support/qa-helpers.js'
import { delay, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { DEFAULT_ENDPOINTS } from '../../../main/verifier/endpoints.js'
import { CID, NODE_RESOLVERS, leaving, nodeSignIn, seedTunnel, socketsOf } from '../../../../test/web3/local-node-route-support.js'
import { seedLookupSwitchOff, setLookupSwitch } from '../../../../test/web3/lookup-switch-support.js'

/** The name the node's page looks up for its lookup service. */
const LOOKED_UP = ['delegated-ipfs.dev', 'cid.contact']
/** The DNS-over-HTTPS endpoints a route with no name resolution of its own asks, by name. */
const DOH_HOSTS: readonly string[] = DEFAULT_ENDPOINTS.dnsOverHttps.map((endpoint) => new URL(endpoint).hostname)
/** How long a node that was going to ask for a name of its own is given, once it has reached the tunnel. */
const QUIET_MS = 30_000

const fetched = existsSync(resolve('resources', 'ipfs-node', 'ipfs-node.js')) && existsSync(resolve('resources', 'ipfs-node', 'ipfs-node.json'))

/** One browser on the tunnel with the node's page, and what the tunnel's fixture saw of the node alone. */
interface Run {
  readonly app: ElectronApplication
  readonly chrome: Page
  readonly socks: Socks5Fixture
  readonly nodeRequests: () => Socks5Fixture['requests']
}

/** The requests that ask a name of the tunnel: a DNS-over-HTTPS endpoint dialled by name, which carries the name asked inside its query. */
const namedLookups = (requests: Socks5Fixture['requests']): Socks5Fixture['requests'] => requests.filter((request) => request.addressType === 'domain' && DOH_HOSTS.includes(request.destination))

/** The node's own resolver: a connection to port 53 of one of the two addresses its declaration names. */
const resolverRequests = (requests: Socks5Fixture['requests']): Socks5Fixture['requests'] => requests.filter((request) => request.port === 53 && NODE_RESOLVERS.includes(request.destination))

describe.skipIf(!fetched)('the IPFS node while the whole browser and the nodes are on the tunnel', () => {
  let current: Run | undefined

  /** Launches the browser on the tunnel, the lookup-service switch as the person left it, and asks for an ipfs:// address, which makes the node run. */
  async function launch (switchOn: boolean): Promise<Run> {
    const socks = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true })
    const { app, chrome } = await launchShell({
      env: REAL_IPFS_NODE,
      seedProfile: async (userDataDir) => {
        seedTunnel(userDataDir, socks.port, { nodes: true })
        if (!switchOn) seedLookupSwitchOff(userDataDir)
      }
    })
    const own = nodeSignIn(app)
    const run: Run = { app, chrome, socks, nodeRequests: () => socks.requests.filter((request) => request.userId === own) }
    current = run
    await clickAddressBarRetrying(chrome, `ipfs://${CID}/`)
    expect(await waitFor(() => run.nodeRequests().length >= 2, 120_000), `the node reached the tunnel as its integration: ${JSON.stringify(socks.requests.slice(0, 6))}`).toBe(true)
    expect(run.nodeRequests().every((request) => request.password !== undefined), 'every request signed in').toBe(true)
    return run
  }

  const shown = (requests: Socks5Fixture['requests']): string => JSON.stringify(requests.map((request) => [request.addressType, request.destination, request.port]))

  async function close (): Promise<void> {
    await current?.app.close().catch(() => {})
    await current?.socks.close()
    current = undefined
    expect(await assertNoElectronSurvivors()).toEqual([])
  }

  describe('with the lookup-service switch on, as it starts', () => {
    beforeAll(async () => { await launch(true) }, 240_000)
    afterAll(close)

    it('[local-node-through-the-tunnel] starts when an ipfs:// address asks for it, and every connection it makes goes to the tunnel, signed in as its integration', async () => {
      const run = current as Run
      // Its lookup services are named, and a name is the browser's to resolve: it goes to the tunnel as a DNS-over-HTTPS endpoint dialled by name, asked by the node and not by this spec.
      expect(await waitFor(() => namedLookups(run.nodeRequests()).length > 0, 120_000), `its names went to the tunnel unresolved, the DNS-over-HTTPS endpoint among them: ${shown(run.nodeRequests())}`).toBe(true)
      expect(run.nodeRequests().every((request) => request.addressType !== 'domain' || !LOOKED_UP.includes(request.destination)), 'the name itself is never dialled: it travels inside the endpoint\'s query').toBe(true)
    }, 240_000)

    it('[local-node-through-the-tunnel] resolves the names of its peers by its own resolvers, which the tunnel carries like every other connection', async () => {
      const run = current as Run
      expect(await waitFor(() => resolverRequests(run.nodeRequests()).length > 0, 120_000), `a connection to port 53 of 1.1.1.1 or 1.0.0.1 reached the tunnel: ${shown(run.nodeRequests())}`).toBe(true)
      expect(run.nodeRequests().filter((request) => request.port === 53).every((request) => NODE_RESOLVERS.includes(request.destination)), `only its two resolvers are asked at port 53: ${shown(run.nodeRequests())}`).toBe(true)
    }, 240_000)

    it.skipIf(process.platform !== 'linux')('[local-node-through-the-tunnel] opens no socket that leaves this computer while it runs', async () => {
      const pid = (current as Run).app.process().pid
      expect(pid, 'the browser runs').toBeDefined()
      expect(leaving(socketsOf(pid as number)), 'no socket that leaves this computer').toEqual([])
    }, 60_000)
  })

  describe('with the lookup-service switch off', () => {
    beforeAll(async () => { await launch(false) }, 240_000)
    afterAll(close)

    it('[local-node-routing-follows-the-switch] asks the IPFS network only: it reaches the tunnel by its peers and its resolvers and asks for no name of its own, until the switch is turned on', async () => {
      const run = current as Run
      expect(await waitFor(() => resolverRequests(run.nodeRequests()).length > 0, 120_000), `a connection to port 53 of 1.1.1.1 or 1.0.0.1 reached the tunnel: ${shown(run.nodeRequests())}`).toBe(true)
      // Long enough for a node that was going to name a lookup service to have asked for it.
      await delay(QUIET_MS)
      expect(namedLookups(run.nodeRequests()), `no name went to the tunnel from the node: ${shown(run.nodeRequests())}`).toEqual([])
      expect(run.nodeRequests().filter((request) => request.addressType === 'domain'), 'it dialled no name').toEqual([])

      // The person turns the switch on: the node is stopped and started again with its lookup services, which it names once an address asks it to look for content, so the address is asked again
      // until the node, which starts again within a few seconds of the switch, has done so.
      await setLookupSwitch(run.app, run.chrome, true)
      const until = Date.now() + 120_000
      while (namedLookups(run.nodeRequests()).length === 0 && Date.now() < until) {
        await clickAddressBarRetrying(run.chrome, `ipfs://${CID}/`)
        await delay(10_000)
      }
      expect(namedLookups(run.nodeRequests()).length > 0, `the node asked its lookup services after the switch was turned on: ${shown(run.nodeRequests())}`).toBe(true)
      expect(run.nodeRequests().every((request) => request.addressType !== 'domain' || !LOOKED_UP.includes(request.destination)), 'the name itself is never dialled').toBe(true)
    }, 360_000)
  })
})
