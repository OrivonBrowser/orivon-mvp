// A page can never reach a port a local node holds, or one of the route fronts' (the name front's here). The node keeps what it fetched, so a page that could time
// its answers would learn which sites this computer has opened. The node is an installed integration's page, so the port
// is the one its declaration lists, and the install grants the node that listener: a fixture node is listed whose page holds the port its declaration lists and relays each connection to a
// stand-in server on another port, the install's grant serves the node's host that port and refuses it the next one, and a page in a tab asks the node's port, and asks a control server
// beside it. Only the control answers; the stand-in, which anything that got through the node's port would reach, never sees the page. The gate is the port's, so it holds whatever the method and
// the path: the routes a node serves for writing (an upload, a record signed by a key, a feed) are asked with POST, by address and by `localhost`, and the browser's network log says each was cancelled
// before it connected, where a request to a port nothing holds ends in a refused connection. The same page, granted `tcp.connect` to every loopback port,
// asks through `orivon.net` as well: the broker holds the node's declared port against every principal but the node's own, so the control connects and the stand-in is never connected to.
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, asPageScripts, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../support/e2e-helpers.js'
import { FIXTURE_NODE_PORT, connectAsPage, freeLoopbackPort, grantLoopbackReach, listFixtureNode, medianConnectTimes, probeFixtureGrants, readsAlike, timesAlike } from '../integrations/node-port-listing.js'
import { nameFrontPort } from './system-proxy-support.js'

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

it('[app:local-node-port-closed-to-pages-at-every-spelling] cancels a page\'s request to the port a local node\'s declaration lists, and no other loopback request', async () => {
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
    let listing: Awaited<ReturnType<typeof listFixtureNode>> | undefined
    try {
      const pagePort = await listen(pageServer)
      const controlPort = await listen(control)
      listing = await listFixtureNode(FIXTURE_NODE_PORT, { standIn: await listen(standIn) })
      app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: listing.env })
      const running = app
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)

      // The port the node's declaration lists, which its page holds: the grants below read it from the page itself.
      const nodePort = FIXTURE_NODE_PORT
      const grants = await probeFixtureGrants(app, nodePort)
      check(`the install granted the node a listener at the port its declaration lists, which its page holds, and refused it the next (${JSON.stringify(grants)})`, grants.started && grants.listed.ok && !grants.unlisted.ok && grants.unlisted.code === 'denied')

      await clickAddressBarRetrying(chrome, `http://127.0.0.1:${String(pagePort)}/`)
      const shown = await waitForTab(chrome, { title: 'port gate fixture' })
      check('a page is open in a tab', shown.ok)
      const view = findViewShowing(app, chrome, `http://127.0.0.1:${String(pagePort)}/`)
      if (view === undefined) throw new Error('no view shows the fixture page')

      // Why a request failed is read from the network log: a request the browser cancelled before it connected ends ERR_BLOCKED_BY_CLIENT, one that reached a port nothing holds ends in a refused connection.
      const cdp = await view.context().newCDPSession(view)
      await cdp.send('Network.enable')
      const urls = new Map<string, string>()
      const failures = new Map<string, string>()
      cdp.on('Network.requestWillBeSent', (event: { requestId: string, request: { url: string } }) => { urls.set(event.requestId, event.request.url) })
      cdp.on('Network.loadingFailed', (event: { requestId: string, errorText: string }) => { failures.set(urls.get(event.requestId) ?? event.requestId, event.errorText) })
      const attempt = async (url: string, method = 'GET'): Promise<'answered' | 'failed'> => await view.evaluate(async ([target, verb]: [string, string]) => {
        try {
          await fetch(target, { method: verb, mode: 'no-cors', cache: 'no-store', ...(verb === 'POST' ? { body: 'x' } : {}) })
          return 'answered'
        } catch {
          return 'failed'
        }
      }, [url, method])
      const toControl = await attempt(`http://127.0.0.1:${String(controlPort)}/page`)
      const toNode = await attempt(`http://127.0.0.1:${String(nodePort)}/health`)
      const toNodeByName = await attempt(`http://localhost:${String(nodePort)}/health`)
      check(`the page reached the control server (${toControl}) and not the node's port (${toNode}, ${toNodeByName})`, toControl === 'answered' && toNode === 'failed' && toNodeByName === 'failed')

      // The routes a node serves for writing are on the same port: each asked with POST, by address and by name, is cancelled before it connects, and a port nothing holds is refused by the network instead.
      const owner = 'ab'.repeat(20)
      const id = 'cd'.repeat(32)
      const routeUrls = {
        upload: `http://127.0.0.1:${String(nodePort)}/publish`,
        record: `http://127.0.0.1:${String(nodePort)}/records/${owner}/${id}?sig=${'00'.repeat(65)}`,
        feed: `http://127.0.0.1:${String(nodePort)}/feeds/${owner}/${id}?type=sequence`,
        byName: `http://localhost:${String(nodePort)}/publish`
      }
      const idleUrl = `http://127.0.0.1:${String(await freeLoopbackPort())}/publish`
      const routes = { upload: await attempt(routeUrls.upload, 'POST'), record: await attempt(routeUrls.record, 'POST'), feed: await attempt(routeUrls.feed, 'POST'), byName: await attempt(routeUrls.byName, 'POST') }
      const toIdle = await attempt(idleUrl, 'POST')
      // The name front is one of Orivon's route fronts: the broker's own-port check holds its port, so the gate cancels a page's request to it as well, by address and by name. A load through a front names the site, never the front's port.
      const frontPort = await nameFrontPort(app)
      const frontUrls = [`http://127.0.0.1:${String(frontPort)}/`, `http://localhost:${String(frontPort)}/`]
      const toFront = [await attempt(frontUrls[0]!), await attempt(frontUrls[1]!)]
      await waitFor(() => [...Object.values(routeUrls), idleUrl, ...frontUrls].every((url) => failures.has(url)), 8_000)
      await cdp.detach()
      const cancelled = (url: string): boolean => /ERR_BLOCKED_BY_CLIENT/.test(failures.get(url) ?? '')
      check(`no route of the node's port answered a POST (${JSON.stringify(routes)})`, Object.values(routes).every((answer) => answer === 'failed'))
      check(`every request to the node's port was cancelled by the browser before it connected (${JSON.stringify([...failures])})`, Object.values(routeUrls).every(cancelled))
      check(`a request to a port nothing holds is refused by the network and not cancelled (${toIdle}, ${failures.get(idleUrl) ?? 'no failure'}), so the check tells the two apart`, toIdle === 'failed' && failures.has(idleUrl) && !cancelled(idleUrl))
      check(`every request to the name front's port was cancelled by the browser before it connected, by address and by name (${JSON.stringify(toFront)}, ${JSON.stringify(frontUrls.map((url) => failures.get(url)))})`, toFront.every((answer) => answer === 'failed') && frontUrls.every(cancelled))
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
      // The refusal is a closed port's: the same grant, asked a port nothing holds, by the same spelling, answers in every field a page reads of it (the code, the words and the system's word), and
      // takes the time it takes, since a held port is dialled as a closed one is. So the refusal tells a page that reads the answers of `orivon.net` nothing of which ports are held.
      const idlePort = await freeLoopbackPort()
      const viaIdle = await connectAsPage(view, scripts.set, scriptUrl, '127.0.0.1', idlePort)
      const viaIdleByName = await connectAsPage(view, scripts.set, scriptUrl, 'localhost', idlePort)
      const alike = readsAlike(viaNode, viaIdle) && readsAlike(viaNodeByName, viaIdleByName)
      const heldTimes = await medianConnectTimes(view, scripts.set, scriptUrl, '127.0.0.1', nodePort, idlePort)
      const heldTimesByName = await medianConnectTimes(view, scripts.set, scriptUrl, 'localhost', nodePort, idlePort)
      const timed = timesAlike(heldTimes.first, heldTimes.second) && timesAlike(heldTimesByName.first, heldTimesByName.second)
      check(`the node's port takes the time a closed port takes to refuse: the median of twelve interleaved connects is ${heldTimes.first.toFixed(1)} ms against ${heldTimes.second.toFixed(1)} ms by address, and ${heldTimesByName.first.toFixed(1)} ms against ${heldTimesByName.second.toFixed(1)} ms by name`, timed)
      check(`orivon.net reached the control (${JSON.stringify(viaControl)}) and was refused the node's port by address (${JSON.stringify(viaNode)}) and by name (${JSON.stringify(viaNodeByName)}), as a port nothing holds is (${JSON.stringify(viaIdle)} by address, ${JSON.stringify(viaIdleByName)} by name)`,
        viaControl.ok && !viaNode.ok && viaNode.code === 'unreachable' && !viaNodeByName.ok && alike)
      await new Promise((resolve) => setTimeout(resolve, 500))
      check(`the stand-in behind the node's port was never connected to by the page's socket (${String(standInConnections.count)} connections)`, standInConnections.count === 0)
      expect(toControl === 'answered' && toNode === 'failed' && toNodeByName === 'failed' && Object.values(routes).every((answer) => answer === 'failed') && Object.values(routeUrls).every(cancelled) && toFront.every((answer) => answer === 'failed') && frontUrls.every(cancelled) && standInSeen.length === 0 && viaControl.ok && !viaNode.ok && viaNode.code === 'unreachable' && !viaNodeByName.ok && alike && timed && standInConnections.count === 0).toBe(true)
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      listing?.dispose()
      for (const server of [pageServer, control, standIn]) server.close()
    }
  })
}, TEST_TIMEOUT_MS)
