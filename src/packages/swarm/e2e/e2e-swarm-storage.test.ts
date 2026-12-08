// Storage on Swarm, from the person's side and from the node's: the Swarm storage section of the Swarm package page shows the node's wallet and, while it is
// empty, what the wallet lacks; a price is asked of the node; the browser asks before anything is paid, and Cancel pays nothing; a confirmed
// purchase is sent to the node, and for as long as the node is paying for it the gate lets through that purchase's approval and creation and
// nothing else (a price change, a transfer, a call to another contract, a transaction another key signed, a second approval, and every
// transaction before and after the purchase are refused); the minute in which the network learns of the batch counts down and ends on a usable
// batch; and the report counts all of it without an address, an amount or a batch.
//
// The Swarm node is a stand-in (its API and the chain its wallet is read from are servers of this suite), because a purchase with the real
// node spends real xBZZ; the transactions the node would send go through the real chain answerer and the real gate, signed by a key the suite
// holds. The second test is on an ordinary build: a page cannot reach the node's storage routes.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/swarm/e2e/e2e-swarm-storage.test.ts
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { createServer as createNetServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { bzzWords, xdaiWords } from '../../../protocols/swarm-node/storage-plan.js'
import { runPhase, shellWindowCount } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, launchElectron } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, clickAddressBarRetrying, waitForAddressBarStable } from '../../../../test/support/e2e-helpers.js'
import { runCommand } from '../../../../test/support/auth-support.js'
import { openSettings } from '../../../../test/support/web3sites-kept-support.js'
import { NODE_ADDRESS, broadcast, launchStorageShell, openStorage, perChunk, planCost, startFixtures, transactions } from '../../../../test/support/swarm-storage-support.js'
import type { StorageFixtures } from '../../../../test/support/swarm-storage-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const DEPTH = 18
const DAYS = 30

interface Block { broadcasts: { allowed: number, refused: Record<string, number> }, storage: { purchases: Record<string, number>, batch: string } }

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

const words = async (page: Page, selector: string): Promise<string> => (await page.locator(selector).first().textContent({ timeout: 5_000 }).catch(() => null)) ?? ''

async function ended (page: Page): Promise<void> {
  expect(await waitFor(async () => await page.locator('#storage-quote').isEnabled(), 30_000)).toBe(true)
}

it('[app:swarm-node-pays-only-for-a-purchase-the-person-confirmed] shows the wallet, prices a size, asks before paying, lets through the confirmed purchase and nothing else, and reports it without an amount or an address', async () => {
  const fixtures: StorageFixtures = await startFixtures()
  const { app, chrome } = await launchStorageShell(fixtures)
  try {
    await stubNativeDialogs(app)
    await runPhase('storage on Swarm', async (check) => {
      const plan = planCost(DAYS, DEPTH)
      const settings = await openStorage(app, chrome)

      const before = await broadcast(app, await transactions.approval(plan))
      check('a transaction the node sends before any purchase is refused', before.ok === false && before.failure === 'denied', JSON.stringify(before))

      check('the wallet shows the node\'s address', await waitFor(async () => (await words(settings, '#row-swarm-storage-wallet .wallet-address')) === NODE_ADDRESS), await words(settings, '#row-swarm-storage-wallet .wallet-address'))
      check('an empty wallet reads as empty', await waitFor(async () => (await words(settings, '.storage-balance')) === '0 xDAI for fees, and 0 xBZZ for storage'), await words(settings, '.storage-balance'))

      await settings.click('#storage-quote')
      await ended(settings)
      const quoteWords = await words(settings, '#storage-quote-words')
      check('a price is shown with what it buys', quoteWords.includes(`for ${String(DAYS)} days costs ${bzzWords(plan)}`) && quoteWords.includes(xdaiWords(15_000_000_000_000_000n)), quoteWords)
      check('an empty wallet is told what it lacks, and Buy is not offered', (await words(settings, '.problem[role="status"]')).startsWith('The wallet needs') && await settings.locator('#storage-buy').isDisabled())
      check('the node was asked for the depth and days chosen', fixtures.requests.includes(`GET /v0/storage/quote?depth=${String(DEPTH)}&days=${String(DAYS)}`), fixtures.requests.join('; '))

      fixtures.wallet.xdai = 10n ** 17n
      fixtures.wallet.xbzz = 10n ** 16n
      await settings.getByRole('button', { name: 'Check the balance' }).click()
      check('a funded wallet shows its balance', await waitFor(async () => (await words(settings, '.storage-balance')) === '0.1 xDAI for fees, and 1 xBZZ for storage'), await words(settings, '.storage-balance'))
      await settings.click('#storage-quote')
      await ended(settings)
      check('Buy is offered once the wallet can pay', await waitFor(async () => await settings.locator('#storage-buy').isEnabled()))

      await settings.click('#storage-buy')
      const question = await waitQuestion(app)
      const said = await readQuestion(question)
      check('the browser asks, naming the size, the time, the cost and the wallet', said.facts.length === 4 && said.facts[1] === `Lasts: ${String(DAYS)} days` && said.facts[2]?.startsWith(`Cost: ${bzzWords(plan)}`) === true && said.facts[3] === `Paid from: ${NODE_ADDRESS}`, JSON.stringify(said.facts))
      check('it says the payment cannot be taken back', said.message.includes('cannot be refunded or cancelled'), said.message)
      check('Cancel is the way out', [...said.buttons].sort().join() === 'Buy storage,Cancel', said.buttons.join())
      await answerQuestion(app, 'Cancel')
      await ended(settings)
      check('Cancel buys nothing', !fixtures.requests.some((request) => request.startsWith('POST')) && (await broadcast(app, await transactions.approval(plan, 1))).failure === 'denied')

      const during: Array<{ what: string, failure: string | undefined, ok: boolean }> = []
      fixtures.onBuy = async () => {
        const send = async (what: string, raw: Uint8Array): Promise<void> => { const result = await broadcast(app, raw); during.push({ what, failure: result.failure, ok: result.ok }) }
        await send('approval', await transactions.approval(plan, 2))
        await send('creation', await transactions.creation(perChunk(DAYS), DEPTH, 3))
        await send('second approval', await transactions.approval(plan, 4))
        await send('price change', await transactions.priceChange())
        await send('transfer', await transactions.transfer(`0x${'cd'.repeat(20)}`, 1n))
        await send('other contract', await transactions.elsewhere())
        await send('another key', await transactions.foreign(plan))
      }
      await settings.click('#storage-buy')
      await answerQuestion(app, 'Buy storage')
      check('the purchase is sent to the node with what the quote said', await waitFor(() => fixtures.requests.includes(`POST /v0/storage/buy?depth=${String(DEPTH)}&amountPerChunk=${perChunk(DAYS).toString()}&immutable=true`)), fixtures.requests.join('; '))
      check('the node tried seven transactions while the purchase ran', await waitFor(() => during.length === 7, 30_000), JSON.stringify(during))
      check('the confirmed purchase\'s transactions are let through, once each', ['approval', 'creation'].every((what) => {
        const entry = during.find((candidate) => candidate.what === what)
        return entry !== undefined && entry.failure !== 'denied'
      }), JSON.stringify(during))
      const refused = during.filter((entry) => !['approval', 'creation'].includes(entry.what))
      check('everything else the node tries meanwhile is refused', refused.length === 5 && refused.every((entry) => entry.failure === 'denied'), JSON.stringify(refused))

      check('the sheet counts down the minute in which the network learns of the batch', await waitFor(async () => (await words(settings, '.storage-wait')).includes('left'), 20_000), await words(settings, '.storage-wait'))
      check('the batch is listed as waiting', (await words(settings, '#storage-batches .storage-state')).startsWith('Bought. The network needs a minute'), await words(settings, '#storage-batches .storage-state'))
      const after = await broadcast(app, await transactions.approval(plan, 5))
      check('the purchase ended, so the node can send nothing more', after.failure === 'denied', JSON.stringify(after))

      fixtures.stamps.splice(0, fixtures.stamps.length, { usable: true, propagating: false, exists: true, depth: DEPTH, utilization: 0, batchTTL: DAYS * 86_400 })
      check('the batch is listed as usable once the node says so, with what it holds and how long it lasts', await waitFor(async () => (await words(settings, '#storage-batches .storage-state')) === 'Ready to upload to.', 30_000), await words(settings, '#storage-batches'))
      check('the countdown has ended', await settings.locator('.storage-wait').count() === 0)
      check('the batch says what it holds and how long it lasts', /Holds about [\d.]+ [KMG]B\. 0% of its fullest part used\. 30 days left\./.test(await words(settings, '#storage-batches .muted')), await words(settings, '#storage-batches .muted'))

      const { block, text } = await swarmNodeInReport(app, chrome, 'Storage on Swarm')
      check('the report counts the broadcasts that passed and each reason for the ones refused', block.broadcasts.allowed === 2 &&
        block.broadcasts.refused['no-purchase'] === 3 && block.broadcasts.refused['already-used'] === 1 && block.broadcasts.refused['other-call'] === 2 &&
        block.broadcasts.refused['other-contract'] === 1 && block.broadcasts.refused['wrong-sender'] === 1, JSON.stringify(block.broadcasts))
      check('the report counts the purchases by how they ended, and the batch in fixed words', block.storage.purchases['bought'] === 1 && block.storage.purchases['declined'] === 1 && block.storage.batch === 'usable', JSON.stringify(block.storage))
      check('the report holds no address, no amount and no batch', !text.includes(NODE_ADDRESS.slice(2)) && !text.includes(perChunk(DAYS).toString()) && !text.includes(plan.toString()) && !text.includes('abababab'))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    })
  } finally {
    await closeElectron(app)
    await fixtures.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('[app:swarm-node-refuses-a-price-that-does-not-add-up] refuses a quote whose price is not what its depth and amount per chunk come to, or whose depth or days are not the ones asked, before the person is asked and before anything is paid', async () => {
  const fixtures: StorageFixtures = await startFixtures()
  const { app, chrome } = await launchStorageShell(fixtures)
  try {
    await stubNativeDialogs(app)
    await runPhase('a steered quote', async (check) => {
      const plan = planCost(DAYS, DEPTH)
      fixtures.wallet.xdai = 10n ** 17n
      fixtures.wallet.xbzz = 10n ** 16n
      const settings = await openStorage(app, chrome)
      await settings.getByRole('button', { name: 'Check the balance' }).click()
      check('a funded wallet shows its balance', await waitFor(async () => (await words(settings, '.storage-balance')) === '0.1 xDAI for fees, and 1 xBZZ for storage'), await words(settings, '.storage-balance'))
      await settings.click('#storage-quote')
      await ended(settings)
      check('an honest quote is shown and Buy is offered', await waitFor(async () => await settings.locator('#storage-buy').isEnabled()) && (await words(settings, '#storage-quote-words')).includes(`costs ${bzzWords(plan)}`))

      // The node now steers: a small price for a deep batch, a deeper batch than the size chosen, and more days than asked.
      const steered: Array<[string, (quote: Record<string, unknown>) => Record<string, unknown>]> = [
        ['a price below what the amount per chunk comes to', (quote) => ({ ...quote, planCostPlur: '1' })],
        ['a price above what the amount per chunk comes to', (quote) => ({ ...quote, planCostPlur: (plan + 1n).toString() })],
        ['a deeper batch than the size chosen', (quote) => ({ ...quote, depth: DEPTH + 4, planCostPlur: (BigInt(quote['amountPerChunk'] as string) << BigInt(DEPTH + 4)).toString() })],
        ['more days than asked', (quote) => ({ ...quote, days: DAYS + 1 })]
      ]
      let refused = 0
      for (const [what, reshape] of steered) {
        fixtures.reshapeQuote = reshape
        await settings.click('#storage-buy')
        const problem = await waitFor(async () => (await words(settings, '#storage-problem')).includes('does not add up'), 30_000)
        await ended(settings)
        refused += problem ? 1 : 0
        check(`${what} is refused in words that say the price does not add up`, problem, await words(settings, '#storage-problem'))
        check(`${what} raised no question`, await questionGone(app))
      }
      check('every steered quote was refused', refused === steered.length)
      check('nothing was sent to buy', !fixtures.requests.some((request) => request.startsWith('POST')), fixtures.requests.join('; '))
      const during = await broadcast(app, await transactions.approval(plan, 1))
      check('the gate stayed shut: a transaction the node sends is refused', during.failure === 'denied', JSON.stringify(during))

      const { block, text } = await swarmNodeInReport(app, chrome, 'A steered quote')
      check('the report counts the refused quotes and no purchase', block.storage.purchases['quote-refused'] === steered.length && (block.storage.purchases['bought'] ?? 0) === 0, JSON.stringify(block.storage))
      check('the report holds no address and no amount', !text.includes(NODE_ADDRESS.slice(2)) && !text.includes(plan.toString()) && !text.includes(perChunk(DAYS).toString()))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    })
  } finally {
    await closeElectron(app)
    await fixtures.close()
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

it('[app:swarm-node-pays-only-for-a-purchase-the-person-confirmed] gives a page no way to the node\'s storage routes: its request to the port the Swarm node holds is cancelled before it connects', async () => {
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
