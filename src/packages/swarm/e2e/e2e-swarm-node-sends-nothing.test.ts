// What the report says of the Swarm node, and what a page can reach of it: the node's key, the calls it made for the chain and the transactions it tried to send are stated by the Swarm package's own
// section of the report (`packages.swarm`) as counts and fixed words, with no address, key or amount in it, and a page has no way to the port the node holds.
//
// That the node's wallet buys nothing is held by the unit tests of the package's own chain path: every transaction put to the gate is refused, each counted by its reason and never sent on
// (`integration/tests/node-broadcast-gate.test.ts`, `chain-use.test.ts`), the counts told to the browser's side as reports and stated without an address or an amount
// (`integration/tests/chain-report.test.ts`, `main/tests/report-section.test.ts`, and `main/tests/report-taken.test.ts` for the way through the host's door). No spec here drives a transaction through the node's page: the node asks for one only when it holds a funded wallet.
// The first test is on an ordinary build that has asked the node nothing; the second is on an ordinary build too.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/swarm/e2e/e2e-swarm-node-sends-nothing.test.ts
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { runPhase, shellWindowCount } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, launchElectron } from '../../../../test/support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS, launchShell } from '../../../../test/support/qa-helpers.js'
import { delay, findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, clickAddressBarRetrying, waitForAddressBarStable } from '../../../../test/support/e2e-helpers.js'
import { runCommand } from '../../../../test/support/auth-support.js'
import { openSettings } from '../../../../test/support/web3sites-kept-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface Section { apiPort?: string, key: string, plainLeft: boolean, chainCalls: Record<string, Record<string, number>>, broadcasts: { allowed: number, refused: Record<string, number> }, storage: { batch: string } }

/** What the report would say of the node now: the description changes so the preview, which main rebuilds after each change, is the one asked for. */
async function swarmNodeInReport (app: ElectronApplication, chrome: Page, description: string): Promise<{ section: Section | undefined, text: string }> {
  await runCommand(chrome, 'report.open')
  expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://report') && !w.isClosed()))).toBe(true)
  const page = app.windows().find((w) => w.url().startsWith('orivon://report') && !w.isClosed()) as Page
  await page.waitForSelector('#report-what')
  await page.fill('#report-what', description)
  let text = ''
  expect(await waitFor(async () => {
    text = await page.locator('#report-preview').textContent() ?? ''
    try { return (JSON.parse(text) as { description?: string }).description === description } catch { return false }
  })).toBe(true)
  const report = JSON.parse(text) as { diagnostics: { packages: { swarm?: Section } } }
  return { section: report.diagnostics.packages.swarm, text }
}

it('[app:swarm-node-sends-nothing] reports the Swarm node in the Swarm package\'s own section as counts and fixed words: no call counted and no transaction decided for a node nothing asked, and no address, key or amount in it', async () => {
  const { app, chrome } = await launchShell({ env: { ORIVON_TEST_PROVIDER_ANSWERS: 'off' } })
  try {
    await runPhase('the report of a node nothing has asked', async (check) => {
      const { section, text } = await swarmNodeInReport(app, chrome, 'What the Swarm node sent')
      // The section also states where the node's API port stands at the broker, in one closed word. Nothing has asked for the node, so its page has not taken the port yet (the second test below, which makes the page take it, reads `held`),
      // and no other integration holds it: `not-held` says only that, and not that no program outside the browser does.
      const { apiPort, ...rest }: Partial<Section> = section ?? {}
      check(`the section states that no integration's page holds the node's API port while nothing has asked for the node (${String(apiPort)})`, apiPort === 'not-held')
      check('the report holds a section of the Swarm package, with its key not asked for, no call counted and none of the node\'s transactions decided', JSON.stringify(rest) === JSON.stringify({ key: 'unused', plainLeft: false, chainCalls: {}, broadcasts: { allowed: 0, refused: {} }, storage: { batch: 'none' } }), JSON.stringify(rest))
      check('the diagnostics hold no key of the node outside `packages`', !('swarmNode' in (JSON.parse(text) as { diagnostics: object }).diagnostics))
      check('the report holds no address, key or amount of the node', !/0x[0-9a-fA-F]{40}/.test(JSON.stringify(section)) && !/password|secret|amount/i.test(JSON.stringify(section)))
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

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

it('[app:swarm-node-port-is-closed-to-pages] gives a page no way to the node\'s routes: its request to the port the Swarm node holds is cancelled before it connects', async () => {
  await runPhase('a page and the Swarm node\'s storage routes', async (check) => {
    const pageServer = createServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>storage fixture</title><body>page</body>') })
    const control = createServer((_request, response) => { response.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/plain' }).end('ok') })
    let app: ElectronApplication | undefined
    try {
      const pagePort = await listen(pageServer)
      const controlPort = await listen(control)
      const idlePort = await freePort()
      app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: { ORIVON_TEST_PROVIDER_ANSWERS: 'off' } })
      const running = app
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome, ADDRESS_BAR_STABLE_TIMEOUT_MS)
      const settings = await openSettings(app, chrome, '/web3')
      const servers = settings.locator('#row-web3-servers .value')
      let listed = ''
      await waitFor(async () => { listed = (await servers.textContent().catch(() => '')) ?? ''; return /Swarm node, on this computer: http:\/\/127\.0\.0\.1:\d+/.test(listed) }, 15_000)
      const nodePort = Number(/Swarm node, on this computer: http:\/\/127\.0\.0\.1:(\d+)/.exec(listed)?.[1])
      check(`Settings names the port the Swarm node holds (${String(nodePort)})`, Number.isInteger(nodePort))
      // The node is the Swarm package's page, which takes its port when it starts: the check is made on a port the node holds, never on one it has not taken yet.
      const held = await waitFor(async () => await portIsHeld(nodePort), 60_000)
      check('the Swarm node\'s page holds that port', held)
      // The report states the port as held by the node's own page once the page has taken it: the report reads the broker when it is rebuilt, so a new description asks again.
      let { section } = await swarmNodeInReport(app, chrome, 'Where the Swarm node stands')
      for (let ask = 1; section?.apiPort !== 'held' && ask <= 15; ask += 1) {
        await delay(2_000)
        ;({ section } = await swarmNodeInReport(app, chrome, `Where the Swarm node stands ${String(ask)}`))
      }
      check(`the report states the node's API port as held by the node's own page (${String(section?.apiPort)})`, section?.apiPort === 'held')

      await clickAddressBarRetrying(chrome, `http://127.0.0.1:${String(pagePort)}/`)
      check('a page is open in a tab', (await waitForTab(chrome, { title: 'storage fixture' })).ok)
      const view = findViewShowing(app, chrome, `http://127.0.0.1:${String(pagePort)}/`)
      if (view === undefined) throw new Error('no view shows the fixture page')
      // Why a request failed is read from the network log: a request the browser cancelled before it connected ends ERR_BLOCKED_BY_CLIENT, one that reached a port nothing holds ends in a refused connection.
      const cdp = await view.context().newCDPSession(view)
      await cdp.send('Network.enable')
      const urls = new Map<string, string>()
      const failures = new Map<string, string>()
      cdp.on('Network.requestWillBeSent', (event: { requestId: string, request: { url: string } }) => { urls.set(event.requestId, event.request.url) })
      cdp.on('Network.loadingFailed', (event: { requestId: string, errorText: string }) => { failures.set(urls.get(event.requestId) ?? event.requestId, event.errorText) })
      const attempt = async (url: string, method: string): Promise<'answered' | 'failed'> => await view.evaluate(async ([target, verb]: [string, string]) => {
        try {
          await fetch(target, { method: verb, mode: 'no-cors', cache: 'no-store' })
          return 'answered'
        } catch {
          return 'failed'
        }
      }, [url, method])
      const controlUrl = `http://127.0.0.1:${String(controlPort)}/page`
      const quoteUrl = `http://127.0.0.1:${String(nodePort)}/v0/storage/quote?depth=18&days=30`
      const buyUrl = `http://127.0.0.1:${String(nodePort)}/v0/storage/buy?depth=18&amountPerChunk=1&immutable=true`
      const buyByNameUrl = `http://localhost:${String(nodePort)}/v0/storage/buy?depth=18&amountPerChunk=1&immutable=true`
      const idleUrl = `http://127.0.0.1:${String(idlePort)}/v0/storage/quote`
      const toControl = await attempt(controlUrl, 'GET')
      const quote = await attempt(quoteUrl, 'GET')
      const buy = await attempt(buyUrl, 'POST')
      const buyByName = await attempt(buyByNameUrl, 'POST')
      const toIdle = await attempt(idleUrl, 'GET')
      await waitFor(() => [quoteUrl, buyUrl, buyByNameUrl, idleUrl].every((url) => failures.has(url)), 8_000)
      await cdp.detach()
      check(`the page reached the control server (${toControl}) and neither storage route of the node (${quote}, ${buy}, ${buyByName})`, toControl === 'answered' && quote === 'failed' && buy === 'failed' && buyByName === 'failed')
      const cancelled = (url: string): boolean => /ERR_BLOCKED_BY_CLIENT/.test(failures.get(url) ?? '')
      check(`each request to the node's port was cancelled by the browser before it connected (${JSON.stringify([...failures])})`, [quoteUrl, buyUrl, buyByNameUrl].every(cancelled))
      check(`a request to a port nothing holds is not cancelled but refused by the network (${toIdle}, ${failures.get(idleUrl) ?? 'no failure'}), so the check tells the two apart`, toIdle === 'failed' && failures.has(idleUrl) && !cancelled(idleUrl))
      check('a request to the control server was not cancelled', !failures.has(controlUrl))
    } finally {
      if (app !== undefined) await closeElectron(app)
      for (const server of [pageServer, control]) server.close()
    }
  })
}, QA_TEST_TIMEOUT_MS)
