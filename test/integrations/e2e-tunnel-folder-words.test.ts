// The words a tunnel's pages say. A tunnel loaded from a folder on this computer (test/apps/integrations/relay-tunnel/) fails its connections the way a developer's does, and
// a developer who loaded it for testing reads on Integrations > Tunnel (the row and its details) and Settings > Tunnels the same words the log has for an error the code threw, not
// only that the code failed; the words a code refused with are quoted as for any tunnel. Next to them, the tunnel that is only switched on is not the default tunnel and says so, and
// the Tunnel list's path draws what happens to a site with no tunnel of its own: no tunnel while nothing is sent through one, and a failing tunnel is not drawn as carrying.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-tunnel-folder-words.test.ts
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'node:net'
import type { Server, Socket } from 'node:net'
import { afterAll, expect, it } from 'vitest'
import { SocksClient } from 'socks'
import type { Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { ThirdPartyTunnelSeam } from '../../src/main/dev/dev-third-party-tunnel.js'
import { refusingRelayTunnelSiteFiles } from '../apps/integrations/relay-tunnel/refusing-site.mjs'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { runPhase } from '../support/e2e-helpers.js'
import { entryPath, openIntegrations } from '../support/integrations-page-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { answerQuestion, stubNativeDialogs } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { addButton, cardOf, openQuestion, openUnpacked, siteFolder, turnSwitch } from '../support/unpacked-support.js'
import { openSettings } from '../support/web3sites-kept-support.js'
import { seam } from './channel-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const FOLDER = 'folder-words-relay'
const NAME = 'Refusing relay'
const USER = 'a'.repeat(32)
const THROWN = 'the tunnel\'s code failed; the code said: "boom: relay.js line 12"'
const REFUSED = 'the tunnel\'s code refused a connection (unavailable): "the exit is full"'
const NO_TUNNEL = 'Path of a request: You open any site, no tunnel until you send a site through one.'

interface Endpoint { readonly port: number, readonly secret: string }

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

it('[tunnel-folder-words] a folder loaded for testing shows the words its code threw on the tunnel\'s pages, and the pages say what is a default and what is only switched on', async () => {
  const echo = await startEcho()
  const folder = siteFolder(FOLDER, refusingRelayTunnelSiteFiles({ connect: [`127.0.0.1:${String(echo.port)}`] }))
  const { app, chrome } = await launchShell()
  try {
    await runPhase('tunnel-folder-words', async (check) => {
      const RELAY = integrationPrincipal(folder.origin, 'relay') ?? ''
      const shoot = async (page: Page, name: string): Promise<void> => {
        const where = join(process.cwd(), 'qa-artifacts', 'latest', 'tunnel-folder-words')
        mkdirSync(where, { recursive: true })
        await page.screenshot({ path: join(where, `${name}.png`) }).catch(() => {})
      }
      const readRow = async (page: Page): Promise<string> => (await page.locator('.irow', { hasText: NAME }).first().locator('.row-health').textContent().catch(() => null)) ?? ''
      const rowSays = async (words: string): Promise<boolean> => {
        const page = await openIntegrations(app, chrome, '/type/tunnel')
        return await waitFor(async () => await readRow(page) === words, 30_000)
      }
      const detailsSay = async (words: string): Promise<boolean> => {
        const page = await openIntegrations(app, chrome, entryPath(`${folder.origin}#relay`))
        await page.waitForSelector('.entry-health .health-words')
        return await waitFor(async () => (await page.locator('.entry-health .health-words').textContent().catch(() => null)) === words, 30_000)
      }
      const pathSays = async (words: string, shot?: string): Promise<boolean> => {
        const page = await openIntegrations(app, chrome, '/type/tunnel')
        const said = await waitFor(async () => (await page.locator('.path-strip').first().getAttribute('aria-label').catch(() => null)) === words, 30_000)
        if (shot !== undefined) await shoot(page, shot)
        return said
      }
      const set = async (key: string, value: unknown): Promise<unknown> => {
        const settings = await openSettings(app, chrome, '/tunnels')
        return await settings.evaluate(async ([name, next]) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('settings', { type: 'set', key: name, value: next }), [key, value] as const)
      }
      const logged = (): string[] => mainOutput(app).split('\n').filter((line) => line.includes(`[integration-host] ${RELAY} tunnel connection to `))

      // The folder is loaded through the Unpacked view, and its tunnel is made the active one.
      await stubNativeDialogs(app, { open: [folder.path] })
      await turnSwitch(app, chrome, true)
      const page = await openUnpacked(app, chrome)
      await addButton(page).click()
      await openQuestion(app, page)
      await answerQuestion(app, 'Add to browser')
      check('the folder is loaded', await waitFor(async () => await cardOf(page, FOLDER).count() === 1, 60_000))
      const activated = await app.evaluate((_electron, principal) => (globalThis as unknown as { __orivonDevThirdPartyTunnel: ThirdPartyTunnelSeam }).__orivonDevThirdPartyTunnel.activate(principal as never), RELAY)
      check(`its tunnel is the active one (${JSON.stringify(activated)})`, activated.ok)
      const endpoint = await seam<Endpoint>(app, 'tunnelServer', RELAY)
      check('a connection to a port that listens is carried', await attempt(endpoint, 'ok.relay.test', echo.port) === 'carried' && await rowSays('Working'))

      // Nothing is sent through a tunnel: the path says so, though the tunnel is the one switched on.
      check('(1) with nothing sent through a tunnel the path says no tunnel', await pathSays(NO_TUNNEL))

      // Three errors the code threw: the pages say what it said.
      for (let i = 0; i < 3; i += 1) await attempt(endpoint, 'throw.relay.test', 80)
      check(`(2) the row says the code failed and what it said`, await rowSays(`Failing: ${THROWN}`))
      check('(2) the details say the same', await detailsSay(`Failing: ${THROWN}`))
      const settings = await openSettings(app, chrome, '/tunnels')
      await settings.waitForSelector('#row-route-kind select')
      const relayRow = settings.locator('.tunnel-row', { hasText: NAME })
      check('(2) Settings > Tunnels names the tunnel and the same words', await waitFor(async () => (await relayRow.locator('p.problem').textContent().catch(() => null)) === `Failing: ${THROWN}`, 30_000))
      const offers = await relayRow.locator('.tunnel-row-actions button', { hasText: 'Make default' }).count()
      check(`(2) and that it is listed, not the default tunnel, with no button to make it one (${String(offers)})`, offers === 0 && await relayRow.locator('.tunnel-default').count() === 0)
      await shoot(settings, 'settings-tunnels-failing')
      const thrown = logged().filter((line) => line.includes('the code said'))
      check(`(2) the log has the same words, once a minute for the three connections (${String(thrown.length)})`, thrown.length >= 1 && thrown.length < 3 && thrown.every((line) => line.endsWith(`failed (unreachable): ${THROWN}`)))

      // The words a code refused with are quoted, as they are for any tunnel.
      await attempt(endpoint, 'refuse.relay.test', 80)
      check('(3) a refusal with words is quoted on the row', await rowSays(`Failing: ${REFUSED}`))

      // The whole browser is sent through the tunnel that fails: the path does not draw it as carrying.
      const relayKey = await app.evaluate((_electron, principal) => (globalThis as unknown as { __orivonDevThirdPartyTunnel: ThirdPartyTunnelSeam }).__orivonDevThirdPartyTunnel.keyOf(principal as never), RELAY)
      check('(4) the default tunnel is made the installed one', JSON.stringify(await set('network.route.kind', relayKey)).includes('"ok":true'))
      check('(4) and the whole browser is sent through it', JSON.stringify(await set('network.tunnel.everywhere', true)).includes('"ok":true'))
      check('(4) the path says the tunnel is failing, not that it carries', await pathSays(`Path of a request: You open any site, ${NAME} is failing.`, 'integrations-tunnel-failing-path'))
    })
  } finally {
    await app.close().catch(() => {})
    folder.dispose()
    await echo.close()
  }
}, 8 * QA_TEST_TIMEOUT_MS)
