// What an app that runs a server of its own, or a peer, is told on a computer whose system names a proxy: `orivon.net`
// fails closed (security-model.md, T20), for a listener that only this computer reaches too, so the app can say why its
// page stays empty. `routed-app-keeps-its-loopback-listens` is the same app on a tunnel the person chose, where the loopback listener opens.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/app-behaviours/e2e-app-behind-system-proxy.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { appManifest, grantApp, pageCall, startAppServer } from './app-behaviour-support.js'
import type { AppServer } from './app-behaviour-support.js'
import type { Orivon } from '../../src/contracts/index.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { proxyEnvironment, startLoggingProxy, type LoggingProxy } from '../web3/system-proxy-support.js'

const RANGE = '47200-47300'

let app: ElectronApplication
let proxy: LoggingProxy
let server: AppServer
let view: Page

beforeAll(async () => {
  proxy = await startLoggingProxy()
  const launched = await launchShell({ env: proxyEnvironment(proxy.url) })
  app = launched.app
  server = await startAppServer()
  await grantApp(app, server.origin, appManifest('behind-system-proxy', {
    net: { tcp: { connect: ['*:*'], listen: { local: [RANGE], network: [RANGE] } }, udp: { bind: { network: [RANGE] } } }
  }), [
    { capability: 'tcp.connect', patterns: ['*:*'] },
    { capability: 'tcp.listen.local', patterns: [RANGE] },
    { capability: 'tcp.listen.network', patterns: [RANGE] },
    { capability: 'udp.bind.network', patterns: [RANGE] }
  ])
  view = await visit(app, launched.chrome, `${server.origin}/`)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await server.close()
  await proxy.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it.skipIf(process.platform !== 'linux')('[app:system-proxy-refuses-sockets-and-hides-addresses] behind a system proxy an app may listen neither on this computer nor on the network, bind no UDP port and open no connection, each refused as denied with the proxy named, and it is told no address of this computer', async () => {
  const told = await pageCall(server, view, async () => {
    const { net } = (globalThis as unknown as { orivon: Orivon }).orivon
    const refusal = async (call: Promise<unknown>): Promise<string> => await call.then(() => 'opened', (error: { code?: string, message?: string }) => `${String(error.code)}: ${String(error.message)}`)
    return {
      local: await refusal(net.listen({ port: 47200, scope: 'local' })),
      network: await refusal(net.listen({ port: 47201, scope: 'network' })),
      udp: await refusal(net.udpBind({ port: 47202, scope: 'network' })),
      connect: await refusal(net.connect({ host: '192.0.32.10', port: 80 })),
      addresses: await net.localAddresses()
    }
  })
  for (const call of ['local', 'network', 'udp', 'connect'] as const) expect(told[call], call).toMatch(/^denied: .*system proxy/)
  expect(told.addresses).toEqual([])
  expect(proxy.seen.filter((line) => line.includes('192.0.32.10')), 'the refused connection never reached the proxy').toEqual([])
}, QA_TEST_TIMEOUT_MS)
