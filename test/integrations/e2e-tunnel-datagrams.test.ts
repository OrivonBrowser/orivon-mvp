// Datagrams through a tunnel that is a page. The relay tunnel (test/apps/integrations/relay-tunnel/) gives an opener of datagram
// channels as well as of streams; a client of the loopback SOCKS5 server asks for a UDP association and the datagrams leave by the
// socket the page opened, and by nothing else. A tunnel that declares no `udp` refuses the association.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-tunnel-datagrams.test.ts
import { createSocket } from 'node:dgram'
import type { Socket as DgramSocket } from 'node:dgram'
import { afterAll, expect, it } from 'vitest'
import { SocksClient } from 'socks'
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { DATAGRAM_PORTS, relayTunnelSiteFiles } from '../apps/integrations/relay-tunnel/site.mjs'
import { seam } from './channel-support.js'

const SITE = 'datagramtunnel.eth'
const ORIGIN = `https://${SITE}`
const RELAY = integrationPrincipal(ORIGIN, 'relay') ?? ''
const ALICE = 'a'.repeat(32)
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 3 + APP_CLOSE_RACE_MS * 3 + 300_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Endpoint { readonly port: number, readonly secret: string }

/** A server on loopback that answers a datagram with its own bytes, and records where each one came from. */
async function startEcho (): Promise<{ readonly port: number, readonly from: number[], readonly close: () => void }> {
  const socket = createSocket('udp4')
  const from: number[] = []
  socket.on('message', (message, sender) => { from.push(sender.port); socket.send(message, sender.port, sender.address) })
  await new Promise<void>((resolve) => { socket.bind(0, '127.0.0.1', resolve) })
  return { port: socket.address().port, from, close: () => { socket.close() } }
}

/** A UDP association with the server: the client's own socket, and where to send. */
async function associate (endpoint: Endpoint): Promise<{ readonly udp: DgramSocket, readonly relayPort: number, readonly end: () => void }> {
  const udp = createSocket('udp4')
  await new Promise<void>((resolve) => { udp.bind(0, '127.0.0.1', resolve) })
  const client = new SocksClient({
    proxy: { host: '127.0.0.1', port: endpoint.port, type: 5, userId: ALICE, password: endpoint.secret },
    command: 'associate',
    destination: { host: '127.0.0.1', port: udp.address().port },
    timeout: 60_000
  })
  try {
    const { socket, remoteHost } = await new Promise<{ socket: { destroy: () => void }, remoteHost?: { port: number } }>((resolve, reject) => {
      client.once('established', resolve)
      client.once('error', reject)
      client.connect()
    })
    return { udp, relayPort: remoteHost?.port ?? 0, end: () => { socket.destroy(); udp.close() } }
  } catch (error) {
    udp.close()
    throw error
  }
}

/** The bytes that came back for `payload` sent to `port` through the association, or null when nothing did within `ms`. */
async function asked (association: Awaited<ReturnType<typeof associate>>, port: number, payload: string, ms: number): Promise<string | null> {
  const answer = new Promise<string | null>((resolve) => {
    const timer = setTimeout(() => { resolve(null) }, ms)
    association.udp.once('message', (message) => { clearTimeout(timer); resolve(SocksClient.parseUDPFrame(message).data.toString()) })
  })
  association.udp.send(SocksClient.createUDPFrame({ remoteHost: { host: '127.0.0.1', port }, data: Buffer.from(payload) }), association.relayPort, '127.0.0.1')
  return await answer
}

async function installed (app: ElectronApplication, check: (name: string, ok: boolean) => void): Promise<Endpoint> {
  await devGrant(app, grantRequest(ORIGIN, manifestOf('app.orivon.integrations.tunnel', 'Relay tunnel site')))
  const result = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['relay'])
  check(`the tunnel is installed (${JSON.stringify(result)})`, result.outcome === 'installed')
  const started = await seam<{ ok: boolean }>(app, 'start', RELAY)
  check(`its host starts (${JSON.stringify(started)})`, started.ok)
  return await seam<Endpoint>(app, 'tunnelServer', RELAY)
}

async function withTunnel (files: Record<string, string>, run: (app: ElectronApplication) => Promise<void>): Promise<void> {
  const rig = await startRig({ v1: await withDeclaredTree(files) }, {})
  let app: ElectronApplication | undefined
  try {
    app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: ownedByPublisher(SITE) })
    await run(app)
  } finally {
    if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS).catch(() => {})
    await rig.close()
  }
}

it('[app:tunnel-datagrams-through-a-page] a datagram sent through a page tunnel is answered, leaves by the page\'s own socket alone, and reaches nothing its declaration does not name', async () => {
  await runPhase('tunnel-datagrams', async (check) => {
    const echo = await startEcho()
    const unnamed = await startEcho()
    try {
      await withTunnel(relayTunnelSiteFiles({ datagrams: [`127.0.0.1:${String(echo.port)}`] }), async (app) => {
        const endpoint = await installed(app, check)
        const association = await associate(endpoint)
        try {
          const answer = await asked(association, echo.port, 'question', 30_000)
          check(`the datagram is answered (${String(answer)})`, answer === 'question')
          check(`it reached the far end from a port of the tunnel's page (${JSON.stringify(echo.from)})`, echo.from.length === 1 && echo.from.every((port) => port >= DATAGRAM_PORTS.first && port <= DATAGRAM_PORTS.last))
          const refused = await asked(association, unnamed.port, 'elsewhere', 3_000)
          check(`an address the tunnel may not send to gets nothing, by no other way (${String(refused)}, ${JSON.stringify(unnamed.from)})`, refused === null && unnamed.from.length === 0)
          const after = await asked(association, echo.port, 'again', 30_000)
          check(`the channel goes on after it (${String(after)})`, after === 'again')
        } finally {
          association.end()
        }
        const target = async (host: string): Promise<string> => await SocksClient.createConnection({
          proxy: { host: '127.0.0.1', port: endpoint.port, type: 5, userId: ALICE, password: endpoint.secret }, command: 'connect', destination: { host, port: 80 }, timeout: 60_000
        }).then(({ socket }) => { socket.destroy(); return 'connected' }, (error: unknown) => String(error))
        const missing = await target('nxdomain.relay.invalid')
        check(`a name the tunnel says does not exist is a host that cannot be reached (${missing})`, /HostUnreachable/.test(missing))
        const reset = await target('closed-door.relay.invalid')
        check(`a destination that said no is a failure (${reset})`, /- Failure/.test(reset))
      })
    } finally {
      echo.close()
      unnamed.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('[tunnel-datagrams] a tunnel that declares no udp refuses the association, and nothing leaves', async () => {
  await runPhase('tunnel-datagrams-none', async (check) => {
    const echo = await startEcho()
    try {
      await withTunnel(relayTunnelSiteFiles({ connect: [`127.0.0.1:${String(echo.port)}`] }), async (app) => {
        const endpoint = await installed(app, check)
        const refused = await associate(endpoint).then((association) => { association.end(); return 'associated' }, (error: unknown) => String(error))
        check(`the association is refused (${refused})`, refused !== 'associated')
        check(`and nothing reached the far end (${JSON.stringify(echo.from)})`, echo.from.length === 0)
      })
    } finally {
      echo.close()
    }
  })
}, TEST_TIMEOUT_MS)
