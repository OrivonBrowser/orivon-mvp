// A tunnel that is a page, measured end to end. The relay tunnel (test/apps/integrations/relay-tunnel/) provides its opener with
// `orivonIntegration.provideTunnel` and dials each target with its own sockets; the browser serves the tunnel on a loopback SOCKS5
// server with a password made for this run, and asks the host for one stream per connection. The target is a loopback echo server,
// which the relay reaches because its declaration holds a `tcp.connect` pattern naming that address and port; a local network address no pattern names is refused by the broker as ever.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-tunnel-bridge.test.ts
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import type { Server, Socket } from 'node:net'
import { afterAll, expect, it } from 'vitest'
import { SocksClient } from 'socks'
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { HostFacts } from '../../src/main/dev/dev-integration-install.js'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { relayTunnelSiteFiles } from '../apps/integrations/relay-tunnel/site.mjs'
import { seam } from './channel-support.js'

const SITE = 'relaytunnel.eth'
const ORIGIN = `https://${SITE}`
const RELAY = integrationPrincipal(ORIGIN, 'relay') ?? ''
const TEN_MIB = 10 * 1024 * 1024
const ALICE = 'a'.repeat(32)
const BOB = 'b'.repeat(32)
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 600_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Endpoint { readonly port: number, readonly secret: string }
interface Surface { readonly keys: string[], readonly netKeys: string[], readonly provideTunnel: string }
interface Asked { readonly host: string, readonly port: number, readonly isolation: string, readonly keys: string[] }

const hostCall = async <T>(app: ElectronApplication, name: string, argument?: unknown): Promise<T> => await seam<T>(app, 'call', RELAY, name, argument)

/** A server on loopback that answers every byte with the same bytes. */
async function startEcho (): Promise<{ readonly port: number, readonly close: () => Promise<void> }> {
  const held = new Set<Socket>()
  const server: Server = createServer((socket) => {
    held.add(socket)
    socket.once('close', () => { held.delete(socket) })
    socket.on('error', () => {})
    socket.pipe(socket)
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('the echo server has no port')
  return {
    port: address.port,
    close: async () => {
      for (const socket of held) socket.destroy()
      await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
    }
  }
}

async function through (endpoint: Endpoint, userName: string, destination: { host: string, port: number }, password = endpoint.secret): Promise<Socket> {
  const { socket } = await SocksClient.createConnection({
    proxy: { host: '127.0.0.1', port: endpoint.port, type: 5, userId: userName, password },
    command: 'connect',
    destination,
    timeout: 60_000
  })
  return socket
}

/** Sends `payload` through a new stream and reads the same number of bytes back; the digest and the count of what arrived. */
async function echoed (endpoint: Endpoint, userName: string, target: { host: string, port: number }, payload: Buffer): Promise<{ readonly sha: string, readonly bytes: number }> {
  const socket = await through(endpoint, userName, target)
  const hash = createHash('sha256')
  let bytes = 0
  try {
    await new Promise<void>((resolve, reject) => {
      socket.on('data', (data: Buffer) => {
        hash.update(data)
        bytes += data.length
        if (bytes >= payload.length) resolve()
      })
      socket.once('error', reject)
      socket.once('close', () => { reject(new Error(`the stream closed after ${String(bytes)} of ${String(payload.length)} bytes`)) })
      socket.write(payload)
    })
  } finally {
    socket.destroy()
  }
  return { sha: hash.digest('hex'), bytes }
}

const digest = (payload: Buffer): string => createHash('sha256').update(payload).digest('hex')
const closedWithin = async (socket: Socket, ms: number): Promise<boolean> => await new Promise<boolean>((resolve) => {
  if (socket.destroyed) { resolve(true); return }
  const timer = setTimeout(() => { resolve(false) }, ms)
  socket.once('close', () => { clearTimeout(timer); resolve(true) })
})

it('[tunnel-bridge] ten megabytes through a page tunnel arrive byte for byte, each identity is told its own token, a wrong password and the local network are refused, and a host that dies ends its streams', async () => {
  await runPhase('tunnel-bridge', async (check) => {
    const echo = await startEcho()
    const rig = await startRig({ v1: await withDeclaredTree(relayTunnelSiteFiles({ connect: [`127.0.0.1:${String(echo.port)}`] })) }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: ownedByPublisher(SITE) })
      await devGrant(app, grantRequest(ORIGIN, manifestOf('app.orivon.integrations.tunnel', 'Relay tunnel site')))
      const installed = await seam<{ outcome: string }>(app, 'install', `${ORIGIN}/`, ['relay'])
      check(`the tunnel is installed (${JSON.stringify(installed)})`, installed.outcome === 'installed')
      const started = await seam<{ ok: boolean }>(app, 'start', RELAY)
      check(`its host starts (${JSON.stringify(started)})`, started.ok)

      const surface = await hostCall<Surface>(app, 'probeSurface')
      check(`the host is handed provideTunnel and net (${JSON.stringify(surface)})`, surface.keys.join() === 'condition,limit,net,onForget,provide,provideTunnel,refusal,report,router,secrets,unavailable,unsent,use,version' && surface.provideTunnel === 'function')
      check('a second opener is refused', await hostCall<string | null>(app, 'probeProvideAgain') === 'invalid')

      const endpoint = await seam<Endpoint>(app, 'tunnelServer', RELAY)
      check(`the server listens on loopback with a secret of its own (${String(endpoint.port)})`, endpoint.port > 0 && /^[0-9a-f]{64}$/.test(endpoint.secret))
      const target = { host: '127.0.0.1', port: echo.port }

      const payload = randomBytes(TEN_MIB)
      const sent = await echoed(endpoint, ALICE, target, payload)
      check(`ten megabytes come back byte for byte (${String(sent.bytes)} bytes)`, sent.bytes === TEN_MIB && sent.sha === digest(payload))

      const small = randomBytes(1000)
      const again = await echoed(endpoint, ALICE, target, small)
      const other = await echoed(endpoint, BOB, target, small)
      check('a small stream of each identity is echoed too', again.sha === digest(small) && other.sha === digest(small))

      const asked = await hostCall<Asked[]>(app, 'probeTargets')
      const [first, second, third] = asked
      check(`the page was asked for the echo server, with a target and a token only (${JSON.stringify(asked[0])})`,
        asked.length === 3 && asked.every((entry) => entry.host === '127.0.0.1' && entry.port === echo.port && entry.keys.join() === 'host,isolation,port'))
      check('one identity gets the same token on every stream, another identity a different one',
        first !== undefined && second !== undefined && third !== undefined && first.isolation === second.isolation && first.isolation !== third.isolation)
      check('and a token names neither the sign-in nor an origin',
        asked.every((entry) => /^[0-9a-f]{32}$/.test(entry.isolation) && entry.isolation !== ALICE && entry.isolation !== BOB && !entry.isolation.includes(SITE)))

      const refusedPassword = await through(endpoint, ALICE, target, 'not the secret').then(() => 'connected', (error: unknown) => String(error))
      check(`a program that does not know the secret is not carried (${refusedPassword})`, refusedPassword !== 'connected')
      const refusedLan = await through(endpoint, ALICE, { host: '10.0.0.1', port: 80 }).then(() => 'connected', (error: unknown) => String(error))
      check(`the local network is refused by the broker, so no stream opens (${refusedLan})`, refusedLan !== 'connected')

      // A host that dies takes its streams with it in the same turn, and the next connection starts a new one.
      const held = await through(endpoint, ALICE, target)
      held.on('error', () => {})
      held.resume()
      const hosts = await seam<HostFacts[]>(app, 'hosts')
      const mine = hosts.find((host) => host.url.startsWith(ORIGIN))
      check(`the host's renderer is found (${JSON.stringify(hosts.map((host) => host.url))})`, mine !== undefined)
      if (mine !== undefined) process.kill(mine.pid, 'SIGKILL')
      check('the stream through it is closed when the host dies', await closedWithin(held, 20_000))
      let recovered = false
      for (let attempt = 0; attempt < 30 && !recovered; attempt++) {
        recovered = await echoed(endpoint, ALICE, target, small).then((result) => result.sha === digest(small), () => false)
        if (!recovered) await new Promise<void>((resolve) => { setTimeout(resolve, 1_000) })
      }
      check('and the next connection starts a new host and is carried', recovered)

      await seam(app, 'end', RELAY)
      const gone = await through(endpoint, ALICE, target).then(() => 'connected', (error: unknown) => String(error))
      check(`removing the tunnel stops its server (${gone})`, gone !== 'connected')
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS).catch(() => {})
      await rig.close()
      await echo.close()
    }
  })
}, TEST_TIMEOUT_MS)
