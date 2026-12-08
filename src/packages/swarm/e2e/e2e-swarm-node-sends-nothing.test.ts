// What the browser's broadcast gate decides, and what a page can reach of the node: every transaction put through main's chain answerer and its gate, signed by
// a key the suite names as the node's wallet, is refused and counted by its reason in the report, with no address and no amount in it, and a page has no way
// to the port the node holds.
//
// The first test is on a test build that names the node's wallet and feeds main's gate, the only gate the report counts. The Swarm node that runs in its
// package's page is refused by the page's own gate (`integration/tests/chain-use.test.ts` holds that), whose counts the report does not read, so this test
// does not show a real node's transactions in the report. The second test is on an ordinary build.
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
import { findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, clickAddressBarRetrying, waitForAddressBarStable } from '../../../../test/support/e2e-helpers.js'
import { runCommand } from '../../../../test/support/auth-support.js'
import { openSettings } from '../../../../test/support/web3sites-kept-support.js'
import { NODE_ADDRESS, broadcast, transactions } from '../../../../test/support/swarm-storage-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const AMOUNT = 10n ** 12n

interface Block { broadcasts: { allowed: number, refused: Record<string, number> }, storage: { batch: string } }

/** What the report would say of the node now: the description changes so the preview, which main rebuilds after each change, is the one asked for. */
async function swarmNodeInReport (app: ElectronApplication, chrome: Page, description: string): Promise<{ block: Block, text: string }> {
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
  const report = JSON.parse(text) as { diagnostics: { swarmNode: Block } }
  return { block: report.diagnostics.swarmNode, text }
}

it('[app:swarm-node-sends-nothing] refuses every transaction put through main\'s gate as the node\'s, counts each by its reason, and reports them without an amount or an address', async () => {
  const { app, chrome } = await launchShell({ env: { ORIVON_TEST_ETH_FIXTURES: '{}', ORIVON_TEST_SWARM_STORAGE: JSON.stringify({ node: 'http://127.0.0.1:9', address: NODE_ADDRESS }) } })
  try {
    await runPhase('the node\'s broadcasts', async (check) => {
      const sent: Array<{ what: string, ok: boolean, failure: string | undefined }> = []
      const send = async (what: string, raw: Uint8Array): Promise<void> => { const result = await broadcast(app, raw); sent.push({ what, ok: result.ok, failure: result.failure }) }
      await send('approval', await transactions.approval(AMOUNT))
      await send('creation', await transactions.creation(AMOUNT, 18, 1))
      await send('second approval', await transactions.approval(AMOUNT, 2))
      await send('price change', await transactions.priceChange())
      await send('transfer', await transactions.transfer(`0x${'cd'.repeat(20)}`, 1n))
      await send('other contract', await transactions.elsewhere())
      await send('another key', await transactions.foreign(AMOUNT))
      check('the node tried seven transactions and each was refused', sent.length === 7 && sent.every((entry) => !entry.ok && entry.failure === 'denied'), JSON.stringify(sent))

      const { block, text } = await swarmNodeInReport(app, chrome, 'What the Swarm node sent')
      check('the report counts none passed, and each reason for the ones refused', block.broadcasts.allowed === 0 &&
        block.broadcasts.refused['no-purchase'] === 3 && block.broadcasts.refused['other-call'] === 2 &&
        block.broadcasts.refused['other-contract'] === 1 && block.broadcasts.refused['wrong-sender'] === 1, JSON.stringify(block.broadcasts))
      check('the report holds no address and no amount', !text.includes(NODE_ADDRESS.slice(2)) && !text.includes(AMOUNT.toString()))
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
      const state = settings.locator('#row-web3-swarm-node .value')
      let words = ''
      const held = await waitFor(async () => { words = (await state.textContent().catch(() => '')) ?? ''; return /Running/.test(words) && await portIsHeld(nodePort) }, 60_000)
      check(`the Swarm node's page holds that port (Settings says ${JSON.stringify(words.trim())})`, held)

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
