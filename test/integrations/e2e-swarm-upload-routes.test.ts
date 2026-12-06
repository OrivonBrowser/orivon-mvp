// A page cannot reach the Swarm node's routes for uploading and for feeds: on an ordinary build, with the node the Swarm package runs as a page, its request to the
// port the node holds (`/bzz`, `/soc` and `/feeds`, by address or by `localhost`) is cancelled before it connects, while a request to another loopback server is
// answered. It has a file of its own: the node's page takes its port when it starts and holds it, so a spec that keeps another launch open (as the publishing
// spec keeps its test build) leaves this one a port already taken.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-swarm-upload-routes.test.ts
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { findViewShowing, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { openSettings } from '../support/web3sites-kept-support.js'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const listen = async (server: Server): Promise<number> => {
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return (server.address() as AddressInfo).port
}

/** Whether something holds `port` on the loopback address: a bind that fails with EADDRINUSE. A free port is bound and given back at once. */
async function portIsHeld (port: number): Promise<boolean> {
  return await new Promise<boolean>((resolve) => {
    const probe = createNetServer()
    probe.once('error', (error: NodeJS.ErrnoException) => { resolve(error.code === 'EADDRINUSE') })
    probe.listen(port, '127.0.0.1', () => { probe.close(() => { resolve(false) }) })
  })
}

/** A port nothing holds: bound, read and given back. */
async function freePort (): Promise<number> {
  const probe = createNetServer()
  await new Promise<void>((resolve) => { probe.listen(0, '127.0.0.1', resolve) })
  const { port } = probe.address() as AddressInfo
  await new Promise<void>((resolve) => { probe.close(() => { resolve() }) })
  return port
}

it('[app:swarm-node-upload-routes-are-closed-to-pages] gives a page no way to the node\'s upload routes: its request to the port the Swarm node holds is cancelled before it connects', async () => {
  const pageServer = createServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>publish fixture</title><body>page</body>') })
  const control = createServer((_request, response) => { response.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/plain' }).end('ok') })
  // The port the real Swarm node holds: a launch that names provider fixtures is a test build whose Swarm endpoints are the stand-ins it names, and lists none.
  const shell = await launchShell({ env: { ORIVON_TEST_PROVIDER_ANSWERS: 'off' } })
  try {
    const pagePort = await listen(pageServer)
    const controlPort = await listen(control)
    const idlePort = await freePort()
    const settings = await openSettings(shell.app, shell.chrome, '/web3')
    const servers = settings.locator('#row-web3-servers .value')
    let listed = ''
    await waitFor(async () => { listed = (await servers.textContent().catch(() => '')) ?? ''; return /Swarm node, on this computer: http:\/\/127\.0\.0\.1:\d+/.test(listed) }, 15_000)
    const nodePort = Number(/Swarm node, on this computer: http:\/\/127\.0\.0\.1:(\d+)/.exec(listed)?.[1])
    expect(Number.isInteger(nodePort)).toBe(true)
    // The node is the Swarm package's page, which takes its port when it starts: the check is made on a port the node holds, never on one it has not taken yet.
    const state = settings.locator('#row-web3-swarm-node .value')
    let words = ''
    const held = await waitFor(async () => { words = (await state.textContent().catch(() => '')) ?? ''; return /Running/.test(words) && await portIsHeld(nodePort) }, 60_000)
    expect(held, `the Swarm node's page holds port ${String(nodePort)} (Settings says ${JSON.stringify(words.trim())})`).toBe(true)

    await clickAddressBarRetrying(shell.chrome, `http://127.0.0.1:${String(pagePort)}/`)
    expect((await waitForTab(shell.chrome, { title: 'publish fixture' })).ok).toBe(true)
    const view = findViewShowing(shell.app, shell.chrome, `http://127.0.0.1:${String(pagePort)}/`)
    if (view === undefined) throw new Error('no view shows the fixture page')
    // Why a request failed is read from the network log: a request the browser cancelled before it connected ends ERR_BLOCKED_BY_CLIENT, one that reached a port nothing holds ends in a refused connection,
    // and one the node's page accepted would end by the page closing it. The node's page holds the port, so no stand-in can sit there to record what arrives.
    const cdp = await view.context().newCDPSession(view)
    await cdp.send('Network.enable')
    const urls = new Map<string, string>()
    const failures = new Map<string, string>()
    cdp.on('Network.requestWillBeSent', (event: { requestId: string, request: { url: string } }) => { urls.set(event.requestId, event.request.url) })
    cdp.on('Network.loadingFailed', (event: { requestId: string, errorText: string }) => { failures.set(urls.get(event.requestId) ?? event.requestId, event.errorText) })
    const attempt = async (url: string, method: string): Promise<'answered' | 'failed'> => await view.evaluate(async ([target, verb]: [string, string]) => {
      try {
        await fetch(target, { method: verb, mode: 'no-cors', cache: 'no-store', ...(verb === 'POST' ? { body: 'x' } : {}) })
        return 'answered'
      } catch {
        return 'failed'
      }
    }, [url, method])
    const owner = 'ab'.repeat(20)
    const id = 'cd'.repeat(32)
    const controlUrl = `http://127.0.0.1:${String(controlPort)}/page`
    const routeUrls = {
      bzz: `http://127.0.0.1:${String(nodePort)}/bzz`,
      soc: `http://127.0.0.1:${String(nodePort)}/soc/${owner}/${id}?sig=${'00'.repeat(65)}`,
      feeds: `http://127.0.0.1:${String(nodePort)}/feeds/${owner}/${id}?type=sequence`,
      byName: `http://localhost:${String(nodePort)}/bzz`
    }
    const idleUrl = `http://127.0.0.1:${String(idlePort)}/bzz`
    const toControl = await attempt(controlUrl, 'GET')
    const routes = {
      bzz: await attempt(routeUrls.bzz, 'POST'),
      soc: await attempt(routeUrls.soc, 'POST'),
      feeds: await attempt(routeUrls.feeds, 'POST'),
      byName: await attempt(routeUrls.byName, 'POST')
    }
    const toIdle = await attempt(idleUrl, 'POST')
    await waitFor(() => [...Object.values(routeUrls), idleUrl].every((url) => failures.has(url)), 8_000)
    await cdp.detach()
    expect(toControl).toBe('answered')
    expect(routes).toEqual({ bzz: 'failed', soc: 'failed', feeds: 'failed', byName: 'failed' })
    const cancelled = (url: string): boolean => /ERR_BLOCKED_BY_CLIENT/.test(failures.get(url) ?? '')
    expect(Object.values(routeUrls).filter((url) => !cancelled(url)), `every request to the node's port was cancelled by the browser before it connected (${JSON.stringify([...failures])})`).toEqual([])
    // A request to a port nothing holds is refused by the network, not cancelled: the check tells the two apart. A request to the control server was not cancelled.
    expect(toIdle).toBe('failed')
    expect(cancelled(idleUrl)).toBe(false)
    expect(failures.has(controlUrl)).toBe(false)
  } finally {
    await closeElectron(shell.app)
    for (const server of [pageServer, control]) server.close()
  }
}, QA_TEST_TIMEOUT_MS)
