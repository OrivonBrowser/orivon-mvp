// A tunnel whose connections fail says why. The refusing relay (test/apps/integrations/relay-tunnel/) fails each connection the way a developer's tunnel does, by the host it
// is asked to open: it reaches for a local network address or this computer (which no integration may connect to), refuses with words, refuses with words that are not one clean line,
// throws an error with no code, or connects to a port nothing listens on. Three such connections in a row make the tunnel failing, and one that is carried makes it work again; each
// time Integrations > Tunnel (the row and its details), Settings > Tunnels and the log say the same reason, and the log has one line for each refused connection.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-tunnel-health.test.ts
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'node:net'
import type { Server, Socket } from 'node:net'
import { afterAll, expect, it } from 'vitest'
import { SocksClient } from 'socks'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { ThirdPartyTunnelSeam } from '../../src/main/dev/dev-third-party-tunnel.js'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { entryPath, openIntegrations } from '../support/integrations-page-support.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { devGrant, grantRequest, manifestOf, openSettings } from '../support/web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { refusingRelayTunnelSiteFiles } from '../apps/integrations/relay-tunnel/refusing-site.mjs'
import { seam } from './channel-support.js'

const SITE = 'refusingrelay.eth'
const ORIGIN = `https://${SITE}`
const RELAY = integrationPrincipal(ORIGIN, 'relay') ?? ''
const NAME = 'Refusing relay'
const USER = 'a'.repeat(32)
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 600_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Endpoint { readonly port: number, readonly secret: string }

const LAN = 'the tunnel\'s code tried to connect to a local network, and a tunnel reaches public addresses only'
const SELF = 'the tunnel\'s code tried to connect to this computer, and a tunnel reaches public addresses only'
const REFUSED = 'the tunnel\'s code refused a connection (unavailable): "the exit is full"'
const THROWN = 'the tunnel\'s code failed'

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
  return { port: address.port, close: async () => { for (const socket of held) socket.destroy(); await new Promise<void>((resolve) => { server.close(() => { resolve() }) }) } }
}

/** A port nothing listens on. */
async function closedPort (): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => { probe.listen(0, '127.0.0.1', resolve) })
  const address = probe.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  await new Promise<void>((resolve) => { probe.close(() => { resolve() }) })
  return address.port
}

/** One connection through the tunnel's server: `carried` when a stream opened (and is ended again), else the words of the failure. */
async function attempt (endpoint: Endpoint, host: string, port: number): Promise<string> {
  try {
    const { socket } = await SocksClient.createConnection({ proxy: { host: '127.0.0.1', port: endpoint.port, type: 5, userId: USER, password: endpoint.secret }, command: 'connect', destination: { host, port }, timeout: 60_000 })
    socket.destroy()
    return 'carried'
  } catch (error) {
    return String(error)
  }
}

it('[tunnel-health] a tunnel whose connections are refused is failing after three, in a row, and says why in Integrations, in Settings and in the log; a connection that is carried clears it', async () => {
  await runPhase('tunnel-health', async (check) => {
    const echo = await startEcho()
    const closed = await closedPort()
    const rig = await startRig({ v1: await withDeclaredTree(refusingRelayTunnelSiteFiles({ connect: [`127.0.0.1:${String(echo.port)}`, `127.0.0.1:${String(closed)}`] })) }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE]: 'v1' }, owners: ownedByPublisher(SITE) })
      const running = app
      const chrome = findChrome(running)
      await devGrant(running, grantRequest(ORIGIN, manifestOf('app.orivon.integrations.tunnel', 'Refusing relay tunnel site')))
      const installed = await seam<{ outcome: string }>(running, 'install', `${ORIGIN}/`, ['relay'])
      check(`the tunnel is installed (${JSON.stringify(installed)})`, installed.outcome === 'installed')
      const started = await seam<{ ok: boolean }>(running, 'start', RELAY)
      check(`its host starts (${JSON.stringify(started)})`, started.ok)
      const activated = await running.evaluate((_electron, principal) => (globalThis as unknown as { __orivonDevThirdPartyTunnel: ThirdPartyTunnelSeam }).__orivonDevThirdPartyTunnel.activate(principal as never), RELAY)
      check(`it is the active tunnel (${JSON.stringify(activated)})`, activated.ok)
      const endpoint = await seam<Endpoint>(running, 'tunnelServer', RELAY)

      /** The words of the tunnel's row on its type's page, which draws again as the health changes. */
      const readRow = async (page: Page): Promise<string> => (await page.locator('.irow', { hasText: NAME }).first().locator('.row-health').textContent().catch(() => null)) ?? ''
      const rowHealth = async (): Promise<string> => {
        const page = await openIntegrations(running, chrome, '/type/tunnel')
        await waitFor(async () => await readRow(page) !== '', 30_000)
        return await readRow(page)
      }
      const rowSays = async (words: string): Promise<boolean> => {
        const page = await openIntegrations(running, chrome, '/type/tunnel')
        return await waitFor(async () => await readRow(page) === words, 30_000)
      }
      const detailsSay = async (words: string): Promise<boolean> => {
        const page = await openIntegrations(running, chrome, entryPath(`${ORIGIN}#relay`))
        await page.waitForSelector('.entry-health .health-words')
        return await waitFor(async () => (await page.locator('.entry-health .health-words').textContent().catch(() => null)) === words, 30_000)
      }
      /** The pages as they were drawn, for reading: written beside the evidence a failed run leaves. */
      const shoot = async (page: Page, name: string): Promise<void> => {
        const folder = join(process.cwd(), 'qa-artifacts', 'latest', 'tunnel-health')
        mkdirSync(folder, { recursive: true })
        await page.screenshot({ path: join(folder, `${name}.png`) }).catch(() => {})
      }
      const settingsSay = async (shot?: string): Promise<string | null> => {
        const page = await openSettings(running, chrome, '/tunnels')
        await page.waitForSelector('#row-route-kind select')
        const note = page.locator('.tunnel-row', { hasText: NAME }).locator('p.problem')
        const found = await waitFor(async () => await note.count() > 0, 3_000)
        if (shot !== undefined) await shoot(page, shot)
        return found ? await note.textContent() : null
      }

      // One connection that is carried, and the row works.
      check('a connection to a port that listens is carried', await attempt(endpoint, 'ok.relay.test', echo.port) === 'carried')
      check('(1) the row says Working', await rowSays('Working'))

      // Two connections for a local network address: one refusal, and two, are not a failing tunnel.
      const first = await attempt(endpoint, 'lan.relay.test', 80)
      const second = await attempt(endpoint, 'lan.relay.test', 80)
      check(`(2) the first two refusals are refused at the client (${first.slice(0, 80)})`, first !== 'carried' && second !== 'carried')
      check('(2) the row still says Working, and Settings says nothing of a failure', await rowSays('Working') && await settingsSay() === null)

      // The third makes it failing.
      check('(3) the third is refused too', await attempt(endpoint, 'lan.relay.test', 80) !== 'carried')
      check(`(3) the row says Failing and why (${await rowHealth()})`, await rowSays(`Failing: ${LAN}`))
      check('(3) the details say the same', await detailsSay(`Failing: ${LAN}`))
      const note = await settingsSay('settings-tunnels-failing')
      const rows = await openIntegrations(running, chrome, '/type/tunnel')
      await shoot(rows, 'integrations-tunnel-failing')
      check(`(3) Settings > Tunnels names the tunnel and why (${String(note)})`, note === `Failing: ${LAN}`)

      // Another reason is told while it goes on failing.
      await attempt(endpoint, 'self.relay.test', 80)
      check(`(4) a connection for this computer changes the reason (${await rowHealth()})`, await rowSays(`Failing: ${SELF}`))
      await attempt(endpoint, 'refuse.relay.test', 80)
      check('(4) a relay that refuses with words shows them, quoted, with its code', await rowSays(`Failing: ${REFUSED}`))
      await attempt(endpoint, 'throw.relay.test', 80)
      check('(4) an error with no code is the code failing, and its words stay out of the page', await rowSays(`Failing: ${THROWN}`))
      await attempt(endpoint, 'hostile.relay.test', 80)
      const hostile = await rowHealth()
      check(`(4) words that are not one clean line are shown as one, cut (${hostile})`, hostile.startsWith('Failing: the tunnel\'s code refused a connection (unavailable): "line one line two x') && !/[\n‮]/.test(hostile) && hostile.length < 240)
      await attempt(endpoint, 'closed.relay.test', closed)
      check(`(4) a port nothing listens on is the code's refusal (${await rowHealth()})`, (await rowHealth()).startsWith('Failing: the tunnel\'s code refused a connection (unreachable)'))

      // The log says each reason of a minute once, naming the tunnel and the kind of what was asked for, never the host. A minute that ends in between says a reason again, so the reasons are counted.
      const lines = mainOutput(running).split('\n').filter((line) => line.includes(`[integration-host] ${RELAY} tunnel connection to `))
      const reasons = new Set(lines.map((line) => line.slice(line.indexOf('[integration-host]'))))
      check(`(5) one line for each of the five reasons of the eight refusals (${String(reasons.size)} in ${String(lines.length)} lines)`, reasons.size === 5 && lines.length < 8)
      check('(5) a line says the kind of what the browser was asked for and the tunnel\'s reason', lines.some((line) => line.includes(`tunnel connection to a name failed (unreachable): ${LAN}`)) && lines.some((line) => line.includes(`failed (unreachable): ${SELF}`)))
      // The relay is an installed integration, not a folder loaded for testing, so no line holds a word the relay's code gave (the throw's message, the words it refused with): the pages show them, the log does not.
      check('(5) the throw is the code failing, with none of its words', lines.some((line) => line.endsWith(`failed (unreachable): ${THROWN}`)))
      check('(5) the refusal with words is the code refusing, with its code and none of its words', lines.some((line) => line.endsWith('failed (unreachable): the tunnel\'s code refused a connection (unavailable)')))
      check('(5) no line holds a word the relay gave', !lines.some((line) => /boom|relay\.js|the exit is full|line one/.test(line)))
      check('(5) no line names a host the browser was asked for', !lines.some((line) => line.includes('relay.test')))

      // A connection that is carried clears it.
      check('(6) a carried connection clears the failure', await attempt(endpoint, 'ok.relay.test', echo.port) === 'carried' && await rowSays('Working'))
      check('(6) and Settings says nothing of a failure again', await settingsSay() === null)
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS).catch(() => {})
      await rig.close()
      await echo.close()
    }
  })
}, TEST_TIMEOUT_MS)
