// A Swarm node the person runs may listen on every interface, not on 127.0.0.1 alone as the browser's own does, and then every address of this computer
// reaches it: 127.0.0.2 and the rest of 127.0.0.0/8, `::1`, `::`, a mapped spelling, `localhost.` and a name under `.localhost`. Here the fixture node
// listens on every interface and the person names it at 127.0.0.1. A page's request to the node's port at any of those hosts is cancelled before it
// connects, and the same page reaches another server on the same hosts, so the refusal is the gate's and not the system's. The browser's own requests
// to the node, which leave from the main process and not from a page, still answer.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/swarm/e2e/e2e-swarm-own-node-everywhere.test.ts
import { createServer, request as httpRequest } from 'node:http'
import type { Server } from 'node:http'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { clickAddressBarRetrying } from '../../../../test/support/e2e-helpers.js'
import { ABSENCE_SETTLE_MS, findViewShowing, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { openPackagePage } from '../../../../test/support/package-gui-support.js'
import { verifierListening } from '../../../../test/integrations/code-support.js'
import { listenOn, nameNode, OWN_TOKEN, startOwnBee } from '../../../../test/integrations/swarm-own-node-support.js'
import type { OwnBee } from '../../../../test/integrations/swarm-own-node-support.js'
import { startWorld } from '../../../../test/integrations/swarm-publish-support.js'
import type { World } from '../../../../test/integrations/swarm-publish-support.js'

/** Hosts that reach a listener on every interface of this computer, in the spellings a URL can carry. */
const HOSTS = ['127.0.0.2', '127.1.2.3', '[::1]', '[::]', '[::ffff:7f00:2]', '0.0.0.0', 'localhost.', 'sub.localhost']

/** The hosts a page is known to reach where the system delivers: the rest are cancelled or blocked by the page platform for reasons of their own. */
const PAGE_REACHES = ['127.0.0.2', '127.1.2.3', '[::1]']

/**
 * How long a page waits for a request before it counts as having no answer. A request the gate cancels fails at once; one to an address the system does not hold
 * on its loopback (macOS has only 127.0.0.1 and ::1) is not refused but waits for the connect to time out, which would take the whole test with it.
 */
const ATTEMPT_LIMIT_MS = 6_000

let app: ElectronApplication
let chrome: Page
let world: World
let bee: OwnBee

beforeAll(async () => {
  world = await startWorld()
  bee = await startOwnBee({ token: OWN_TOKEN, everywhere: true })
  // The run resolves nothing but 127.0.0.1; these hosts are let through so that a page's request to one of them is stopped by the gate or by nothing.
  const open = ['127.0.0.1', ...HOSTS.map((host) => host.replace(/^\[|\]$/g, ''))].map((host) => `EXCLUDE ${host}`).join(', ')
  const launched = await launchShell({ env: world.env, args: [`--host-resolver-rules=MAP * ~NOTFOUND, ${open}`] })
  app = launched.app
  chrome = launched.chrome
  expect(await verifierListening(app)).toBe(true)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all([world.close(), bee.close()])
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Whether a program of this computer, outside the browser, gets an answer from `port` at `host`. */
async function answersAt (host: string, port: number): Promise<boolean> {
  return await new Promise<boolean>((resolve) => {
    const asked = httpRequest({ host: host.replace(/^\[|\]$/g, ''), port, path: '/health', headers: { authorization: `Bearer ${OWN_TOKEN}` }, timeout: 3000 }, (response) => {
      response.resume()
      resolve(response.statusCode === 200)
    })
    asked.on('error', () => { resolve(false) })
    asked.on('timeout', () => { asked.destroy(); resolve(false) })
    asked.end()
  })
}

it('[app:swarm-own-node-closed-on-every-address-of-this-computer] cancels a page\'s request to the node\'s port at every address of this computer when the node listens on every interface, leaves the same hosts open for other ports, and still answers the browser itself', async () => {
  const settings = await openPackagePage(app, chrome, 'orivon.swarm')
  await settings.waitForSelector('#own-node-state')
  expect(await nameNode(settings, bee.origin, OWN_TOKEN)).toMatch(/answered as a Swarm node/)

  const pageServer: Server = createServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>own node everywhere fixture</title><body>page</body>') })
  const control: Server = createServer((_request, response) => { response.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/plain' }).end('ok') })
  try {
    const pagePort = await listenOn(pageServer)
    const controlPort = await listenOn(control, true)
    await clickAddressBarRetrying(chrome, `http://127.0.0.1:${String(pagePort)}/`)
    expect((await waitForTab(chrome, { title: 'own node everywhere fixture' })).ok).toBe(true)
    const view = findViewShowing(app, chrome, `http://127.0.0.1:${String(pagePort)}/`)
    if (view === undefined) throw new Error('no view shows the fixture page')
    const attempt = async (url: string): Promise<'answered' | 'failed' | 'no answer'> => await view.evaluate(async ({ target, limit }: { target: string, limit: number }) => {
      const controller = new AbortController()
      const timer = setTimeout(() => { controller.abort() }, limit)
      try {
        await fetch(target, { mode: 'no-cors', cache: 'no-store', signal: controller.signal })
        return 'answered'
      } catch {
        return controller.signal.aborted ? 'no answer' : 'failed'
      } finally {
        clearTimeout(timer)
      }
    }, { target: url, limit: ATTEMPT_LIMIT_MS })

    // Which of the hosts reach a listener on every interface from outside the browser: the page can be shown to be stopped only where the system would deliver.
    const delivered = (await Promise.all(HOSTS.map(async (host) => ({ host, node: await answersAt(host, bee.port), control: await answersAt(host, controlPort) })))).filter((each) => each.node && each.control).map((each) => each.host)
    expect(delivered).toContain(process.platform === 'darwin' ? '[::1]' : '127.0.0.2')

    const seenBefore = bee.seen.length
    // The node is asked at every host, delivered or not: the gate cancels the request before it connects, so each answers 'failed' at once, and a request the gate let through
    // to an address this system does not hold would end as 'no answer' and fail below. Another server is asked only where the system delivers, the only place its answer says anything.
    const compared = delivered.filter((each) => PAGE_REACHES.includes(each))
    const results: Record<string, { control?: string, node: string }> = {}
    for (const host of HOSTS) {
      results[host] = { node: await attempt(`http://${host}:${String(bee.port)}/health`) }
      if (compared.includes(host)) results[host].control = await attempt(`http://${host}:${String(controlPort)}/`)
    }
    await new Promise((resolve) => setTimeout(resolve, ABSENCE_SETTLE_MS))

    for (const host of HOSTS) expect(results[host]?.node, `the node at ${host}: ${JSON.stringify(results)}`).toBe('failed')
    for (const host of compared) expect(results[host]?.control, `another server at ${host}: ${JSON.stringify(results)}`).toBe('answered')
    expect(bee.seen.length).toBe(seenBefore)

    // The browser's own request to the node is not a page's: it leaves from the main process, and it still answers.
    const again = await openPackagePage(app, chrome, 'orivon.swarm')
    await again.waitForSelector('#own-node-state')
    expect(await nameNode(again, bee.origin)).toMatch(/answered as a Swarm node/)
    expect(bee.seen.slice(seenBefore).map((each) => each.headers.authorization)).toEqual([`Bearer ${OWN_TOKEN}`, `Bearer ${OWN_TOKEN}`])
  } finally {
    pageServer.close()
    control.close()
  }
}, QA_TEST_TIMEOUT_MS)
