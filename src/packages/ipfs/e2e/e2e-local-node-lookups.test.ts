// Where the IPFS node's name lookups go, and what else of the node reaches the network. The node is the page of an installed integration, so a name it looks up is the broker's
// `orivonIntegration.net.lookup` for its principal, answered by Chromium's own resolver (the one the Secure DNS setting configures, `chromium-resolver.ts`) when the node is not on a
// route, and by the route when it is: never by this computer's system resolver, and never by a resolver of the node's own. Three things follow, each checked on the real node's page:
//   - A name only Chromium's resolver can answer (a host-resolver rule maps it) is answered to the node's principal, and the resolver is in the mode the person's setting names
//     (a profile that names Cloudflare only is "secure": the test build records every call that set it).
//   - The node's principal can bind no datagram socket and listen on nothing its declaration does not list, so the node holds no UDP socket and no listener beyond its API port.
//   - While the node's principal looks names up, the browser's process (which opens the node's sockets) holds no datagram socket and no port-53 connection: a lookup never leaves
//     that process as plain DNS. The node's own resolver, which asks 1.1.1.1 and 1.0.0.1 over TCP for the names of its peers, is the one plain-DNS path there is, and
//     e2e-local-node-direct.test.ts holds the node to it while it runs against the real network.
// Tests build launches force Secure DNS off unless a profile names a choice, so this one names Cloudflare. The sockets are read from the operating system's table, so that test runs
// on Linux; the whole file is skipped when the node's files were not fetched into resources/.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-local-node-lookups.test.ts
import { existsSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../../../../test/support/launch-env.mjs'
import { launchShell } from '../../../../test/support/qa-helpers.js'
import { seamOf } from '../../../../test/support/network-service-restart.js'
import { delay } from '../../../../test/support/smoke-helpers.mjs'
import { NODE_API_PORT } from '../node/declaration.js'
import { netCall, nodePageRuns } from '../../../../test/web3/ipfs-node-page-support.js'
import { datagrams, dnsOutside, socketsOf } from '../../../../test/web3/local-node-route-support.js'
import type { Socket } from '../../../../test/web3/local-node-route-support.js'

const fetched = existsSync(resolve('resources', 'ipfs-node', 'ipfs-node.js')) && existsSync(resolve('resources', 'ipfs-node', 'ipfs-node.json'))
/** A name only Chromium's resolver can answer: the launch maps it, and no DNS server has heard of it. */
const NAME = 'node-lookup.test'
/** A public address, which the broker lets a lookup answer; nothing is dialled at it. */
const MAPPED = '93.184.216.34'

describe.skipIf(!fetched)('the IPFS node\'s name lookups and sockets', () => {
  let app: ElectronApplication

  beforeAll(async () => {
    const launched = await launchShell({
      env: REAL_IPFS_NODE,
      args: [`--host-resolver-rules=MAP ${NAME} ${MAPPED}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`],
      seedProfile: async (userDataDir) => { writeFileSync(join(userDataDir, 'settings.json'), JSON.stringify({ version: 1, values: { 'privacy.secureDns': 'cloudflare' } })) }
    })
    app = launched.app
    expect(await nodePageRuns(app), 'the node\'s page runs').toBe(true)
  }, 180_000)

  afterAll(async () => {
    await app?.close().catch(() => {})
    expect(await assertNoElectronSurvivors()).toEqual([])
  })

  it('[local-node-lookups-follow-the-resolver-setting] answers a name only Chromium\'s resolver maps, which is in the mode the person\'s setting names, and a name nothing maps does not resolve', async () => {
    const mapped = await netCall(app, `lookup({ hostname: ${JSON.stringify(NAME)} })`)
    expect(mapped.ok, `the node's lookup of a name the browser's resolver maps was answered: ${JSON.stringify(mapped)}`).toBe(true)
    expect((mapped.value as Array<{ address: string }>).map((entry) => entry.address), 'by the address the browser\'s resolver maps it to, which this computer\'s resolver cannot know').toEqual([MAPPED])
    const unmapped = await netCall(app, `lookup({ hostname: ${JSON.stringify('node-unmapped.test')} })`)
    expect(unmapped.ok, `a name nothing maps did not resolve: ${JSON.stringify(unmapped)}`).toBe(false)
    const calls = (await seamOf(app)).resolverCalls
    expect(calls.at(-1), `the resolver the node's lookups ask is the person's choice, Cloudflare only: ${JSON.stringify(calls)}`).toMatchObject({ mode: 'secure', servers: 1 })
  }, 60_000)

  it('[local-node-no-datagram-socket] cannot bind a datagram socket, and listens on nothing its declaration does not list', async () => {
    for (const scope of ['local', 'network']) {
      const bound = await netCall(app, `udpBind({ port: 0, scope: '${scope}' })`)
      expect(bound, `a datagram socket at scope ${scope}`).toEqual({ ok: false, code: 'denied' })
    }
    const unlisted = await netCall(app, `listen({ port: ${String(NODE_API_PORT + 1)}, scope: 'local' })`)
    expect(unlisted, 'a listener at a port the declaration does not list').toEqual({ ok: false, code: 'denied' })
    const wider = await netCall(app, `listen({ port: ${String(NODE_API_PORT)}, scope: 'network' })`)
    expect(wider, 'a listener at a scope the declaration does not list').toEqual({ ok: false, code: 'denied' })
  }, 60_000)

  it.skipIf(process.platform !== 'linux')('[local-node-lookups-leave-no-plain-dns] holds no datagram socket and no port-53 connection in the process that opens its sockets while its principal looks names up', async () => {
    const pid = app.process().pid as number
    const held: Socket[] = []
    for (let round = 0; round < 12; round += 1) {
      await netCall(app, `lookup({ hostname: ${JSON.stringify(round % 2 === 0 ? NAME : `node-unmapped-${String(round)}.test`)} })`)
      held.push(...socketsOf(pid))
      await delay(500)
    }
    expect(datagrams(held), 'no datagram socket').toEqual([])
    expect(dnsOutside(held, []), 'no connection to port 53 of any address').toEqual([])
  }, 60_000)
})
