// The IPFS node beside the tunnel. The node is an installed integration's page, so it leaves by the route of the site that offers it and by no setting of its own:
//   - A person who sets the node's site to no tunnel while the whole browser is on one finds the node connecting directly: the shell opens an ipfs:// address, the node's
//     page holds its API port and runs the node, and not one of its connections reaches the tunnel's fixture, which refuses everything. The browser's own requests still go
//     to the tunnel (a tab's request to a name only the fixture maps proves the tunnel carries them).
//   - "Use tunnel to run network nodes" left off (its default) no longer takes the node outside the tunnel, as it took the node the browser used to run in a process of its
//     own: with the whole browser on the tunnel and the node's site left as it is, the node's connections arrive at the fixture as the node's integration.
// What a node outside the tunnel does on the network is bounded as the node it replaced was: it holds no datagram socket, and the one plain-DNS path it has is its own resolver's
// TCP connections to 1.1.1.1 and 1.0.0.1 for the names of its peers; every other lookup is the broker's, answered by the browser's resolver (e2e-local-node-lookups.test.ts says
// where). The browser's process opens the node's sockets, so the first test holds that process to both while the node dials. It reads the operating system's socket table, so it
// runs on Linux; the whole file is skipped when the node's files were not fetched into resources/.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-local-node-direct.test.ts
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { launchShell } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { CID, IPFS_NODE_ORIGIN, NODE_API_PORT, datagrams, dnsOutside, leaving, listensOn, nodeSignIn, seedTunnel, socketsOf } from './local-node-route-support.js'
import type { Socket } from './local-node-route-support.js'

const fetched = existsSync(resolve('resources', 'ipfs-node', 'ipfs-node.js')) && existsSync(resolve('resources', 'ipfs-node', 'ipfs-node.json'))
/** A name only the tunnel's fixture maps, asked at the port the fixture is told to expect: a tab that loads it went through the tunnel. */
const CONTROL = 'control.test'
const CONTROL_PORT = 8080

describe.skipIf(!fetched)('the IPFS node beside the tunnel', () => {
  let socks: Socks5Fixture | undefined
  let app: ElectronApplication | undefined
  let control: Server | undefined

  afterEach(async () => {
    await app?.close().catch(() => {})
    await socks?.close()
    control?.close()
    app = undefined
    socks = undefined
    control = undefined
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  /** The browser on the tunnel, with `direct` the origins set to no tunnel, and a tab opened at the control name. */
  async function launchOnTunnel (direct: readonly string[]): Promise<{ app: ElectronApplication, chrome: Page, socks: Socks5Fixture }> {
    const server = createServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>control</title><body>control</body>') })
    control = server
    await new Promise<void>((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done) })
    const controlPort = (server.address() as AddressInfo).port
    socks = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true, names: { [`${CONTROL}:${String(CONTROL_PORT)}`]: { host: '127.0.0.1', port: controlPort } } })
    const running = socks
    const launched = await launchShell({ seedProfile: async (userDataDir) => { seedTunnel(userDataDir, running.port, { nodes: false, direct }) } })
    app = launched.app
    return { ...launched, socks: running }
  }

  it.skipIf(process.platform !== 'linux')('[local-node-direct-beside-the-tunnel] with its site set to no tunnel, starts when an ipfs:// address asks for it, and none of its connections goes to the tunnel', async () => {
    const run = await launchOnTunnel([IPFS_NODE_ORIGIN])
    await clickAddressBarRetrying(run.chrome, `http://${CONTROL}:${String(CONTROL_PORT)}/`)
    expect(await waitFor(() => run.socks.requests.some((request) => request.destination === CONTROL), 60_000), `the browser's own request reached the tunnel: ${JSON.stringify(run.socks.requests.slice(0, 4))}`).toBe(true)

    await clickAddressBarRetrying(run.chrome, `ipfs://${CID}/`)
    const pid = run.app.process().pid as number
    expect(await waitFor(() => listensOn(socketsOf(pid), NODE_API_PORT), 120_000), 'the node\'s page holds its API port').toBe(true)
    // Long enough for a node that was going to dial through the tunnel to have done so.
    const leftDirectly: string[] = []
    const held: Socket[] = []
    for (let second = 0; second < 20; second += 1) {
      const sockets = socketsOf(pid)
      held.push(...sockets)
      for (const entry of leaving(sockets)) leftDirectly.push(`${entry.proto} ${entry.local} -> ${entry.peer}`)
      await delay(1000)
    }
    console.log(`what the browser's process held that leaves this computer, sampled each second for 20 s:\n${[...new Set(leftDirectly)].join('\n') || 'nothing'}`)
    const own = nodeSignIn(run.app)
    expect(run.socks.requests.filter((request) => request.userId === own), 'the node did not use the tunnel').toEqual([])
    expect(datagrams(held), 'the node holds no datagram socket').toEqual([])
    expect(dnsOutside(held), 'its port-53 connections go only to 1.1.1.1 and 1.0.0.1').toEqual([])
  }, 300_000)

  it('[local-node-follows-its-site] with the whole browser on the tunnel and "Use tunnel to run network nodes" off, the node\'s connections still arrive at the tunnel as its integration', async () => {
    const run = await launchOnTunnel([])
    await clickAddressBarRetrying(run.chrome, `ipfs://${CID}/`)
    const own = nodeSignIn(run.app)
    const nodeRequests = (): typeof run.socks.requests => run.socks.requests.filter((request) => request.userId === own)
    expect(await waitFor(() => nodeRequests().length >= 2, 120_000), `the node reached the tunnel as its integration: ${JSON.stringify(run.socks.requests.slice(0, 6))}`).toBe(true)
    expect(nodeRequests().every((request) => request.password !== undefined), 'every request signed in').toBe(true)
  }, 240_000)
})
