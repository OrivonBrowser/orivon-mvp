// A page can never reach a port a local node holds. The node keeps what it fetched, so a page that could time
// its answers would learn which sites this computer has opened. The node is an installed integration's page, so the port
// is the one its declaration lists, and the install grants the node that listener: a fixture node is listed (with the build's IPFS reader in its packet, which brings the node's row that Settings reads) whose page holds the port its declaration lists and relays each connection to a
// stand-in server on another port, the install's grant serves the node's host that port and refuses it the next one, and a page in a tab asks the node's port, and asks a control server
// beside it. Only the control answers; the stand-in, which anything that got through the node's port would reach, never sees the page. The same page, granted `tcp.connect` to every loopback port,
// asks through `orivon.net` as well: the broker holds the node's declared port against every principal but the node's own, so the control connects and the stand-in is never connected to.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, asPageScripts, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import type { Page } from 'playwright'
import { FIXTURE_NODE_PORT, connectAsPage, grantLoopbackReach, listFixtureIpfsNode, probeFixtureGrants } from '../integrations/ipfs-port-listing.js'

/** Where the page's own server returns the script `asPage` hands it. */
const AS_PAGE_SCRIPT = '__as-page-script.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 6 + APP_CLOSE_RACE_MS + 60_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const listen = async (server: Server): Promise<number> => {
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return (server.address() as AddressInfo).port
}

/** A server that records each request, and each connection made to it whether or not it sends one: a socket from `orivon.net` sends nothing. */
const answering = (seen: string[], connections: { count: number } = { count: 0 }): Server => {
  const server = createServer((request, response) => {
    seen.push(`${request.headers['sec-fetch-site'] ?? 'direct'} ${request.url ?? ''}`)
    response.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/plain' }).end('ok')
  })
  server.on('connection', () => { connections.count += 1 })
  return server
}

it('cancels a page\'s request to the port the IPFS node holds, and no other loopback request', async () => {
  await runPhase('local-node-port-gate', async (check) => {
    const scripts = asPageScripts()
    const pageServer = createServer((request, response) => {
      if ((request.url ?? '').startsWith(`/${AS_PAGE_SCRIPT}`)) {
        response.writeHead(200, { 'content-type': 'text/javascript' }).end(scripts.read(request.url))
        return
      }
      response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>port gate fixture</title><body>page</body>')
    })
    const controlSeen: string[] = []
    const control = answering(controlSeen)
    const standInSeen: string[] = []
    const standInConnections = { count: 0 }
    const standIn = answering(standInSeen, standInConnections)
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    let listing: Awaited<ReturnType<typeof listFixtureIpfsNode>> | undefined
    try {
      const pagePort = await listen(pageServer)
      const controlPort = await listen(control)
      listing = await listFixtureIpfsNode(FIXTURE_NODE_PORT, { standIn: await listen(standIn), reader: true })
      app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: listing.env })
      const running = app
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)

      await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/web3') })
      let settings: Page | undefined
      await waitFor(() => { settings = running.windows().find((w) => w.url().startsWith('orivon://settings')); return settings !== undefined })
      if (settings === undefined) throw new Error('Settings did not open')
      const servers = settings.locator('#row-web3-servers .value')
      let listed = ''
      await waitFor(async () => { listed = (await servers.textContent().catch(() => '')) ?? ''; return /IPFS node, on this computer: http:\/\/127\.0\.0\.1:\d+/.test(listed) }, 15_000)
      const nodePort = Number(/IPFS node, on this computer: http:\/\/127\.0\.0\.1:(\d+)/.exec(listed)?.[1])
      check(`Settings names the port the IPFS node holds (${String(nodePort)}), the one its declaration names`, nodePort === FIXTURE_NODE_PORT)
      const grants = await probeFixtureGrants(app, nodePort)
      check(`the install granted the node a listener at the port its declaration lists, which its page holds, and refused it the next (${JSON.stringify(grants)})`, grants.started && grants.listed.ok && !grants.unlisted.ok && grants.unlisted.code === 'denied')

      await clickAddressBarRetrying(chrome, `http://127.0.0.1:${String(pagePort)}/`)
      const shown = await waitForTab(chrome, { title: 'port gate fixture' })
      check('a page is open in a tab', shown.ok)
      const view = findViewShowing(app, chrome, `http://127.0.0.1:${String(pagePort)}/`)
      if (view === undefined) throw new Error('no view shows the fixture page')

      const attempt = async (url: string): Promise<'answered' | 'failed'> => await view.evaluate(async (target: string) => {
        try {
          await fetch(target, { mode: 'no-cors', cache: 'no-store' })
          return 'answered'
        } catch {
          return 'failed'
        }
      }, url)
      const toControl = await attempt(`http://127.0.0.1:${String(controlPort)}/page`)
      const toNode = await attempt(`http://127.0.0.1:${String(nodePort)}/health`)
      const toNodeByName = await attempt(`http://localhost:${String(nodePort)}/health`)
      check(`the page reached the control server (${toControl}) and not the node's port (${toNode}, ${toNodeByName})`, toControl === 'answered' && toNode === 'failed' && toNodeByName === 'failed')
      await new Promise((resolve) => setTimeout(resolve, 500))
      check(`the stand-in saw nothing from the page (${JSON.stringify(standInSeen)}), and the control saw the page (${JSON.stringify(controlSeen)})`, standInSeen.length === 0 && controlSeen.length > 0)

      // The same page holds the widest loopback grant a person can accept and asks through the broker: an ordinary loopback port is reached, the port the node's declaration lists is not,
      // by address or by name, and the stand-in is never connected to. Nothing here names the node: the port is the one its declaration lists.
      const pageOrigin = `http://127.0.0.1:${String(pagePort)}`
      await grantLoopbackReach(app, pageOrigin, ['127.0.0.1', 'localhost'])
      const scriptUrl = `${pageOrigin}/${AS_PAGE_SCRIPT}`
      const viaControl = await connectAsPage(view, scripts.set, scriptUrl, '127.0.0.1', controlPort)
      const viaNode = await connectAsPage(view, scripts.set, scriptUrl, '127.0.0.1', nodePort)
      const viaNodeByName = await connectAsPage(view, scripts.set, scriptUrl, 'localhost', nodePort)
      check(`orivon.net reached the control (${JSON.stringify(viaControl)}) and was refused the node's port by address (${JSON.stringify(viaNode)}) and not given it by name (${JSON.stringify(viaNodeByName)})`,
        viaControl.ok && !viaNode.ok && viaNode.code === 'denied' && !viaNodeByName.ok)
      await new Promise((resolve) => setTimeout(resolve, 500))
      check(`the stand-in behind the node's port was never connected to by the page's socket (${String(standInConnections.count)} connections)`, standInConnections.count === 0)
      expect(toControl === 'answered' && toNode === 'failed' && toNodeByName === 'failed' && standInSeen.length === 0 && viaControl.ok && !viaNode.ok && viaNode.code === 'denied' && !viaNodeByName.ok && standInConnections.count === 0).toBe(true)
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      listing?.dispose()
      for (const server of [pageServer, control, standIn]) server.close()
    }
  })
}, TEST_TIMEOUT_MS)
