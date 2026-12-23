// The IPFS node beside the tunnel. The node is an installed integration's page whose declaration names a node kind, so the person's "Use tunnel to run network nodes" decides where it
// leaves, as it decided the node the browser used to run in a process of its own, and no setting of the site that offers it does:
//   - With the whole browser on a tunnel and the setting left off (its default) the node connects directly: the shell opens an ipfs:// address, the node's page holds its API port
//     and runs the node, and not one of its connections reaches the tunnel's fixture, which refuses everything. The browser's own requests still go to the tunnel (a tab's request
//     to a name only the fixture maps proves the tunnel carries them).
//   - Turning the tunnel or the setting on or off while the node runs ends the connections it had, never the port it answers on.
//   - With the setting on, the same node's connections arrive at the fixture as the node's integration (e2e-local-node-routed.test.ts holds that case for every connection and socket).
// What a node outside the tunnel does on the network is bounded as the node it replaced was: it holds no datagram socket, and the one plain-DNS path it has is its own resolver's
// TCP connections to 1.1.1.1 and 1.0.0.1 for the names of its peers; every other lookup is the broker's, answered by the browser's resolver (e2e-local-node-lookups.test.ts says
// where). The browser's process opens the node's sockets, so the first test holds that process to both while the node dials. It reads the operating system's socket table, so it
// runs on Linux; the whole file is skipped when the node's files were not fetched into resources/.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-local-node-direct.test.ts
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startSocks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../../../../test/support/launch-env.mjs'
import { openSettings } from '../../../../test/support/web3sites-kept-support.js'
import { clickAddressBarRetrying } from '../../../../test/support/e2e-helpers.js'
import { launchShell } from '../../../../test/support/qa-helpers.js'
import { delay, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { CID, NODE_API_PORT, datagrams, dnsOutside, leaving, listensOn, nodeSignIn, seedTunnel, socketsOf } from '../../../../test/web3/local-node-route-support.js'
import type { Socket } from '../../../../test/web3/local-node-route-support.js'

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

  /** The browser on the tunnel, with `nodes` the person's "Use tunnel to run network nodes", and a tab opened at the control name. */
  async function launchOnTunnel (nodes: boolean): Promise<{ app: ElectronApplication, chrome: Page, socks: Socks5Fixture }> {
    const server = createServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>control</title><body>control</body>') })
    control = server
    await new Promise<void>((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done) })
    const controlPort = (server.address() as AddressInfo).port
    socks = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true, names: { [`${CONTROL}:${String(CONTROL_PORT)}`]: { host: '127.0.0.1', port: controlPort } } })
    const running = socks
    const launched = await launchShell({ env: REAL_IPFS_NODE, seedProfile: async (userDataDir) => { seedTunnel(userDataDir, running.port, { nodes }) } })
    app = launched.app
    return { ...launched, socks: running }
  }

  it.skipIf(process.platform !== 'linux')('[local-node-direct-beside-the-tunnel] with "Use tunnel to run network nodes" off, starts when an ipfs:// address asks for it, and none of its connections goes to the tunnel', async () => {
    const run = await launchOnTunnel(false)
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

  it.skipIf(process.platform !== 'linux')('[local-node-keeps-its-port] answers on its port whichever way the tunnel and "Use tunnel to run network nodes" are switched while it runs', async () => {
    const run = await launchOnTunnel(false)
    const pid = run.app.process().pid as number
    const listens = (): boolean => listensOn(socketsOf(pid), NODE_API_PORT)
    expect(await waitFor(listens, 120_000), 'the node\'s page holds its API port').toBe(true)
    const settings = await openSettings(run.app, run.chrome, '/tunnels')
    for (const [key, value] of [['network.tunnel.everywhere', false], ['network.tunnel.nodes', true], ['network.tunnel.nodes', false], ['network.tunnel.everywhere', true]] as const) {
      const answer = await settings.evaluate(async (change) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('settings', { type: 'set', ...change }), { key, value })
      expect(answer, `${key} is set`).toMatchObject({ ok: true })
      // A switch ends the sockets it moves within half a second.
      for (let check = 0; check < 10; check += 1) {
        await delay(200)
        expect(listens(), `the port stays held after ${key} is ${String(value)}`).toBe(true)
      }
    }
  }, 240_000)

  it('[local-node-follows-the-nodes-setting] with the whole browser on the tunnel and "Use tunnel to run network nodes" on, the node\'s connections arrive at the tunnel as its integration', async () => {
    const run = await launchOnTunnel(true)
    await clickAddressBarRetrying(run.chrome, `ipfs://${CID}/`)
    const own = nodeSignIn(run.app)
    const nodeRequests = (): typeof run.socks.requests => run.socks.requests.filter((request) => request.userId === own)
    expect(await waitFor(() => nodeRequests().length >= 2, 120_000), `the node reached the tunnel as its integration: ${JSON.stringify(run.socks.requests.slice(0, 6))}`).toBe(true)
    expect(nodeRequests().every((request) => request.password !== undefined), 'every request signed in').toBe(true)
  }, 240_000)
})
