// A page host that asks the person's router for a port, measured. The page of a Bitcoin node site (test/apps/integrations/node-pages/btc/) calls
// `orivonIntegration.router` and `orivonIntegration.net.connect` with a `localPort`. The browser answers the first under the `tcp.router` grant the
// integration's own principal holds: a port its patterns cover is asked of the router, whose word is the answer (a test build has no router, and
// says `mapped`); every other port is refused before any router is asked. A port to dial from needs no grant.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-host-router.test.ts
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { btcNodeSiteFiles } from '../apps/integrations/node-pages/btc-site.mjs'
import { seam } from './channel-support.js'

const SITE = 'btcnode.eth'
const ORIGIN = `https://${SITE}`
const NODE = integrationPrincipal(ORIGIN, 'node') ?? ''
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 300_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Attempt { readonly ok: boolean, readonly code?: string, readonly value?: unknown }
interface Surface { readonly keys: string[], readonly routerKeys: string[] }

const hostCall = async <T>(app: ElectronApplication, name: string, argument?: unknown): Promise<T> => await seam<T>(app, 'call', NODE, name, argument)

/** A port of this computer nothing holds now. */
async function freePort (): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const { port } = server.address() as AddressInfo
  await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  return port
}

/** Installs the node of a site that declares `capabilities`, starts its host and hands `act` the running shell, which answers the router with `mapped`. */
async function withNode (phase: string, capabilities: Record<string, unknown>, act: (app: ElectronApplication, check: (what: string, ok: boolean) => void) => Promise<void>): Promise<void> {
  await runPhase(phase, async (check) => {
    const rig = await startRig({ v1: await withDeclaredTree(btcNodeSiteFiles({ esplora: 'http://127.0.0.1:9', capabilities })) }, {})
    try {
      const app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: ownedByPublisher(SITE), env: { ORIVON_TEST_ROUTER_MAPPING: 'mapped' } })
      try {
        await devGrant(app, grantRequest(ORIGIN, manifestOf('app.orivon.integrations.router', 'Bitcoin node site')))
        const installed = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['node'])
        if (installed.outcome !== 'installed') throw new Error(`the node was not installed: ${JSON.stringify(installed)}`)
        const started = await seam<{ ok: boolean }>(app, 'start', NODE)
        if (!started.ok) throw new Error(`the host did not start: ${JSON.stringify(started)}`)
        await act(app, check)
      } finally {
        await closeElectronApp(app, APP_CLOSE_RACE_MS)
      }
    } finally {
      await rig.close()
    }
  })
}

it('[app:integration-router-port-needs-its-grant] a page host asks its router for a port a held tcp.router pattern covers and is told the router\'s word; any other port is refused before a router is asked', async () => {
  await withNode('host-router-port', { net: { tcp: { connect: ['127.0.0.1:9'], router: ['49152-49200'] } } }, async (app, check) => {
    const surface = await hostCall<Surface>(app, 'probeSurface')
    check(`the page is handed router beside net, holding open and close (${JSON.stringify(surface)})`, surface.keys.includes('router') && surface.routerKeys.join() === 'close,open')
    const opened = await hostCall<Attempt>(app, 'probeRouter', { op: 'open', port: 49_160 })
    check(`a port inside the pattern is asked of the router, whose word comes back (${JSON.stringify(opened)})`, opened.ok && JSON.stringify(opened.value) === JSON.stringify({ state: 'mapped', port: 49_160 }))
    const again = await hostCall<Attempt>(app, 'probeRouter', { op: 'open', port: 49_160 })
    check(`asking for a port that is open answers the same (${JSON.stringify(again)})`, again.ok && JSON.stringify(again.value) === JSON.stringify({ state: 'mapped', port: 49_160 }))
    const closed = await hostCall<Attempt>(app, 'probeRouter', { op: 'close', port: 49_160 })
    check(`close lets it go (${JSON.stringify(closed)})`, closed.ok)
    const outside = await hostCall<Attempt>(app, 'probeRouter', { op: 'open', port: 50_000 })
    check(`a port outside the pattern is denied (${JSON.stringify(outside)})`, !outside.ok && outside.code === 'denied')
    const privileged = await hostCall<Attempt>(app, 'probeRouter', { op: 'open', port: 80 })
    check(`a privileged port is invalid, as is a port that is no whole number (${JSON.stringify(privileged)})`, !privileged.ok && privileged.code === 'invalid' && (await hostCall<Attempt>(app, 'probeRouter', { op: 'open', port: 1.5 })).code === 'invalid')
  })
  await withNode('host-router-no-grant', { net: { tcp: { connect: ['127.0.0.1:9'] } } }, async (app, check) => {
    const opened = await hostCall<Attempt>(app, 'probeRouter', { op: 'open', port: 49_160 })
    check(`a host whose declaration names no router port is denied (${JSON.stringify(opened)})`, !opened.ok && opened.code === 'denied')
  })
}, TEST_TIMEOUT_MS)

it('[app:integration-connect-from-a-local-port] a page host that names a local port dials from it with no grant for the port, as a site does', async () => {
  const listener = createServer((socket) => { arrived.push(socket.remotePort ?? 0); socket.on('error', () => {}) })
  const arrived: number[] = []
  await new Promise<void>((resolve) => { listener.listen(0, '127.0.0.1', resolve) })
  const { port } = listener.address() as AddressInfo
  const localPort = await freePort()
  try {
    await withNode('host-router-connect-local-port', { net: { tcp: { connect: [`127.0.0.1:${String(port)}`] } } }, async (app, check) => {
      await hostCall<Attempt>(app, 'probeNet', { kind: 'connect', host: '127.0.0.1', port, localPort })
      check(`the connection arrives from the port that was named (${JSON.stringify(arrived)}, ${String(localPort)})`, arrived.length === 1 && arrived[0] === localPort)
      const invalid = await hostCall<Attempt>(app, 'probeNet', { kind: 'connect', host: '127.0.0.1', port, localPort: 80 })
      check(`a local port that is privileged is invalid (${JSON.stringify(invalid)})`, !invalid.ok && invalid.code === 'invalid')
    })
  } finally {
    listener.close()
  }
}, TEST_TIMEOUT_MS)
